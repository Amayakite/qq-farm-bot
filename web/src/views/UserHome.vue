<script setup lang="ts">
import type { HostingStatus } from '@/stores/account'
import { useNow } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import AccountAvatar from '@/components/ui/AccountAvatar.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import FarmScene from '@/components/ui/FarmScene.vue'
import { useAccountDialogs } from '@/composables/useAccountDialogs'
import { getPlatformLabel, hostingLabel, useAccountStore } from '@/stores/account'
import { useFarmStore } from '@/stores/farm'
import { useRanchStore } from '@/stores/ranch'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

const router = useRouter()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const farmStore = useFarmStore()
const ranchStore = useRanchStore()
const userStore = useUserStore()
const toast = useToastStore()

const { accounts, currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status, logs, realtimeConnected, currentAccountConnected } = storeToRefs(statusStore)
const { lands, summary } = storeToRefs(farmStore)
const { state: ranchState, loading: ranchLoading } = storeToRefs(ranchStore)

const { editAccount, pickAccount } = useAccountDialogs()
const announcement = ref<{ content: string, updatedAt: number } | null>(null)
const storageKey = (name: string) => `${name}:${userStore.userInfo?.id || 'guest'}`
const checklistDismissed = ref(localStorage.getItem(storageKey('home_checklist_dismissed_v1')) === '1')
const visitedFarm = ref(localStorage.getItem(storageKey('visited_farm_v1')) === '1')
const visitedRanch = ref(localStorage.getItem(storageKey('visited_ranch_v1')) === '1')
const actionLoading = ref(false)
const confirmConfig = ref({
  show: false,
  stopping: false,
  title: '',
  message: '',
  accountId: '',
})

const hasAccount = computed(() => !!currentAccount.value)
const now = useNow({ interval: 30_000 })
const currentHosting = computed<HostingStatus | undefined>(() =>
  (String(status.value?.accountId || '') === currentAccountId.value ? status.value?.hosting : undefined) || currentAccount.value?.hosting,
)
const currentPhase = computed<HostingStatus['phase']>(() =>
  currentHosting.value?.phase || (currentAccountConnected.value ? 'online' : currentAccount.value?.running ? 'connecting' : 'stopped'),
)
const isRunning = computed(() => currentPhase.value === 'online' || currentPhase.value === 'connecting' || currentPhase.value === 'queued')
const showStart = computed(() => hasAccount.value && currentPhase.value !== 'suspended' && !isRunning.value)
const needsCode = computed(() => currentHosting.value?.needsCode || currentPhase.value === 'relogin_required')
const issueLabels: Record<NonNullable<HostingStatus['issue']>['reason'], string> = {
  login_required: '游戏拒绝了当前登录码，请扫码或输入新的 Code。',
  kicked: '游戏账号被踢下线，请重新登录。',
  session_lost: '游戏连接已断开，恢复托管需要新的登录 Code。',
  disconnected: '上次连接游戏网关失败。',
  worker_failed: '托管进程启动失败或异常退出。',
}
const lastIssue = computed(() => currentHosting.value?.issue)
const expiresAt = computed(() => userStore.expiresAt)
const remaining = computed(() => expiresAt.value ? expiresAt.value - now.value.getTime() : Number.POSITIVE_INFINITY)
const showExpiry = computed(() => remaining.value <= 7 * 86_400_000)
function formatTime(value: number) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}
const currentStatus = computed(() => String(status.value?.accountId || '') === currentAccountId.value ? status.value?.status : null)
const accountName = computed(() => {
  const name = currentStatus.value?.name
  return currentAccount.value?.name || (name && name !== '未登录' ? name : currentAccount.value?.nick) || '我的农场'
})
const level = computed(() => Number(currentStatus.value?.level) || 0)
const gold = computed(() => Number(currentStatus.value?.gold) || 0)
const diamond = computed(() => Number(statusStore.diamondBalance) || 0)
const harvestable = computed(() => Number(summary.value?.harvestable) || 0)
const growing = computed(() => Number(summary.value?.growing) || 0)
const emptyLands = computed(() => Number(summary.value?.empty) || 0)
const farmReady = computed(() => currentAccountConnected.value && farmStore.loaded && !farmStore.error)
const ranchReady = computed(() => currentAccountConnected.value && !!ranchState.value && !ranchStore.error)
const expectedHarvest = computed(() => {
  const next = lands.value
    .filter(land => land.matureInSec > 0)
    .sort((a, b) => a.matureInSec - b.matureInSec)[0]
  return next ? { name: next.plantName || '下一批', time: Date.now() + next.matureInSec * 1000 } : null
})
const nextHarvest = computed(() => {
  const next = expectedHarvest.value
  if (!next)
    return ''
  if (next.time <= now.value.getTime())
    return '已到预计成熟时间，点开查看'
  const mature = new Date(next.time)
  const date = mature.toDateString() !== now.value.toDateString() ? `${mature.getMonth() + 1} 月 ${mature.getDate()} 日 ` : ''
  const time = mature.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  return `${next.name}预计 ${date}${time} 成熟`
})

const ranchAnimals = computed(() => {
  const facilities = Array.isArray(ranchState.value?.facilities) ? ranchState.value.facilities : []
  return facilities
    .filter((facility: any) => facility?.ranch)
    .flatMap((facility: any) => (facility.ranch.animals || []).map((animal: any) => ({ animal, pen: facility.name })))
})
const ranchCanFeed = computed(() => ranchAnimals.value.filter(({ animal }: any) => animal.canFeed).length)
const ranchCanHarvest = computed(() => ranchAnimals.value.filter(({ animal }: any) => animal.canHarvest).length)
const ranchHazards = computed(() => {
  const facilities = Array.isArray(ranchState.value?.facilities) ? ranchState.value.facilities : []
  return facilities.reduce((sum: number, facility: any) => sum + (facility?.ranch?.hazards?.length || 0), 0)
})

const snapshotPending = computed(() => currentPhase.value === 'online' && !currentAccountConnected.value)
const updatesLabel = computed(() => {
  if (statusStore.error)
    return '同步失败，点击重试'
  if (snapshotPending.value)
    return statusStore.loading ? '正在同步账号状态' : '同步账号状态'
  if (realtimeConnected.value)
    return '实时更新'
  return statusStore.realtimeReconnecting ? '实时推送重连中' : '定时同步状态'
})
const farmSummary = computed(() => {
  if (!currentAccountConnected.value)
    return '查看土地、作物和播种进度'
  if (farmStore.error)
    return '未能读取土地，点开重试'
  if (!farmReady.value)
    return '正在读取土地…'
  if (harvestable.value)
    return `${harvestable.value} 块地可收获 · ${growing.value} 块生长中`
  if (nextHarvest.value)
    return nextHarvest.value
  return `${growing.value} 块生长中 · ${emptyLands.value} 块空闲`
})

const ranchSummary = computed(() => {
  if (!currentAccountConnected.value)
    return '查看动物、设施和牧草储量'
  if (ranchStore.error)
    return '未能读取牧场，点开重试'
  if (ranchLoading.value)
    return '正在读取牧场…'
  return ranchAnimals.value.length
    ? `${ranchAnimals.value.length} 只动物 · ${ranchCanHarvest.value} 只可收获`
    : '查看动物与设施'
})

const todayLabel = computed(() => now.value.toLocaleDateString('zh-CN', {
  month: 'long',
  day: 'numeric',
  weekday: 'long',
}))

// 首次使用只展示当前能做的一步，不打断用户的扫码或查看流程。
const nextStep = computed(() => {
  if (checklistDismissed.value || !currentAccountConnected.value)
    return null
  if (!visitedFarm.value)
    return { label: '去农场查看土地和作物', action: goFarm }
  if (!visitedRanch.value)
    return { label: '去牧场查看动物和设施', action: goRanch }
  return null
})

const tasks = computed(() => {
  const list: Array<{ key: string, text: string, action: string, label: string }> = []
  if (farmReady.value && harvestable.value > 0)
    list.push({ key: 'harvest', text: `${harvestable.value} 块土地可以收获`, action: 'harvest', label: '一键收菜' })
  if (ranchReady.value && ranchCanFeed.value > 0)
    list.push({ key: 'feed', text: `${ranchCanFeed.value} 只动物可以喂养`, action: 'ranch', label: '去牧场' })
  if (ranchReady.value && ranchHazards.value > 0)
    list.push({ key: 'clean', text: `牧场有 ${ranchHazards.value} 处需要清理`, action: 'ranch', label: '去清理' })
  if (ranchReady.value && ranchCanHarvest.value > 0)
    list.push({ key: 'ranch-harvest', text: `${ranchCanHarvest.value} 只动物可以收获`, action: 'ranch', label: '去收获' })
  return list
})

const recentLogs = computed(() => logs.value
  .filter(log => String(log.accountId || '') === currentAccountId.value)
  .sort((a, b) => (Number(b.ts) || Date.parse(b.time) || 0) - (Number(a.ts) || Date.parse(a.time) || 0))
  .slice(0, 3))

function formatNumber(value: unknown): string {
  const number = Number(value) || 0
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(number)
}

function markVisited(key: 'farm' | 'ranch') {
  if (key === 'farm') {
    localStorage.setItem(storageKey('visited_farm_v1'), '1')
    visitedFarm.value = true
  }
  else {
    localStorage.setItem(storageKey('visited_ranch_v1'), '1')
    visitedRanch.value = true
  }
}

function goFarm() {
  markVisited('farm')
  router.push('/personal')
}

function goRanch() {
  markVisited('ranch')
  router.push('/ranch')
}

async function startAccount() {
  if (!currentAccount.value?.id)
    return editAccount()
  if (actionLoading.value)
    return
  if (needsCode.value)
    return editAccount(currentAccount.value)
  const id = String(currentAccount.value.id)
  actionLoading.value = true
  try {
    await accountStore.startAccount(id)
    if (id === currentAccountId.value)
      toast.success('账号已启动，正在连接游戏')
  }
  catch (error: any) {
    if (error?.response?.data?.errorType === 'relogin_required') {
      await accountStore.fetchAccounts()
      if (id === currentAccountId.value && currentAccount.value)
        editAccount(currentAccount.value)
      return
    }
    toast.error(error?.message || '启动失败')
  }
  finally {
    actionLoading.value = false
  }
}

function requestAction(stopping: boolean) {
  const id = currentAccount.value?.id
  if (!id || actionLoading.value)
    return
  confirmConfig.value = {
    show: true,
    stopping,
    title: stopping ? '停止托管' : '一键收菜',
    message: stopping
      ? `停止「${accountName.value}」的托管？下次启动时可能需要重新扫码。`
      : `确定收获「${accountName.value}」的所有成熟作物吗？`,
    accountId: String(id),
  }
}

async function confirmAction() {
  const { accountId: id, stopping } = confirmConfig.value
  if (actionLoading.value || !id || id !== currentAccountId.value)
    return
  actionLoading.value = true
  try {
    if (stopping) {
      await accountStore.stopAccount(id)
      if (id === currentAccountId.value)
        toast.success('已停止托管')
      return
    }
    const result = await farmStore.operate(id, 'harvest')
    if (id === currentAccountId.value && result)
      toast.success(result.hadWork ? '成熟作物已收获' : '当前没有可收获的作物')
  }
  catch (error: any) {
    if (id === currentAccountId.value)
      toast.error(error?.message || (stopping ? '停止托管失败' : '收获失败'))
  }
  finally {
    actionLoading.value = false
    confirmConfig.value.show = false
  }
}

function dismissChecklist() {
  checklistDismissed.value = true
  localStorage.setItem(storageKey('home_checklist_dismissed_v1'), '1')
}

async function refreshCurrentAccount() {
  const id = String(currentAccountId.value || '')
  if (!id || !currentAccountConnected.value)
    return
  await Promise.allSettled([
    farmStore.fetchLands(id),
    ranchStore.load(id, 'animals'),
    statusStore.fetchDiamond(id),
  ])
}

watch(currentAccountId, () => {
  confirmConfig.value.show = false
  farmStore.resetLandState()
  ranchStore.reset()
}, { immediate: true, flush: 'sync' })
watch([currentAccountId, currentAccountConnected], ([, connected]) => {
  if (connected)
    void refreshCurrentAccount()
}, { immediate: true })

onMounted(() => {
  void api.get('/api/announcement', { skipErrorToast: true } as any)
    .then(({ data }) => { if (data?.ok && data.data?.content) announcement.value = data.data })
    .catch(() => { announcement.value = null })
})
</script>

<template>
  <div class="home-page">
    <section v-if="showExpiry && expiresAt" class="home-notice" aria-label="账号有效期">
      <span class="i-carbon-time" />
      <div class="min-w-0 flex-1">
        <strong>{{ remaining <= 0 ? '使用期限已到期' : '使用期限即将到期' }}</strong>
        <p>{{ formatTime(expiresAt) }} 到期</p>
      </div>
      <RouterLink class="section-link" :to="remaining <= 0 ? '/renew?expired=1' : '/renew'">使用续费码</RouterLink>
    </section>
    <section v-if="announcement" class="home-notice announcement" aria-label="管理员公告">
      <span class="i-carbon-notification" />
      <p>{{ announcement.content }}</p>
    </section>

    <p v-if="!hasAccount && accountStore.loading" class="loading" role="status">正在读取游戏账号…</p>
    <section v-else-if="!hasAccount" class="welcome inset-group">
      <FarmScene />
      <div class="welcome-body">
        <h2>添加第一个游戏账号</h2>
        <p>使用 QQ、微信扫码或输入登录 Code。连接成功后，就能在这里查看农场和牧场。</p>
        <BaseButton variant="primary" size="lg" block @click="editAccount()">
          添加游戏账号
        </BaseButton>
        <RouterLink class="section-link" to="/settings?tab=automation">查看托管设置</RouterLink>
      </div>
    </section>

    <template v-else>
      <section class="profile inset-group" aria-label="当前账号">
        <div class="profile-main">
          <button type="button" class="profile-account" aria-haspopup="dialog" aria-label="切换游戏账号" @click="pickAccount">
            <AccountAvatar :account="currentAccount" :size="52" />
            <span class="min-w-0">
              <span class="profile-title">
                <strong>{{ accountName }}</strong>
                <span class="i-carbon-chevron-down" />
              </span>
              <span class="profile-meta">
                <span v-if="currentAccount?.platform">{{ getPlatformLabel(currentAccount.platform) }}</span>
                <span v-if="level">Lv.{{ level }}</span>
                <span class="account-state" :class="{ 'is-online': currentPhase === 'online', 'needs-login': needsCode }">
                  {{ hostingLabel(currentPhase) }}
                </span>
              </span>
            </span>
          </button>
          <div class="profile-controls">
            <BaseButton v-if="showStart" variant="primary" :loading="actionLoading" @click="startAccount">
              {{ needsCode ? '重新登录' : currentPhase === 'offline' ? '重试连接' : '启动托管' }}
            </BaseButton>
            <button
              v-if="currentHosting?.runEnabled" class="section-link" type="button" :disabled="actionLoading"
              @click="requestAction(true)"
            >
              停止托管
            </button>
          </div>
        </div>

        <div v-if="(lastIssue || needsCode) && currentPhase !== 'online'" class="issue" role="status">
          {{ currentPhase === 'queued' ? '正在尝试恢复托管，请稍候。' : lastIssue ? issueLabels[lastIssue.reason] : '请重新扫码或输入新的登录 Code。' }}
          <time v-if="lastIssue">{{ formatTime(lastIssue.at) }}</time>
        </div>
        <div v-if="currentAccountConnected" class="profile-balance">
          <div>
            <span>金币</span>
            <strong>{{ formatNumber(gold) }}</strong>
          </div>
          <div>
            <span>钻石</span>
            <strong>{{ formatNumber(diamond) }}</strong>
          </div>
          <div>
            <span>土地</span>
            <strong>{{ farmReady ? lands.length : '—' }}</strong>
          </div>
          <div>
            <span>动物</span>
            <strong>{{ ranchReady ? ranchAnimals.length : '—' }}</strong>
          </div>
        </div>
        <div class="profile-footer">
          <button type="button" class="section-link" @click="editAccount()"><span class="i-carbon-add" />添加账号</button>
          <RouterLink class="section-link" to="/settings?tab=account">管理 {{ accounts.length }} 个账号</RouterLink>
        </div>
      </section>

      <div class="home-grid">
        <section v-if="currentAccountConnected" class="home-tasks">
          <div class="section-heading">
            <h2>今日待办</h2>
            <button
              type="button" class="section-link" :disabled="farmStore.loading || ranchLoading || actionLoading"
              :aria-busy="farmStore.loading || ranchLoading" @click="refreshCurrentAccount"
            >
              <span class="i-carbon-renew" />刷新
            </button>
          </div>
          <div class="inset-group">
            <div v-for="task in tasks" :key="task.key" class="inset-row task">
              <span class="task-dot" />
              <span class="min-w-0 flex-1">{{ task.text }}</span>
              <button
                type="button" class="section-link" :disabled="actionLoading"
                @click="task.action === 'harvest' ? requestAction(false) : goRanch()"
              >
                {{ task.label }}
              </button>
            </div>
            <div v-if="!tasks.length" class="inset-row empty-task" role="status">
              <span v-if="farmStore.loading || ranchLoading">正在更新待办…</span>
              <span v-else-if="farmStore.error || ranchStore.error">部分数据读取失败，请刷新重试。</span>
              <template v-else>
                <span class="i-carbon-checkmark-filled" />
                <span>暂时没有待办</span>
              </template>
            </div>
          </div>
        </section>

        <section class="home-destinations">
          <div class="section-heading">
            <h2>我的农场</h2>
            <RouterLink class="section-link" to="/settings?tab=automation">托管设置</RouterLink>
          </div>
          <div class="inset-group">
            <button class="inset-row destination" type="button" @click="goFarm">
              <span class="destination-icon farm"><span class="i-carbon-sprout" /></span>
              <span><strong>农场</strong><small>{{ farmSummary }}</small></span>
              <span class="i-carbon-chevron-right" />
            </button>
            <button class="inset-row destination" type="button" @click="goRanch">
              <span class="destination-icon ranch"><span class="i-farm-barn" /></span>
              <span><strong>牧场</strong><small>{{ ranchSummary }}</small></span>
              <span class="i-carbon-chevron-right" />
            </button>
            <RouterLink class="inset-row destination" to="/pet-travel">
              <span class="destination-icon trip"><span class="i-carbon-earth" /></span>
              <span><strong>宠物旅行</strong><small>游历、信件与明信片</small></span>
              <span class="i-carbon-chevron-right" />
            </RouterLink>
            <RouterLink class="inset-row destination" to="/activity">
              <span class="destination-icon events"><span class="i-carbon-events" /></span>
              <span><strong>活动中心</strong><small>查看活动与可领奖励</small></span>
              <span class="i-carbon-chevron-right" />
            </RouterLink>
          </div>
          <div v-if="nextStep" class="next-step">
            <button class="section-link" type="button" @click="nextStep.action">{{ nextStep.label }}</button>
            <button class="dismiss-step" type="button" aria-label="不再显示使用提示" @click="dismissChecklist"><span class="i-carbon-close" /></button>
          </div>
        </section>

        <section class="home-logs">
          <div class="section-heading">
            <h2>最近动态</h2>
            <RouterLink class="section-link" to="/">查看全部</RouterLink>
          </div>
          <div class="inset-group">
            <div v-for="(log, index) in recentLogs" :key="index" class="inset-row log-row">
              <time :title="log.time">{{ String(log.time || '').split(' ').pop() }}</time>
              <span>{{ log.msg }}</span>
            </div>
            <p v-if="!recentLogs.length" class="inset-row log-row">
              {{ snapshotPending ? '还没有收到这次托管的动态' : '暂无托管动态' }}
            </p>
          </div>
          <div class="connection-line">
            <span>{{ todayLabel }}</span>
            <button
              v-if="snapshotPending || statusStore.error" type="button" class="section-link"
              :disabled="statusStore.loading" @click="statusStore.fetchStatus(currentAccountId)"
            >
              <span class="i-carbon-renew" />{{ updatesLabel }}
            </button>
            <span v-else>{{ updatesLabel }}</span>
          </div>
        </section>
      </div>
    </template>

    <ConfirmModal
      :show="confirmConfig.show"
      :title="confirmConfig.title"
      :message="confirmConfig.message"
      :type="confirmConfig.stopping ? 'danger' : 'primary'"
      :confirm-text="confirmConfig.stopping ? '停止托管' : '确认收获'"
      :loading="actionLoading"
      @confirm="confirmAction"
      @cancel="confirmConfig.show = false"
    />
  </div>
</template>

<style scoped>
.home-page {
  display: grid;
  gap: 18px;
  color: var(--ui-ink);
}

.home-notice,
.profile-account,
.profile-main,
.profile-controls,
.profile-meta,
.profile-title,
.profile-footer,
.next-step,
.connection-line {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 12px;
}

.home-notice {
  padding: 10px var(--group-inset);
  background: var(--ui-warning-soft);
  border-radius: var(--ui-radius-card);
}

.home-notice > span {
  flex: none;
  font-size: 18px;
  color: var(--ui-warning);
}

.announcement {
  align-items: flex-start;
  max-height: 160px;
  padding-block: 14px;
  overflow-y: auto;
  line-height: 1.6;
  background: var(--ui-primary-soft);
}

.announcement > span {
  color: var(--ui-primary);
}

.announcement p {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.welcome {
  overflow: hidden;
  width: min(100%, 480px);
  margin: clamp(8px, 6vh, 66px) auto;
}

.welcome-body {
  padding: 24px clamp(20px, 4vw, 32px) 14px;
  text-align: center;
}

.welcome h2 {
  font-size: 21px;
  font-weight: var(--fw-650);
}

.welcome p {
  margin: 10px auto 22px;
  max-width: 24em;
  color: var(--ui-muted);
  line-height: 1.7;
}

.welcome .section-link {
  margin-top: 6px;
}

.profile {
  padding: var(--group-inset) var(--group-inset) 2px;
}

.profile-main,
.profile-footer,
.next-step,
.connection-line {
  justify-content: space-between;
}

.profile-main {
  padding-bottom: 18px;
}

.profile-account {
  text-align: left;
}

.profile-title {
  gap: 6px;
}

.profile-title strong {
  min-width: 0;
  font-size: clamp(18px, 2vw, 21px);
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.profile-title > span {
  flex: none;
  color: var(--ui-primary);
}

.profile-meta {
  margin-top: 4px;
  flex-wrap: wrap;
  gap: 3px 10px;
  color: var(--ui-muted);
  font-size: 13px;
}

.account-state.is-online {
  color: var(--ui-success);
}

.account-state.needs-login {
  color: var(--ui-warning);
}

.profile-controls {
  flex: none;
}

.profile-controls .section-link {
  color: var(--ui-muted);
}

.profile-controls .section-link:hover {
  color: var(--ui-danger);
}

.profile-balance {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1.3fr) repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding: 16px 0;
  border-top: 1px solid var(--ui-border);
}

.profile-balance div {
  min-width: 0;
}

.profile-balance span {
  display: block;
  color: var(--ui-muted);
  font-size: 13px;
}

.profile-balance strong {
  display: block;
  margin-top: 2px;
  font-variant-numeric: tabular-nums;
  font-size: clamp(19px, 2.1vw, 26px);
  font-weight: var(--fw-650);
  letter-spacing: -0.025em;
  overflow-wrap: anywhere;
}

.profile-footer {
  min-height: 50px;
  border-top: 1px solid var(--ui-border);
}

.issue {
  margin-bottom: 16px;
  color: var(--ui-warning);
  line-height: 1.65;
}

.issue time {
  display: block;
  color: var(--ui-muted);
  font-size: 12px;
}

.home-grid {
  display: grid;
  min-width: 0;
  gap: 16px 24px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: auto 1fr;
}

.home-destinations {
  grid-column: 1;
  grid-row: 1 / 3;
}

.home-tasks,
.home-logs {
  grid-column: 2;
}

.destination {
  color: var(--ui-ink);
  text-align: left;
  text-decoration: none;
  min-height: 72px;
}

button.destination {
  width: calc(100% - var(--group-inset));
}

.destination strong {
  font-size: 15px;
  font-weight: var(--fw-600);
}

.destination small {
  display: block;
  margin-top: 3px;
  color: var(--ui-muted);
  font-size: 13px;
}

.destination-icon {
  display: grid;
  flex: none;
  width: 36px;
  height: 36px;
  place-items: center;
  border-radius: 10px;
  font-size: 19px;
  color: #fff;
}

.farm { background: #248557; }
.ranch { background: #b16b20; }
.trip { background: #3378bd; }
.events { background: #bf5469; }

.destination .i-carbon-chevron-right {
  margin-left: auto;
  flex: none;
  color: var(--ui-subtle);
}

.destination:hover strong,
.destination:hover .i-carbon-chevron-right {
  color: var(--ui-primary);
}

.task {
  padding-block: 5px;
}

.task-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--ui-primary);
}

.empty-task,
.loading {
  min-height: 70px;
  color: var(--ui-muted);
}

.empty-task .i-carbon-checkmark-filled {
  color: var(--ui-success);
  font-size: 18px;
}

.log-row {
  align-items: baseline;
  min-height: 50px;
  padding-block: 14px;
  font-size: 14px;
  overflow-wrap: anywhere;
}

.log-row time,
p.log-row,
.connection-line {
  color: var(--ui-muted);
  font-size: 13px;
}

.log-row time {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.connection-line {
  flex-wrap: wrap;
  padding: 12px 4px 0;
}

.next-step {
  padding-left: 4px;
}

.dismiss-step {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  color: var(--ui-muted);
}

.section-link:disabled {
  opacity: 0.55;
}

@media (max-width: 760px) {
  .home-page,
  .home-grid {
    gap: 12px;
    grid-template-columns: minmax(0, 1fr);
  }

  .home-grid > section {
    grid-column: auto;
    grid-row: auto;
  }

  .profile-controls {
    flex-direction: column;
    gap: 0;
    align-items: flex-end;
  }

  .profile-account {
    gap: 10px;
  }

  .profile-balance {
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
    gap: 8px 14px;
    padding-block: 14px;
  }

  .profile-balance strong {
    font-size: 18px;
  }

  .destination {
    min-height: 66px;
  }
}
</style>
