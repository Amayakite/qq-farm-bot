<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

interface Item { id: string, name: string, count: string }
interface Reward { canClaim: boolean, amount: number, items: Item[] }
interface Friend { name: string, level: number, days: number, time: number }
interface Reunion {
  activityId: string
  now: number
  start: number
  end: number
  active: boolean
  total: number
  maxTotal: number
  invited: number
  inviteLimit: number
  buffUntil: number
  buffPercent: number
  isReturner: boolean
  recall: Reward
  gift: Reward
  rules: string[]
  recallable: Friend[] | null
  recalled: Friend[] | null
}

const props = defineProps<{ activityId?: string }>()
const emit = defineEmits<{ back: [] }>()
const accounts = useAccountStore()
const user = useUserStore()
const toast = useToastStore()
const path = '/api/activity-center/friend-recall'
const state = ref<Reunion | null>(null)
const error = ref('')
const pending = ref('')
const tab = ref<'recallable' | 'recalled'>('recallable')
const account = computed(() => String(accounts.currentAccountId || ''))
const friends = computed(() => state.value?.[tab.value])
const prizes = computed(() => [
  { title: '召回奖励', value: state.value?.recall, action: 'claimRecallReward' },
  { title: '回归礼包', value: state.value?.gift, action: 'claimReturnGift' },
])
const formatter = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', timeZone: 'Asia/Shanghai' })
function date(seconds: number) {
  const d = new Date(seconds * 1000)
  return Number.isFinite(d.getTime()) ? formatter.format(d) : ''
}
const summary = (items: Item[]) => items.map(item => `${item.name || '物品 ' + item.id} × ${item.count}`).join('、')
let scope = 0

async function load(action?: string) {
  const id = account.value
  const version = scope
  if (!id || !user.token || pending.value || (action && !state.value))
    return
  pending.value = action || 'refresh'
  error.value = ''
  const options = { headers: { 'x-account-id': id }, timeout: 25000, skipErrorToast: true }
  try {
    if (action) {
      const { data } = await api.post(`${path}/operate`, { action, activityId: state.value!.activityId }, options)
      if (scope !== version)
        return
      if (!data.ok)
        throw new Error(data.error || '请刷新后核对领取结果')
      toast.success(summary(data.data.rewards) || '已领取')
      // 即使刷新失败，已领取的按钮也不能再次提交。
      state.value![action === 'claimRecallReward' ? 'recall' : 'gift'].canClaim = false
    }
    const { data } = await api.get(path, { ...options, params: { activityId: props.activityId || undefined } })
    if (scope !== version)
      return
    if (!data.ok || !data.data)
      throw new Error(data.error || '暂时无法读取活动')
    state.value = data.data
  }
  catch (reason) {
    if (scope === version)
      error.value = getApiErrorMessage(reason, '请稍后刷新')
  }
  finally {
    if (scope === version)
      pending.value = ''
  }
}

function clear() {
  scope++
  state.value = null
  tab.value = 'recallable'
  error.value = pending.value = ''
}
// 切换账号时父目录会关闭详情。只清理旧请求，避免替下一个账号读取上一期好友名单。
watch([account, () => user.token], clear, { flush: 'sync' })
watch(() => props.activityId, () => {
  clear()
  void load()
}, { immediate: true })
onBeforeUnmount(() => { scope++ })
</script>

<template>
  <section class="reunion">
    <header>
      <button type="button" @click="emit('back')">
        <span class="i-carbon-chevron-left" />活动
      </button>
      <h1>故友重逢</h1>
      <button type="button" :disabled="!!pending || !account" @click="load()">
        {{ pending === 'refresh' ? '刷新中' : '刷新' }}
      </button>
    </header>
    <main>
      <p v-if="!account">请先选择账号</p>
      <p v-else-if="error" role="alert">{{ error }}</p>
      <p v-else-if="pending && !state" role="status">正在读取活动…</p>
      <template v-if="state">
        <div class="summary">
          <img src="/activity-assets/friend-recall/icon.png" alt="" width="68" height="68">
          <div>
            <h2>已召回 {{ state.total }}{{ state.maxTotal ? ' / ' + state.maxTotal : '' }} 位好友</h2>
            <p v-if="!state.active">{{ state.start > state.now ? '活动尚未开始' : '本期活动已关闭' }}</p>
            <p v-else>
              今日邀请 {{ state.invited }}{{ state.inviteLimit ? ' / ' + state.inviteLimit : '' }}
              <template v-if="state.end"> · {{ date(state.end) }}结束</template>
            </p>
          </div>
        </div>
        <div class="group">
          <div v-for="prize in prizes" :key="prize.action" class="row">
            <div>
              <strong>{{ prize.title }}</strong>
              <p v-if="prize.value?.canClaim">{{ summary(prize.value.items) || prize.value.amount + ' 份待领取' }}</p>
              <p v-else-if="prize.action === 'claimReturnGift' && state.buffUntil > state.now">
                回归加成{{ state.buffPercent ? ' +' + state.buffPercent + '%' : '' }} · {{ date(state.buffUntil) }}到期
              </p>
              <p v-else>暂无待领取奖励</p>
            </div>
            <BaseButton v-if="prize.value?.canClaim" :loading="pending === prize.action" :disabled="!!pending || !!error" @click="load(prize.action)">
              领取
            </BaseButton>
          </div>
        </div>
        <template v-if="state.active">
          <nav aria-label="召回名单">
            <button type="button" :aria-pressed="tab === 'recallable'" @click="tab = 'recallable'">可邀请</button>
            <button type="button" :aria-pressed="tab === 'recalled'" @click="tab = 'recalled'">已回归</button>
          </nav>
          <div class="group">
            <div v-for="(friend, i) in friends" :key="i" class="row">
              <strong>{{ friend.name }} <small v-if="friend.level">Lv.{{ friend.level }}</small></strong>
              <span v-if="tab === 'recalled'">{{ friend.time ? date(friend.time) : '' }}已回归</span>
              <span v-else>离线 {{ friend.days }} 天</span>
            </div>
            <p v-if="!friends?.length" class="empty">{{ friends ? '暂时没有符合条件的好友' : '名单暂时无法读取，请稍后刷新' }}</p>
          </div>
          <p v-if="tab === 'recallable' && friends?.length">请在游戏内向好友发送邀请。</p>
        </template>
        <details v-if="state.rules.length">
          <summary>活动规则</summary>
          <p v-for="(line, i) in state.rules" :key="i">{{ line }}</p>
        </details>
      </template>
    </main>
  </section>
</template>

<style scoped>
.reunion { height: 100%; overflow: auto; color: var(--ui-ink); background: var(--ui-bg); border-radius: var(--ui-radius-card); }
header { position: sticky; top: 0; background: var(--ui-surface-solid); display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; border-bottom: 1px solid var(--ui-border); padding: 6px 14px; }
h1 { font-size: 17px; font-weight: 600; }
header button, nav button { min-height: 44px; display: flex; align-items: center; justify-content: center; gap: 3px; color: var(--ui-primary); }
header button:first-child { justify-self: start; }
header button:last-child { justify-self: end; }
main { max-width: 700px; margin: auto; padding: 12px 16px 40px; }
.summary, .row { display: flex; gap: 16px; align-items: center; padding: 15px 0; }
.summary h2 { font-size: 21px; font-weight: 650; }
p, small, .row span { font-size: 14px; line-height: 1.6; color: var(--ui-muted); }
p[role=alert] { color: var(--ui-danger); }
.group { border-radius: var(--ui-radius-card); background: var(--ui-surface); padding: 0 16px; margin-bottom: 8px; }
.row { justify-content: space-between; }
.row > strong { overflow-wrap: anywhere; }
.row > span { flex-shrink: 0; }
.row + .row { border-top: 1px solid var(--ui-border); }
nav { display: flex; gap: 3px; margin: 22px 0 12px; background: var(--ui-border); border-radius: 12px; padding: 3px; }
nav button { flex: 1; color: var(--ui-ink); border-radius: 9px; }
nav [aria-pressed=true] { background: var(--ui-surface-solid); box-shadow: var(--ui-shadow-sm); font-weight: 600; }
.empty { text-align: center; padding: 26px 0; }
summary { cursor: pointer; padding: 16px 0; color: var(--ui-primary); }
</style>
