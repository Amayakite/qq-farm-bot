<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

interface Item { id: string, name: string, count: string, image: string }
interface Gift {
  goodsId: string
  name: string
  reward: Item
  cost: number
  stock: number | null
  unlock: number
  nextTime: number
  reason: string
}
interface GiftEvent {
  active: boolean
  now: number
  endTime: number
  invited: number | null
  tiers: { id: string, threshold: number, reward: Item }[]
  coupon: Item
  balance: number | null
  items: Gift[]
  physical: Gift[]
  rules: string[]
}

const emit = defineEmits<{ back: [] }>()
const accounts = useAccountStore()
const user = useUserStore()
const toast = useToastStore()
const account = computed(() => String(accounts.currentAccountId || ''))
const state = ref<GiftEvent | null>(null)
const pending = ref(false)
const error = ref('')
const selected = ref('')
const tab = ref<'items' | 'physical'>('items')
const path = '/api/activity-center/invite-gifts'
const formatter = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' })
const dateLabel = (time: number) => formatter.format(time * 1000)
const itemLabel = (item: Item) => (item.name || '物品 ' + item.id) + ' × ' + item.count
let version = 0

function clear() {
  version++
  selected.value = ''
  error.value = ''
  pending.value = false
  state.value = null
  tab.value = 'items'
}

async function refresh(gift?: Gift) {
  const id = account.value
  if (!id || !user.token || pending.value)
    return
  const ticket = version
  const kind = tab.value
  if (gift && (gift.reason || gift.goodsId !== selected.value || !state.value?.[kind].includes(gift)))
    return
  selected.value = ''
  error.value = ''
  pending.value = true
  const options = { headers: { 'x-account-id': id }, timeout: 25000, skipErrorToast: true }
  try {
    if (gift) {
      // 一次确认只兑一份。即使请求超时也要重新加载后才可再次操作。
      const expected = { balance: state.value?.balance, cost: gift.cost, itemId: gift.reward.id, count: gift.reward.count, name: gift.name }
      state.value = null
      const { data } = await api.post(path + '/exchange', { kind, goodsId: gift.goodsId, expected }, options)
      if (ticket !== version)
        return
      if (!data.ok)
        throw new Error(data.error || '请在游戏中核对兑换结果')
      toast.success(data.data?.message || '已兑换')
    }
    const { data } = await api.get(path, options)
    if (ticket !== version)
      return
    if (!data.ok || !data.data)
      throw new Error(data.error || '暂时无法读取活动')
    state.value = data.data
    if (!data.data[tab.value].length && data.data.physical.length)
      tab.value = 'physical'
  }
  catch (reason) {
    if (ticket === version)
      error.value = getApiErrorMessage(reason, gift ? '请核对游戏中的兑换结果后再刷新' : '暂时无法读取活动，请刷新')
  }
  finally {
    if (ticket === version)
      pending.value = false
  }
}

watch([account, () => user.token], clear, { flush: 'sync' })
watch(tab, () => { selected.value = '' }, { flush: 'sync' })
onBeforeUnmount(clear)
void refresh()
</script>

<template>
  <section class="gifts">
    <header>
      <button type="button" @click="emit('back')"><i class="i-carbon-chevron-left" />活动</button>
      <h1>邀友兑好礼</h1>
      <button type="button" :disabled="pending || !account" @click="refresh()">刷新</button>
    </header>
    <main>
      <p v-if="!account">请先选择账号</p>
      <p v-else-if="error" role="alert">{{ error }}</p>
      <p v-else-if="pending && !state" role="status">正在同步兑换券与商品…</p>
      <template v-if="state">
        <div class="overview">
          <img v-if="state.coupon.image" :src="state.coupon.image" alt="" width="52" height="52">
          <div>
            <h2>兑换券 {{ state.balance ?? '待同步' }}</h2>
            <p>{{ state.active ? '兑换截止' : '不在活动期' }} · {{ dateLabel(state.endTime - 1) }}</p>
          </div>
          <strong v-if="state.invited !== null">已邀请 {{ state.invited }} 人</strong>
        </div>
        <div v-if="state.tiers.length" class="group">
          <div v-for="tier in state.tiers" :key="tier.id" class="tier">
            <span>邀请 {{ tier.threshold }} 人</span>
            <span>{{ itemLabel(tier.reward) }}</span>
            <small>{{ state.invited !== null && state.invited >= tier.threshold ? '已达成' : '待达成' }}</small>
          </div>
        </div>
        <p>请在游戏内邀请好友。面板只展示进度，不代发邀请。</p>
        <nav aria-label="兑换区">
          <button type="button" :aria-pressed="tab === 'items'" :disabled="pending" @click="tab = 'items'">游戏道具</button>
          <button type="button" :aria-pressed="tab === 'physical'" :disabled="pending" @click="tab = 'physical'">实物好礼</button>
        </nav>
        <p v-if="tab === 'physical'" class="hint">库存以游戏实时结果为准。兑换后请在游戏内查看领取方式并填写寄送信息。</p>
        <p v-if="!state[tab].length">当前账号暂无该类商品。</p>
        <div v-else class="group">
          <article v-for="gift in state[tab]" :key="gift.goodsId">
            <div class="gift">
              <img v-if="gift.reward.image" :src="gift.reward.image" alt="" width="42" height="42">
              <div class="body">
                <strong>{{ gift.name }}<template v-if="Number(gift.reward.count) > 1"> × {{ gift.reward.count }}</template></strong>
                <p>
                  {{ gift.cost }} 张券
                  <template v-if="gift.stock !== null"> · 当前剩余 {{ gift.stock }} 份</template>
                </p>
                <small v-if="gift.unlock > state.now">{{ dateLabel(gift.unlock) }} 开放</small>
                <small v-else-if="!gift.stock && gift.nextTime">下次补货 {{ dateLabel(gift.nextTime) }}</small>
              </div>
              <button class="exchange" type="button" :disabled="!!gift.reason || pending || selected === gift.goodsId" @click="selected = gift.goodsId">
                {{ gift.reason || '兑换' }}
              </button>
            </div>
            <div v-if="selected === gift.goodsId" class="confirm">
              <p>确认使用 {{ gift.cost }} 张券兑换一份「{{ gift.name }}」？</p>
              <button type="button" @click="selected = ''">取消</button>
              <button type="button" class="exchange" :disabled="pending" @click="refresh(gift)">确认兑换</button>
            </div>
          </article>
        </div>
        <details v-if="state.rules.length">
          <summary>活动规则</summary>
          <p v-for="(line, index) in state.rules" :key="index">{{ line }}</p>
        </details>
      </template>
    </main>
  </section>
</template>

<style scoped>
.gifts { height: 100%; overflow: auto; color: var(--ui-ink); background: var(--ui-bg); border-radius: var(--ui-radius-card); }
header { display: grid; grid-template-columns: 1fr auto 1fr; position: sticky; top: 0; z-index: 1; padding: 4px 14px; align-items: center; background: var(--ui-surface-solid); border-bottom: 1px solid var(--ui-border); }
h1 { font-size: 17px; font-weight: 600; }
button { min-height: 42px; font-size: 14px; color: var(--ui-primary); }
header button:first-child { justify-self: start; display: flex; align-items: center; }
header button:last-child { justify-self: end; }
main { max-width: 700px; margin: auto; padding: 14px 16px 48px; }
p, small { font-size: 13px; color: var(--ui-muted); line-height: 1.65; }
p[role=alert] { color: var(--ui-danger); }
.overview, .tier, .gift { display: flex; align-items: center; gap: 12px; padding: 14px 0; }
.overview h2 { font-size: 21px; font-weight: 650; }
.overview strong { margin-left: auto; font-size: 14px; }
.group { background: var(--ui-surface); border-radius: var(--ui-radius-card); margin-bottom: 10px; padding: 0 14px; }
.tier { justify-content: space-between; flex-wrap: wrap; gap: 6px; font-size: 14px; }
.tier + .tier, article + article { border-top: 1px solid var(--ui-border); }
nav { display: flex; margin: 16px 0 12px; padding: 3px; background: var(--ui-border); border-radius: 12px; }
nav button { flex: 1; color: var(--ui-muted); }
nav button[aria-pressed=true] { background: var(--ui-surface-solid); color: var(--ui-ink); font-weight: 600; border-radius: 9px; }
.gift .body { flex: 1; font-size: 15px; overflow-wrap: anywhere; }
.exchange { background: var(--ui-primary); color: white; border-radius: 12px; padding: 0 15px; font-weight: 600; }
.exchange:disabled { color: var(--ui-muted); background: transparent; font-weight: 400; padding: 0; max-width: 7em; }
.confirm { text-align: right; padding-bottom: 12px; }
.confirm p { color: var(--ui-ink); text-align: left; margin-bottom: 10px; }
.confirm button + button { margin-left: 24px; }
.hint { margin-bottom: 12px; }
summary { cursor: pointer; color: var(--ui-primary); padding: 12px 0; }
</style>
