<script setup lang="ts">
import { useDateFormat, useIntervalFn, useMediaQuery, useNow } from '@vueuse/core'
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { NTooltip } from 'naive-ui/es/tooltip'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import AccountAvatar from '@/components/ui/AccountAvatar.vue'
import BrandMark from '@/components/ui/BrandMark.vue'
import { useAccountDialogs } from '@/composables/useAccountDialogs'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { getSpaceMenu, restaurantMenuRoutes } from '@/router/menu'
import { getPlatformLabel, hostingLabel, useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useAppUpdateStore } from '@/stores/app-update'
import { usePublicConfigStore } from '@/stores/public-config'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const appStore = useAppStore()
const appUpdateStore = useAppUpdateStore()
const userStore = useUserStore()
const publicConfig = usePublicConfigStore()
const toast = useToastStore()
const route = useRoute()
const router = useRouter()
const isAdminRoute = computed(() => route.meta.group === 'admin' || (userStore.isOwner && route.name === 'Settings'))
const isDesktop = useMediaQuery('(min-width: 1024px)')
const { currentAccount } = storeToRefs(accountStore)
const { status, realtimeConnected, realtimeReconnectCount } = storeToRefs(statusStore)
const { sidebarOpen, sidebarCollapsed } = storeToRefs(appStore)
const isSidebarCollapsed = computed(() => isDesktop.value && sidebarCollapsed.value)
const { pickAccount, editAccount, editorOpen, pickerOpen, remark } = useAccountDialogs()
const showProfile = ref(false)
const tokenVisible = ref(false)
const { copied: tokenCopied, copy: copyText, reset: resetCopy } = useCopyFeedback()
const wsErrorNotifiedAt = new Map<string, number>()
const userAvatar = computed(() => String(userStore.avatar || '').trim())
const failedUserAvatar = ref('')
const version = __APP_VERSION__

const systemConnected = ref(true)
const serverUptimeBase = ref(0)
const serverVersion = ref('')
const lastPingTime = ref(Date.now())
const now = useNow({ interval: 1000 })
const formattedTime = useDateFormat(now, 'YYYY-MM-DD HH:mm:ss')

async function checkConnection() {
  try {
    const res = await api.get('/api/ping', { skipErrorToast: true } as any)
    systemConnected.value = true
    if (res.data.ok && res.data.data) {
      if (res.data.data.uptime) {
        serverUptimeBase.value = res.data.data.uptime
        lastPingTime.value = Date.now()
      }
      if (res.data.data.version)
        serverVersion.value = res.data.data.version
    }
    const accountRef = currentAccount.value?.id || currentAccount.value?.uin
    if (accountRef)
      statusStore.connectRealtime(String(accountRef))
  }
  catch {
    systemConnected.value = false
  }
}

async function refreshStatusFallback() {
  if (realtimeConnected.value || statusStore.loading)
    return
  const accountRef = currentAccount.value?.id || currentAccount.value?.uin
  if (accountRef)
    await statusStore.fetchStatus(String(accountRef))
}

onMounted(() => {
  void accountStore.fetchAccounts()
  void checkConnection()
  void userStore.fetchUserInfo()
  void publicConfig.fetchConfig()
})

onBeforeUnmount(() => statusStore.disconnectRealtime())

useIntervalFn(checkConnection, 30000)
useIntervalFn(refreshStatusFallback, 10000)

watch(() => currentAccount.value?.id || currentAccount.value?.uin || '', (id) => {
  // connectRealtime 切换账号时会立即拉取一次状态。
  statusStore.connectRealtime(String(id))
}, { immediate: true })

watch(
  () => [status.value?.accountId, status.value?.status?.avatarUrl] as const,
  ([accountId, avatar]) => {
    const id = String(accountId || '')
    const url = String(avatar || '').trim()
    if (id && url)
      accountStore.syncAccountAvatar(id, url)
  },
)

const activeStatus = computed(() => {
  const account = currentAccount.value
  return account && String(status.value?.accountId) === String(account.id) ? status.value : undefined
})

watch(() => activeStatus.value?.wsError, (error) => {
  const account = currentAccount.value
  if (!error || Number(error.code) !== 400 || !account || editorOpen.value || pickerOpen.value || remark.value || showProfile.value || isAdminRoute.value)
    return
  const at = Number(error.at) || 0
  if (at <= (wsErrorNotifiedAt.get(account.id) || 0))
    return
  wsErrorNotifiedAt.set(account.id, at)
  editAccount(account)
}, { deep: true })

watch(realtimeReconnectCount, (count) => {
  if (count <= 0)
    return
  void checkConnection()
  void accountStore.fetchAccounts()
})

const uptime = computed(() => {
  const diff = Math.floor(serverUptimeBase.value + (now.value.getTime() - lastPingTime.value) / 1000)
  return `${Math.floor(diff / 3600)} 时 ${Math.floor((diff % 3600) / 60)} 分 ${diff % 60} 秒`
})

const displayName = computed(() => {
  const account = currentAccount.value
  if (!account)
    return accountStore.loading ? '读取账号…' : '添加游戏账号'
  const live = activeStatus.value?.status?.name
  const nickname = live && live !== '未登录' ? live : account.nick
  if (account.name && nickname && account.name !== nickname)
    return `${account.name}（${nickname}）`
  return account.name || nickname || account.uin || account.id
})

const hosting = computed(() => activeStatus.value?.hosting || currentAccount.value?.hosting)
const needsLogin = computed(() => hosting.value?.needsCode || hosting.value?.phase === 'relogin_required')
const connection = computed(() => {
  if (appUpdateStore.reconnecting)
    return { label: '正在重连', tone: 'attention' }
  if (!systemConnected.value)
    return { label: '服务离线', tone: 'offline' }
  if (!currentAccount.value)
    return { label: 'QQ 或微信', tone: '' }
  if (hosting.value) {
    const phase = hosting.value.phase
    return { label: hostingLabel(phase), tone: phase === 'online' ? 'online' : needsLogin.value ? 'attention' : '' }
  }
  return activeStatus.value?.connection?.connected
    ? { label: '运行中', tone: 'online' }
    : { label: '未连接', tone: '' }
})

const navGroups = computed(() => {
  const inRanch = route.meta.gameSpace === 'ranch'
  const inRestaurant = route.meta.gameSpace === 'restaurant'
  const restaurant = { path: '/restaurant', label: '餐厅', icon: 'i-carbon-restaurant' }
  const items = (inRestaurant ? restaurantMenuRoutes.filter(item => !['restaurant-opening', 'restaurant-battlepass'].includes(item.name)) : getSpaceMenu(inRanch))
    .filter(item => !item.meta?.ownerOnly || userStore.isOwner)
    .filter(item => !item.meta?.tenantOnly || userStore.isTenant)
    .filter(item => !item.meta?.tenantHidden || userStore.isOwner)
    .map(item => ({
      name: item.name,
      path: item.name === 'Settings' && userStore.isOwner ? '/settings?tab=system' : `/${item.path}`,
      label: item.name === 'Settings' && userStore.isOwner ? '系统设置' : item.label,
      icon: item.icon,
      group: item.meta?.group,
    }))

  const admin = items.filter(item => item.group === 'admin' || item.name === 'Settings')
  const shortcuts = [
    { path: '/', label: '农场概览', icon: 'i-carbon-sprout' },
    { path: '/ranch', label: '牧场概览', icon: 'i-farm-barn' },
    restaurant,
  ]
  if (isAdminRoute.value) {
    return [
      { label: '管理', items: admin },
      { label: '我的游戏', items: shortcuts },
    ]
  }
  if (inRanch || inRestaurant) {
    return [
      { label: inRestaurant ? '餐厅' : '牧场', items },
      { label: '切换空间', items: [
        inRestaurant ? { path: '/ranch', label: '牧场', icon: 'i-farm-barn' } : restaurant,
        { path: '/personal', label: '进入农场', icon: 'i-carbon-sprout' },
        userStore.isOwner
          ? { path: '/admin', label: '管理控制台', icon: 'i-carbon-dashboard' }
          : { path: '/home', label: '首页', icon: 'i-carbon-home' },
      ] },
    ]
  }

  const game = items.filter(item => item.group !== 'admin' && item.name !== 'Settings')
  return [
    { label: '农场', items: [...game, { path: '/ranch', label: '进入牧场', icon: 'i-farm-barn' }, restaurant] },
    { label: userStore.isOwner ? '管理' : '', items: admin },
  ]
})

watch(() => route.fullPath, () => {
  appStore.closeSidebar()
  showProfile.value = false
})
watch(showProfile, () => {
  tokenVisible.value = false
  resetCopy()
})
watch(() => userStore.userInfo?.id, () => {
  showProfile.value = false
}, { flush: 'sync' })

async function handleLogout() {
  showProfile.value = false
  await userStore.logout()
  await router.push('/login')
}

async function copyToken() {
  if (!userStore.token)
    return
  try {
    await copyText(userStore.token)
  }
  catch {
    toast.error('无法写入剪贴板，可以点开后手动复制')
  }
}
</script>

<template>
  <aside
    id="app-sidebar"
    class="app-sidebar"
    :class="{ 'is-open': sidebarOpen, 'is-collapsed': isSidebarCollapsed }"
    :inert="!isDesktop && !sidebarOpen"
    aria-label="主导航"
    @keydown.esc="appStore.closeSidebar()"
  >
    <div class="sidebar-brand">
      <RouterLink :to="userStore.homePath" :title="publicConfig.siteName" :aria-label="publicConfig.siteName" @click="appStore.closeSidebar()">
        <BrandMark :size="30" />
        <span v-if="!isSidebarCollapsed" class="truncate">{{ publicConfig.siteName }}</span>
      </RouterLink>
      <button v-if="!isDesktop" type="button" class="navigation-close" aria-label="关闭侧栏" @click="appStore.closeSidebar()">
        <span class="i-carbon-close" />
      </button>
    </div>

    <div v-if="!isAdminRoute || route.name === 'Settings'" class="selected-account">
      <button
        type="button" class="sidebar-control" :title="displayName"
        :aria-label="currentAccount ? `切换账号，当前为 ${displayName}` : '添加游戏账号'"
        aria-haspopup="dialog"
        @click="currentAccount || accountStore.loading ? pickAccount() : editAccount()"
      >
        <AccountAvatar :account="currentAccount" />
        <template v-if="!isSidebarCollapsed">
          <span class="sidebar-identity">
            <strong>{{ displayName }}</strong>
            <small>
              <span v-if="currentAccount" class="status-dot" :class="connection.tone" />
              {{ getPlatformLabel(currentAccount?.platform) }} {{ connection.label }}
            </small>
          </span>
          <span class="i-carbon-chevron-sort" aria-hidden="true" />
        </template>
      </button>
      <button
        v-if="currentAccount && (needsLogin || connection.label === '未连接')"
        type="button" class="sidebar-relogin" title="重新登录" aria-label="重新登录" @click="editAccount(currentAccount)"
      >
        <span class="i-carbon-renew" />
        <span v-if="!isSidebarCollapsed">重新登录</span>
      </button>
    </div>

    <nav class="sidebar-nav" aria-label="页面">
      <template v-for="group in navGroups" :key="group.label">
        <div v-if="group.label && !isSidebarCollapsed" class="sidebar-nav__group">{{ group.label }}</div>
        <div v-else class="sidebar-nav__divider" />
        <NTooltip
          v-for="item in group.items" :key="item.path" :disabled="!isSidebarCollapsed"
          placement="right" :show-arrow="false"
        >
          <template #trigger>
            <RouterLink
              :to="item.path" class="sidebar-nav__link" exact-active-class="is-current"
              :data-nav="item.path" :aria-label="item.label" @click="appStore.closeSidebar()"
            >
              <span class="nav-icon" :class="item.icon" />
              <span v-if="!isSidebarCollapsed">{{ item.label }}</span>
            </RouterLink>
          </template>
          {{ item.label }}
        </NTooltip>
      </template>
    </nav>

    <footer class="sidebar-user">
      <button
        type="button" class="sidebar-control" :title="userStore.username || '个人菜单'"
        aria-haspopup="dialog" aria-label="打开个人菜单" @click="showProfile = true"
      >
        <span class="profile-avatar">
          <img
            v-if="userAvatar && userAvatar !== failedUserAvatar" :key="userAvatar" :src="userAvatar" alt=""
            referrerpolicy="no-referrer" @error="failedUserAvatar = userAvatar"
          >
          <span v-else class="i-carbon-user-avatar" />
        </span>
        <span v-if="!isSidebarCollapsed" class="sidebar-identity">
          <strong>{{ userStore.username || '未登录' }}</strong>
          <small>
            {{ userStore.roleLabel }}
            <template v-if="userStore.isTenant && userStore.expiresInDays !== null">
              · 剩余 {{ userStore.expiresInDays }} 天
            </template>
            <template v-if="isAdminRoute">
              <span class="status-dot" :class="systemConnected ? 'online' : 'offline'" />
              {{ systemConnected ? '在线' : '离线' }}
            </template>
          </small>
        </span>
        <span v-if="!isSidebarCollapsed" class="i-carbon-overflow-menu-horizontal" aria-hidden="true" />
      </button>
      <ThemeSwitcher v-if="!isDesktop" />
    </footer>
  </aside>

  <NModal v-model:show="showProfile">
    <NCard class="profile" role="dialog" aria-modal="true" aria-label="个人菜单" :bordered="false" closable @close="showProfile = false">
      <template #header>
        {{ userStore.username || '我的账号' }}
      </template>
      <div class="profile-content">
        <div class="profile-caption">
          {{ userStore.roleLabel }}
          <template v-if="userStore.isTenant && userStore.expiresInDays !== null">
            · 剩余 {{ userStore.expiresInDays }} 天
          </template>
        </div>
        <template v-if="userStore.isOwner">
          <RouterLink class="profile-link" to="/admin" @click="showProfile = false"><span class="i-carbon-dashboard" />管理概览</RouterLink>
          <RouterLink class="profile-link" to="/admin/tenants" @click="showProfile = false"><span class="i-carbon-user-admin" />用户与激活码</RouterLink>
          <RouterLink class="profile-link" to="/admin/appearance" @click="showProfile = false"><span class="i-carbon-color-palette" />外观设置</RouterLink>
        </template>
        <RouterLink v-else-if="userStore.isTenant" class="profile-link" to="/renew"><span class="i-carbon-renew" />账号续费</RouterLink>
        <RouterLink class="profile-link" to="/settings?tab=account" @click="showProfile = false"><span class="i-carbon-settings" />管理游戏账号</RouterLink>
        <details v-if="userStore.token" class="profile-details" @toggle="tokenVisible = false">
          <summary>我的 Token</summary>
          <div class="token-field">
            <code>{{ tokenVisible ? userStore.token : '••••••••••••' }}</code>
            <button type="button" :aria-label="tokenVisible ? '隐藏 Token' : '显示 Token'" @click="tokenVisible = !tokenVisible">
              <span :class="tokenVisible ? 'i-carbon-view-off' : 'i-carbon-view'" />
            </button>
            <button type="button" :aria-label="tokenCopied ? '已复制' : '复制 Token'" @click="copyToken">
              <span :class="tokenCopied ? 'i-carbon-checkmark' : 'i-carbon-copy'" />
            </button>
          </div>
        </details>
        <details class="profile-details">
          <summary>服务与版本</summary>
          <div>{{ systemConnected ? '服务在线' : '服务离线' }} · {{ uptime }}</div>
          <div>{{ formattedTime }}</div>
          <div>Web v{{ version }} <span v-if="serverVersion">· Core v{{ serverVersion }}</span></div>
          <a v-if="!publicConfig.hideUpstreamLinks" href="https://github.com/liyangpengs/qq-farm-bot" target="_blank" rel="noopener noreferrer" class="section-link">
            <span class="i-carbon-logo-github" /> 开源地址
          </a>
        </details>
        <button class="profile-link logout" type="button" @click="handleLogout">
          <span class="i-carbon-logout" />退出登录
        </button>
      </div>
    </NCard>
  </NModal>
</template>

<style scoped>
.app-sidebar {
  position: relative;
  z-index: 50;
  display: flex;
  flex: none;
  flex-direction: column;
  width: clamp(224px, 18vw, 264px);
  height: 100%;
  padding-inline: 12px;
  border-right: 1px solid var(--ui-border);
  background: var(--ui-surface);
  color: var(--ui-ink);
  transition: transform 0.2s ease, width 0.2s ease;
}

.sidebar-brand,
.sidebar-brand a,
.sidebar-control,
.sidebar-user,
.sidebar-nav__link {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  text-decoration: none;
  color: inherit;
}

.sidebar-brand {
  flex: none;
  min-height: 72px;
  justify-content: space-between;
  padding: 0 8px;
  font-size: 16px;
  font-weight: var(--fw-650);
}

.sidebar-brand a {
  min-height: 44px;
}

.navigation-close {
  display: grid;
  place-items: center;
  flex: none;
  width: 44px;
  height: 44px;
  font-size: 20px;
}

.sidebar-control {
  width: 100%;
  min-height: 54px;
  padding: 9px 10px;
  border-radius: 12px;
  text-align: left;
}

.selected-account {
  margin: 4px 0;
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.sidebar-control:hover,
.sidebar-nav__link:hover {
  background: var(--ui-bg-soft);
}

.sidebar-identity {
  flex: 1;
  min-width: 0;
}

.sidebar-identity strong,
.sidebar-identity small {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.sidebar-identity strong {
  font-size: 14px;
  font-weight: var(--fw-600);
}

.sidebar-identity small {
  margin-top: 2px;
  font-size: 12px;
  color: var(--ui-muted);
}

.status-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  margin: 0 3px 1px 0;
  background: var(--ui-subtle);
}

.status-dot.online { background: var(--ui-success); }
.status-dot.offline { background: var(--ui-danger); }
.status-dot.attention { background: var(--ui-warning); }

.sidebar-relogin {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  min-height: 42px;
  width: 100%;
  border-top: 1px solid var(--ui-border);
  color: var(--ui-primary);
  font-size: 14px;
  font-weight: var(--fw-500);
}

.sidebar-nav {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  padding-bottom: 14px;
  scrollbar-width: thin;
}

.sidebar-nav__group {
  padding: 18px 12px 6px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
}

.sidebar-nav__divider {
  margin: 12px 10px;
  border-top: 1px solid var(--ui-border);
}

.sidebar-nav__link {
  min-height: 42px;
  padding: 0 12px;
  border-radius: 10px;
  margin: 2px 0;
  font-size: 15px;
  white-space: nowrap;
  transition: background-color 120ms ease;
}

.nav-icon {
  width: 20px;
  height: 20px;
  flex: none;
  color: var(--ui-primary);
}

.sidebar-nav__link.is-current {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

.sidebar-user {
  flex: none;
  gap: 4px;
  padding: 10px 0;
  border-top: 1px solid var(--ui-border);
}

.profile-avatar {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  overflow: hidden;
  font-size: 24px;
}

.profile-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.profile {
  width: min(384px, calc(100vw - 32px));
  max-height: calc(100dvh - 48px);
  overflow-y: auto;
  overflow-wrap: anywhere;
}

.profile-caption {
  font-size: 13px;
  color: var(--ui-muted);
  margin-bottom: 12px;
}

.profile-link {
  display: flex;
  width: 100%;
  min-height: 48px;
  align-items: center;
  gap: 10px;
  color: var(--ui-primary);
  text-decoration: none;
  font-size: 15px;
}

.profile-link + .profile-link,
.profile-details,
.logout {
  border-top: 1px solid var(--ui-border);
}

.logout {
  color: var(--ui-danger);
}

.profile-details {
  font-size: 13px;
  color: var(--ui-muted);
  line-height: 1.8;
  padding-bottom: 6px;
}

.profile-details summary {
  cursor: pointer;
  line-height: 44px;
  font-size: 14px;
}

.token-field {
  display: flex;
  align-items: center;
  padding-left: 10px;
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.token-field code {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  user-select: all;
}

.token-field button {
  display: grid;
  flex: none;
  width: 44px;
  height: 44px;
  place-items: center;
  font-size: 16px;
  color: var(--ui-primary);
}

.app-sidebar.is-collapsed {
  width: 72px;
  padding-inline: 10px;
}

.is-collapsed :is(.sidebar-brand, .sidebar-control, .sidebar-nav__link) {
  justify-content: center;
  padding-inline: 0;
}

.is-collapsed .sidebar-nav {
  scrollbar-width: none;
}

@media (max-width: 1023px) {
  .app-sidebar {
    position: fixed;
    inset: 0 auto 0 0;
    width: min(310px, calc(100vw - 44px));
    padding: env(safe-area-inset-top) 12px env(safe-area-inset-bottom) max(12px, env(safe-area-inset-left));
    transform: translateX(-100%);
    visibility: hidden;
    transition: transform 0.2s ease, visibility 0s 0.2s;
  }

  .app-sidebar.is-open {
    transform: translateX(0);
    visibility: visible;
    transition-delay: 0s;
  }

  .sidebar-brand {
    min-height: 62px;
    padding-right: 0;
  }

  .sidebar-nav__link {
    min-height: 46px;
  }
}

@media (max-height: 540px) {
  .app-sidebar {
    overflow-y: auto;
  }

  .sidebar-nav {
    flex: none;
    overflow: visible;
  }
}
</style>
