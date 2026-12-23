<script setup lang="ts">
import type { AutomationConfig } from '@/stores/setting'
import type { TravelActivityDto } from '@/stores/travel'
import { NSelect } from 'naive-ui/es/select'
import { computed, ref, watch } from 'vue'
import api from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useTravelStore } from '@/stores/travel'
import { useUserStore } from '@/stores/user'

const props = defineProps<{ accountId: string, connected: boolean }>()
const settings = defineModel<AutomationConfig>({ required: true })
const user = useUserStore()
const travel = useTravelStore()
const dogOptions = computed(() => [
  { label: '自动选择', value: '' },
  ...(travel.loadedAccountId === props.accountId ? travel.activity?.dogs || [] : []).map(dog => ({ label: dog.name, value: String(dog.id) })),
])
const rewards = [
  ['travel_auto_claim_initial', '领取初始行囊'],
  ['travel_auto_claim_letter', '领取宠物来信'],
  ['travel_auto_claim_settle', '领取游历结算'],
  ['travel_auto_claim_pass', '领取纪行奖励'],
  ['travel_auto_claim_book_progress', '领取四川图鉴奖励'],
  ['travel_auto_claim_card', '收取好友赠卡'],
] as const

const friends = ref(new Map<string, string>())
const loading = ref(false)
const notice = ref('')
let scope = 0
watch([() => props.accountId, () => user.token], () => {
  scope++
  friends.value = new Map()
  loading.value = false
  notice.value = ''
}, { flush: 'sync' })

const options = computed(() => {
  const names = new Map(friends.value)
  const saved = [...(settings.value.travel_auto_invite_uids || []), ...(settings.value.travel_auto_accept_uids || [])]
  for (const uid of saved) {
    if (!names.has(uid))
      names.set(uid, '')
  }
  return [...names].map(([value, name]) => ({
    value,
    label: name ? name + ' · ' + value.slice(-4) : value,
  }))
})
function selectedUids(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).slice(0, 50) : []
}

async function readFriends() {
  const id = props.accountId
  if (!id || loading.value)
    return
  const version = scope
  loading.value = true
  notice.value = ''
  try {
    const { data } = await api.get('/api/activity-center/travel/invites', {
      headers: { 'x-account-id': id },
      skipErrorToast: true,
    } as any)
    if (version !== scope)
      return
    if (!data?.ok || !data.data)
      throw new Error()
    const result: TravelActivityDto['invites'] = data.data
    const names = result.degraded ? new Map(friends.value) : new Map<string, string>()
    for (const row of [...(result.sent || []), ...(result.received || [])]) {
      if (row.uid)
        names.set(row.uid, row.nickname || names.get(row.uid) || '')
    }
    friends.value = names
    if (result.degraded)
      notice.value = '部分好友暂时无法读取，已保留原来的选择。'
    else if (!names.size)
      notice.value = '暂无同游好友，稍后可重新读取。'
  }
  catch {
    if (version === scope)
      notice.value = '读取失败，已保留原来的选择。请确认游戏账号在线。'
  }
  finally {
    if (version === scope)
      loading.value = false
  }
}
</script>

<template>
  <h4 class="mb-1 text-base text-gray-900 font-bold dark:text-gray-100">宠物旅行</h4>
  <p class="travel-help mb-4">只对当前账号生效。可单独领取奖励，也可安排宠物出游。</p>
  <BaseSwitch v-model="settings.travel_auto_enabled" label="开启旅行自动化" />
  <template v-if="settings.travel_auto_enabled">
    <div class="travel-group">
      <h5>奖励与收藏</h5>
      <div class="travel-switches">
        <BaseSwitch v-for="[key, label] in rewards" :key="key" v-model="settings[key]" :label="label" />
      </div>
      <p v-if="settings.travel_auto_claim_card" class="travel-help">仅收取赠卡，不会送出明信片或同意好友求卡。</p>
      <BaseSwitch v-model="settings.travel_auto_claim_collection_score" label="自动领取藏品评分奖励" />
      <p class="travel-help">每半小时检查一次，达标后领取，无需开启点亮或出游。</p>
      <BaseSwitch v-model="settings.travel_auto_activate_collection" label="点亮新获得的川蜀文创" />
      <p class="travel-help">每件消耗 1 个对应藏品，仅点亮首星，不自动升星。</p>
    </div>

    <div class="travel-group">
      <h5>出游与行囊</h5>
      <BaseSwitch v-model="settings.travel_auto_start_trip" label="自动出游" />
      <template v-if="settings.travel_auto_start_trip">
        <NSelect v-model:value="settings.travel_auto_preferred_dog" :options="dogOptions" placeholder="优先出游宠物" @focus="connected && travel.load(accountId)" />
        <p class="travel-help">每次使用一份食物。有库存时会携带玩具。</p>
        <BaseSwitch v-model="settings.travel_auto_guard_swap" label="允许调整看护宠物" />
        <BaseSwitch v-model="settings.travel_auto_buy_food" label="允许购买出游食物" />
        <template v-if="settings.travel_auto_buy_food">
          <p class="travel-help">优先使用高等级食物，缺货时可用勾选的货币购买一份。</p>
          <div class="flex flex-wrap gap-4">
            <BaseSwitch v-model="settings.travel_auto_buy_allow_gold" label="金币" />
            <BaseSwitch v-model="settings.travel_auto_buy_allow_coupon" label="点券" />
            <BaseSwitch v-model="settings.travel_auto_buy_allow_diamond" label="钻石" />
          </div>
        </template>
      </template>
    </div>

    <div class="travel-group">
      <h5>好友同游</h5>
      <BaseSwitch v-model="settings.travel_auto_invite" label="出发后邀请指定好友" />
      <BaseSwitch v-model="settings.travel_auto_accept_invite" :disabled="!settings.travel_auto_start_trip" label="自动出游时接受指定好友的邀请" />
      <template v-if="settings.travel_auto_invite || (settings.travel_auto_accept_invite && settings.travel_auto_start_trip)">
        <p class="travel-help">名单分开保存，各最多 50 人。不选好友就不会自动邀请或接受。</p>
        <div>
          <BaseButton type="button" variant="secondary" :disabled="!connected || !accountId" :loading="loading" @click="readFriends">
            {{ connected ? '读取同游好友' : '账号上线后可读取好友' }}
          </BaseButton>
          <p v-if="notice" class="travel-help" role="status">{{ notice }}</p>
        </div>
        <label v-if="settings.travel_auto_invite">
          发出邀请
          <NSelect
            multiple filterable clearable :max-tag-count="3"
            :options="options"
            :value="settings.travel_auto_invite_uids || []"
            placeholder="选择要邀请的好友"
            @update:value="settings.travel_auto_invite_uids = selectedUids($event)"
          />
        </label>
        <label v-if="settings.travel_auto_accept_invite && settings.travel_auto_start_trip">
          接受邀请
          <NSelect
            multiple filterable clearable :max-tag-count="3"
            :options="options"
            :value="settings.travel_auto_accept_uids || []"
            placeholder="仅接受这些好友的邀请"
            @update:value="settings.travel_auto_accept_uids = selectedUids($event)"
          />
        </label>
      </template>
    </div>
  </template>
</template>

<style scoped>
.travel-group {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--ui-border);
}
.travel-group h5,
.travel-group label {
  font-size: 13px;
  color: var(--ui-ink);
}
.travel-group h5 { font-weight: 600; }
.travel-group label { display: grid; gap: 6px; }
.travel-help { font-size: 12px; line-height: 1.6; color: var(--ui-muted); }
.travel-switches {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(154px, 100%), 1fr));
  gap: 10px;
}
</style>
