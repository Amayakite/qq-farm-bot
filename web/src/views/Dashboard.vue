<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import RunLogPanel from '@/components/RunLogPanel.vue'
import LevelForecast from '@/components/LevelForecast.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountDialogs } from '@/composables/useAccountDialogs'
import { getPlatformLabel, useAccountStore } from '@/stores/account'
import { useBagStore } from '@/stores/bag'
import { useStatusStore } from '@/stores/status'
import { useUserStore } from '@/stores/user'

const statusStore = useStatusStore()
const accountStore = useAccountStore()
const bagStore = useBagStore()
const {
  status,
  diamondBalance,
  realtimeConnected,
} = storeToRefs(statusStore)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const isOnline = computed(() => !!currentAccount.value?.running && status.value?.connection?.connected === true)
const { dashboardItems } = storeToRefs(bagStore)
const lastBagFetchAt = ref(0)
const { editAccount } = useAccountDialogs()
const userStore = useUserStore()

const displayName = computed(() => {
  const account = accountStore.currentAccount

  // Try to use nickname from status (game server)
  const gameName = status.value?.status?.name
  if (gameName) {
    // 如果有备注，显示为“昵称（备注）”
    if (account?.name && account.name !== gameName) {
      return `${gameName} (${account.name})`
    }
    return gameName
  }

  // Check login status
  if (!status.value?.connection?.connected) {
    if (account) {
      // 如果有备注和昵称，显示为“昵称（备注）”
      if (account.name && account.nick && account.name !== account.nick) {
        return `${account.nick} (${account.name})`
      }
      return account.name || account.nick || '未登录'
    }
    return '未登录'
  }

  // Fallback to account name (usually ID) or '未命名'
  if (account) {
    // 如果有备注和昵称，显示为“昵称（备注）”
    if (account.name && account.nick && account.name !== account.nick) {
      return `${account.nick} (${account.name})`
    }
    return account.name || account.nick || '未命名'
  }
  return '未命名'
})

// Exp Rate & Time to Level
const expRate = computed(() => {
  const gain = status.value?.sessionExpGained || 0
  const uptime = status.value?.sessionElapsedSeconds ?? status.value?.uptime ?? 0
  if (!uptime)
    return '0/时'
  const hours = uptime / 3600
  const rate = hours > 0 ? (gain / hours) : 0
  return `${Math.floor(rate)}/时`
})

// Fertilizer & Collection
const fertilizerNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1011))
const fertilizerOrganic = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1012))
const collectionNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3001))
const collectionRare = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3002))

function formatBucketTime(item: any) {
  if (!item)
    return '0.0h'
  if (item.hoursText)
    return item.hoursText.replace('小时', 'h')
  const count = Number(item.count || 0)
  return `${(count / 3600).toFixed(1)}h`
}

// Next Check Countdown
const nextFarmCheck = ref('--:--:--')
const nextFriendCheck = ref('--:--:--')
const localUptime = ref(0)
let localNextFarmRemainSec = 0
let localNextFriendRemainSec = 0
let farmQuiet = false
let friendQuiet = false

function updateCountdowns() {
  // Update uptime
  if (!status.value?.connection?.connected) {
    nextFarmCheck.value = '账号未登录'
    nextFriendCheck.value = '账号未登录'
  }
  else {
    localUptime.value++
    if (farmQuiet) {
      nextFarmCheck.value = '静默中'
    }
    else if (localNextFarmRemainSec > 0) {
      localNextFarmRemainSec--
      nextFarmCheck.value = formatDuration(localNextFarmRemainSec)
    }
    else {
      nextFarmCheck.value = '巡查中...'
    }

    if (friendQuiet) {
      nextFriendCheck.value = '静默中'
    }
    else if (localNextFriendRemainSec > 0) {
      localNextFriendRemainSec--
      nextFriendCheck.value = formatDuration(localNextFriendRemainSec)
    }
    else {
      nextFriendCheck.value = '巡查中...'
    }
  }
}

watch(() => status.value?.nextChecks, (nextChecks) => {
  if (nextChecks) {
    // Only update local counters if they are significantly different or 0
    // Actually, we should sync from server periodically.
    // Here we just take server value when it comes.
    localNextFarmRemainSec = nextChecks.farmRemainSec || 0
    // 统一好友任务倒计时；兼容旧 Worker 返回的帮助/偷菜字段。
    localNextFriendRemainSec = nextChecks.friendRemainSec
      ?? nextChecks.helpRemainSec
      ?? nextChecks.stealRemainSec
      ?? 0
    farmQuiet = !!nextChecks.farmQuiet
    friendQuiet = nextChecks.friendQuiet
      ?? nextChecks.helpQuiet
      ?? nextChecks.stealQuiet
      ?? false
    updateCountdowns() // Update immediately
  }
}, { immediate: true })

watch(() => status.value?.uptime, (uptime) => {
  if (uptime !== undefined)
    localUptime.value = uptime
}, { immediate: true })

function formatDuration(seconds: number) {
  if (seconds <= 0)
    return '00:00:00'
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)

  const pad = (n: number) => n.toString().padStart(2, '0')

  if (d > 0)
    return `${d}天 ${pad(h)}:${pad(m)}:${pad(s)}`
  return `${pad(h)}:${pad(m)}:${pad(s)}`
}

const OP_META: Record<string, { label: string, icon: string, color: string }> = {
  harvest: { label: '收获', icon: 'i-carbon-wheat', color: 'text-green-500' },
  farming: { label: '一键务农', icon: 'i-carbon-agriculture-analytics', color: 'text-yellow-500' },
  fertilize: { label: '施肥', icon: 'i-carbon-chemistry', color: 'text-emerald-500' },
  plant: { label: '种植', icon: 'i-carbon-sprout', color: 'text-lime-500' },
  steal: { label: '偷菜', icon: 'i-carbon-run', color: 'text-orange-500' },
  helpFarming: { label: '帮务农', icon: 'i-carbon-collaborate', color: 'text-yellow-400' },
  taskClaim: { label: '任务', icon: 'i-carbon-task-complete', color: 'text-indigo-500' },
  sell: { label: '出售', icon: 'i-carbon-currency-dollar', color: 'text-pink-500' },
}

const filteredOperations = computed(() => {
  const ops = status.value?.operations || {}
  const result: Record<string, number> = {}
  for (const key of Object.keys(ops)) {
    if (key !== 'upgrade' && key !== 'levelUp') {
      result[key] = ops[key]
    }
  }
  return result
})

function getOpName(key: string | number) {
  return OP_META[String(key)]?.label || String(key)
}

function getOpIcon(key: string | number) {
  return OP_META[String(key)]?.icon
}

const platformLabel = computed(() => getPlatformLabel(accountStore.currentAccount?.platform))
const accountAvatar = computed(() => {
  const account = accountStore.currentAccount
  if (!account)
    return ''
  const live = String(status.value?.accountId || '') === String(account.id || '')
    ? String(status.value?.status?.avatarUrl || '').trim()
    : ''
  return live || String(account.avatar || '').trim()
})
const failedAccountAvatar = ref('')

watch(accountAvatar, () => {
  failedAccountAvatar.value = ''
})

function handleAccountAvatarError(event: Event) {
  failedAccountAvatar.value = (event.currentTarget as HTMLImageElement | null)?.getAttribute('src') || ''
}

function formatPlainNumber(value: unknown) {
  const num = Number(value)
  return Number.isFinite(num) ? num.toLocaleString('zh-CN') : '0'
}

function getExpPercent(p: any) {
  if (!p || !p.needed)
    return 0
  return Math.min(100, Math.max(0, (p.current / p.needed) * 100))
}

function formatAssetAmount(value: unknown) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)).toLocaleString('zh-CN') : '0'
}

async function refreshBag(force = false) {
  if (!currentAccountId.value)
    return
  if (!currentAccount.value?.running)
    return
  if (!status.value?.connection?.connected)
    return

  const now = Date.now()
  if (!force && now - lastBagFetchAt.value < 2500)
    return
  lastBagFetchAt.value = now
  await bagStore.fetchBag(currentAccountId.value)
}

async function refreshDiamond() {
  if (!currentAccountId.value || !currentAccount.value?.running)
    return
  if (!status.value?.connection?.connected)
    return
  await statusStore.fetchDiamond(currentAccountId.value)
}

async function refresh() {
  if (currentAccountId.value) {
    const acc = currentAccount.value
    if (!acc)
      return

    // 首次加载、断线兜底时走 HTTP；连接正常时优先走 WS 实时推送
    if (!realtimeConnected.value) {
      await statusStore.fetchStatus(currentAccountId.value)
    }


    // 仅在账号已运行且连接就绪后拉背包，避免启动阶段触发500
    await refreshBag()
  }
}


watch(currentAccountId, async () => {
  diamondBalance.value = 0
  await refresh()
  await refreshDiamond()
})

watch(() => status.value?.connection?.connected, (connected) => {
  if (connected) {
    refreshBag(true)
    refreshDiamond()
  }
})

function operationsEqual(next: Record<string, unknown> | null | undefined, prev: Record<string, unknown> | null | undefined) {
  const nextOperations = next || {}
  const prevOperations = prev || {}
  const nextKeys = Object.keys(nextOperations)
  const prevKeys = Object.keys(prevOperations)
  return nextKeys.length === prevKeys.length && nextKeys.every(key => nextOperations[key] === prevOperations[key])
}

watch(() => status.value?.operations, (next, prev) => {
  if (!realtimeConnected.value || operationsEqual(next, prev))
    return
  refreshBag()
})

onMounted(async () => {
  await refresh()
  await refreshDiamond()
})

// Countdown timer (every 1s)
useIntervalFn(updateCountdowns, 1000)
</script>

<template>
  <div v-if="!currentAccountId" class="page-stack flex flex-col gap-5">
    <section class="farm-card rounded-2xl p-6">
      <EmptyState
        title="还没有添加游戏账号"
        description="添加账号后，这里会显示农场概览、土地状态和运行日志。"
        icon="i-carbon-sprout"
      >
        <div class="flex flex-wrap justify-center gap-2">
          <BaseButton variant="primary" size="sm" @click="editAccount()">
            添加游戏账号
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :to="userStore.homePath">
            返回首页
          </BaseButton>
        </div>
      </EmptyState>
    </section>
  </div>

  <div v-else class="page-stack flex flex-col gap-5">
    <!-- Overview -->
    <div class="overview-grid">
      <!-- 账号：身份、在线状态与等级进度 -->
      <section class="ov-card ov-account">
        <div class="ov-account__head">
          <div class="ov-avatar" :class="{ 'is-online': isOnline }">
            <img v-if="accountAvatar && accountAvatar !== failedAccountAvatar" :key="accountAvatar" :src="accountAvatar" alt="" @error="handleAccountAvatarError">
            <span v-else class="i-carbon-user-avatar" />
            <i class="ov-avatar__dot" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="ov-account__name-row">
              <strong class="ov-account__name" :title="displayName">{{ displayName }}</strong>
              <span class="ov-level">Lv.{{ status?.status?.level || 0 }}</span>
            </div>
            <div class="ov-presence">
              <span class="ov-presence__state" :class="isOnline ? 'is-online' : 'is-offline'">{{ isOnline ? '在线' : '离线' }}</span>
              <span v-if="isOnline" class="ov-presence__item"><span class="i-carbon-time" />已运行 {{ formatDuration(localUptime) }}</span>
              <span v-if="platformLabel" class="ov-presence__item">{{ platformLabel }}</span>
            </div>
          </div>
        </div>

        <div class="ov-exp">
          <div class="ov-exp__labels">
            <span>经验</span>
            <span class="ov-exp__value">
              {{ formatPlainNumber(status?.levelProgress?.current) }} / {{ status?.levelProgress?.needed ? formatPlainNumber(status.levelProgress.needed) : '?' }}
              <b>{{ Math.floor(getExpPercent(status?.levelProgress)) }}%</b>
            </span>
          </div>
          <div class="ov-exp__track">
            <div class="ov-exp__bar" :style="{ width: `${getExpPercent(status?.levelProgress)}%` }" />
          </div>
        </div>

        <div class="ov-account__foot">
          <span>本次经验/时 <b>{{ expRate }}</b></span>
          <span v-if="isOnline && status?.farmRate?.available && status.farmRate.plantedCount" title="按当前作物和土地加成估算，金币已扣除种子成本">
            理论每小时 · 经验 {{ Math.floor(status.farmRate.expPerHour) }} · 净金币 {{ Math.floor(status.farmRate.netProfitPerHour).toLocaleString() }}
            <small v-if="status.farmRate.missingAnalyticsCount || status.farmRate.unknownBuffCount">（部分数据缺失）</small>
          </span>
          <LevelForecast v-if="isOnline" class="ov-forecast" :forecast="status?.levelForecast" />
        </div>
      </section>

      <!-- 资产 -->
      <section class="ov-card">
        <h3 class="ov-card__title">
          资产
        </h3>
        <div class="ov-tiles">
          <div class="ov-tile">
            <span class="ov-tile__label"><span class="i-fas-coins text-yellow-500" />金币</span>
            <strong class="ov-tile__value">{{ formatAssetAmount(status?.status?.gold) }}</strong>
            <small v-if="(status?.sessionGoldGained || 0) !== 0" class="ov-tile__delta" :class="(status?.sessionGoldGained || 0) > 0 ? 'is-up' : 'is-down'">
              本次 {{ (status?.sessionGoldGained || 0) > 0 ? '+' : '' }}{{ formatPlainNumber(status?.sessionGoldGained) }}
            </small>
          </div>
          <div class="ov-tile">
            <span class="ov-tile__label"><span class="i-fas-ticket-alt text-emerald-500" />点券</span>
            <strong class="ov-tile__value">{{ formatAssetAmount(status?.status?.coupon) }}</strong>
            <small v-if="(status?.sessionCouponGained || 0) !== 0" class="ov-tile__delta" :class="(status?.sessionCouponGained || 0) > 0 ? 'is-up' : 'is-down'">
              本次 {{ (status?.sessionCouponGained || 0) > 0 ? '+' : '' }}{{ formatPlainNumber(status?.sessionCouponGained) }}
            </small>
          </div>
          <div class="ov-tile">
            <span class="ov-tile__label"><span class="i-fas-seedling text-amber-500" />金豆豆</span>
            <strong class="ov-tile__value">{{ formatAssetAmount(status?.status?.goldBean) }}</strong>
          </div>
          <div class="ov-tile">
            <span class="ov-tile__label"><span class="i-fas-gem text-cyan-500" />钻石</span>
            <strong class="ov-tile__value">{{ formatAssetAmount(diamondBalance) }}</strong>
          </div>
        </div>
        <details v-if="status?.balanceChanges?.length" class="mt-3 text-sm">
          <summary class="cursor-pointer py-2">本次托管 · 余额变动</summary>
          <p class="mb-2 text-xs opacity-70">最近 20 次余额变化，同一次同步内的收支合并显示。</p>
          <div v-for="(row, index) in status.balanceChanges" :key="index" class="flex items-center justify-between gap-2 py-1 tabular-nums">
            <time>{{ new Date(row.time).toLocaleTimeString() }}</time>
            <span>{{ row.currency }}</span>
            <strong :class="row.delta > 0 ? 'text-emerald-600' : 'text-orange-600'">{{ row.delta > 0 ? '+' : '' }}{{ formatPlainNumber(row.delta) }}</strong>
            <span>余 {{ formatPlainNumber(row.balance) }}</span>
          </div>
        </details>
      </section>

      <!-- 库存：化肥容器与收藏点 -->
      <section class="ov-card">
        <h3 class="ov-card__title">
          库存
        </h3>
        <div class="ov-tiles">
          <div class="ov-tile">
            <span class="ov-tile__label"><span class="i-fas-flask text-emerald-500" />普通化肥</span>
            <strong class="ov-tile__value">{{ formatBucketTime(fertilizerNormal) }}</strong>
          </div>
          <div class="ov-tile">
            <span class="ov-tile__label"><span class="i-fas-vial text-emerald-500" />有机化肥</span>
            <strong class="ov-tile__value">{{ formatBucketTime(fertilizerOrganic) }}</strong>
          </div>
          <div class="ov-tile">
            <span class="ov-tile__label"><span class="i-fas-bookmark text-violet-400" />普通收藏点</span>
            <strong class="ov-tile__value">{{ formatPlainNumber(collectionNormal?.count) }}</strong>
          </div>
          <div class="ov-tile">
            <span class="ov-tile__label"><span class="i-fas-gem text-violet-400" />典藏收藏点</span>
            <strong class="ov-tile__value">{{ formatPlainNumber(collectionRare?.count) }}</strong>
          </div>
        </div>
      </section>
    </div>

    <!-- Main Content Flex -->
    <div class="flex min-w-0 flex-1 flex-col items-stretch gap-4 lg:flex-row">
      <!-- Logs (Left Column) -->
      <div class="min-w-0 flex flex-1 flex-col">
        <!-- Logs -->
        <div class="flex min-w-0 flex-1 flex-col farm-card p-4 md:overflow-hidden md:p-5">
          <RunLogPanel default-module="farm" :max-logs="200" list-class="max-h-[50vh] min-h-0 flex-1" />
        </div>
      </div>

      <!-- Right Column Stack -->
      <div class="min-w-0 flex flex-col gap-4 lg:w-72 lg:self-start">
        <!-- Next Checks -->
        <div class="flex flex-col farm-card p-4 md:p-5">
          <h3 class="mb-4 flex items-center gap-2 text-base font-semibold">
            <span class="i-carbon-time" /> <span>下次巡查倒计时</span>
          </h3>
          <div class="flex flex-col justify-center gap-4">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
                <span class="i-carbon-sprout text-lg text-green-500" />
                <span>农场</span>
              </div>
              <div class="text-lg tabular-nums font-bold">
                {{ nextFarmCheck }}
              </div>
            </div>
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
                <span class="i-carbon-collaborate text-lg text-blue-500" />
                <span>好友任务</span>
              </div>
              <div class="text-lg tabular-nums font-bold">
                {{ nextFriendCheck }}
              </div>
            </div>
          </div>
        </div>

        <!-- Operations Grid -->
        <div class="farm-card p-4 md:p-5">
          <h3 class="mb-3 flex items-center gap-2 text-base font-semibold">
            <span class="i-carbon-chart-column" /> <span>今日统计</span>
          </h3>
          <EmptyState
            v-if="!status?.connection?.connected"
            bare
            title="账号未登录"
            description="启动账号后显示今日收获与互动统计"
            icon="i-carbon-connection-signal-off"
          />
          <div v-else class="grid grid-cols-2 gap-x-5 lg:grid-cols-1">
            <div
              v-for="(val, key) in filteredOperations"
              :key="key"
              class="flex items-center justify-between border-b border-[var(--ui-border)] py-2 last:border-b-0"
            >
              <div class="flex items-center gap-2">
                <span class="select-none text-base 2xl:text-lg" :class="getOpIcon(key)" />
                <div class="text-xs text-gray-500 2xl:text-sm">
                  {{ getOpName(key) }}
                </div>
              </div>
              <div class="text-sm font-bold 2xl:text-base">
                {{ val }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped src="@/styles/overview.css"></style>
