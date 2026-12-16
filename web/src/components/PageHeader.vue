<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import GameSpaceSwitch from '@/components/GameSpaceSwitch.vue'
import HelpDrawer from '@/components/HelpDrawer.vue'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import AccountAvatar from '@/components/ui/AccountAvatar.vue'
import { useAccountDialogs } from '@/composables/useAccountDialogs'
import { allMenuRoutes } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'

const route = useRoute()
const appStore = useAppStore()
const accounts = useAccountStore()
const { editAccount, pickAccount } = useAccountDialogs()
const accountName = computed(() => accounts.currentAccount?.name || accounts.currentAccount?.nick || '游戏账号')
const isDesktop = useMediaQuery('(min-width: 1024px)')
const { sidebarOpen, sidebarCollapsed } = storeToRefs(appStore)
const currentPage = computed(() => allMenuRoutes.find(item => item.name === route.name))
const showHelp = ref(false)
const showSpaceSwitch = computed(() => !route.meta.hideSpaceSwitch)
const navigationExpanded = computed(() => isDesktop.value ? !sidebarCollapsed.value : sidebarOpen.value)
const navigationToggleLabel = computed(() => navigationExpanded.value ? '收起侧栏' : '展开侧栏')
const navigationIcon = computed(() => {
  if (!isDesktop.value)
    return 'i-carbon-menu'
  return navigationExpanded.value ? 'i-carbon-side-panel-close' : 'i-carbon-side-panel-open'
})

function toggleNavigation() {
  if (isDesktop.value)
    appStore.toggleSidebarCollapsed()
  else
    appStore.toggleSidebar()
}
</script>

<template>
  <header class="page-header">
    <button
      class="navigation-toggle" type="button" aria-controls="app-sidebar"
      :aria-expanded="navigationExpanded" :aria-label="navigationToggleLabel"
      :title="navigationToggleLabel" @click="toggleNavigation"
    >
      <span :class="navigationIcon" aria-hidden="true" />
    </button>
    <h1 class="page-heading__title" tabindex="-1">
      {{ currentPage?.label || '首页' }}
    </h1>
    <div class="page-actions">
      <button
        v-if="!isDesktop && showSpaceSwitch" type="button" class="account-button" aria-haspopup="dialog"
        :aria-label="accounts.currentAccount ? `切换游戏账号，当前为 ${accountName}` : '添加游戏账号'"
        @click="accounts.currentAccount || accounts.loading ? pickAccount() : editAccount()"
      >
        <AccountAvatar :account="accounts.currentAccount" :size="28" />
        <span class="account-button__name">{{ accounts.currentAccount ? accountName : '添加账号' }}</span>
        <span v-if="accounts.currentAccount" class="i-carbon-chevron-down" />
      </button>
      <NButton quaternary circle title="使用帮助" aria-label="打开使用帮助" @click="showHelp = true">
        <span class="i-carbon-help text-xl" />
      </NButton>
      <ThemeSwitcher v-if="isDesktop || !showSpaceSwitch" />
      <GameSpaceSwitch v-if="showSpaceSwitch" />
    </div>
    <HelpDrawer v-model:show="showHelp" />
  </header>
</template>

<style scoped>
.page-header,
.page-actions,
.navigation-toggle,
.account-button {
  display: flex;
  align-items: center;
}

.page-header {
  min-height: 46px;
  gap: 10px;
}

.navigation-toggle {
  justify-content: center;
  margin-left: -9px;
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  color: var(--ui-primary);
  font-size: 20px;
}

.navigation-toggle:hover {
  background-color: var(--ui-primary-soft);
}

.page-heading__title {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  margin: 0;
  font-size: 25px;
  font-weight: var(--fw-700);
  letter-spacing: -0.02em;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.page-actions {
  flex: none;
  gap: 3px;
}

.account-button {
  min-height: 44px;
  min-width: 44px;
  justify-content: center;
  gap: 6px;
  color: var(--ui-primary);
}

.account-button__name {
  max-width: 6em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 1023px) {
  .page-header {
    gap: 2px;
  }

  .page-actions {
    margin-right: -6px;
    gap: 0;
  }

  .page-actions :deep(.n-button) {
    min-width: 44px;
    min-height: 44px;
  }

  .page-actions :deep(.game-space-switch) {
    padding-inline: 8px;
    color: var(--ui-primary);
  }

  .page-heading__title {
    font-size: 19px;
  }
}

@media (max-width: 530px) {
  .account-button__name,
  .account-button .i-carbon-chevron-down {
    display: none;
  }
}

@media (max-width: 375px) {
  .page-actions :deep(.game-space-switch .n-button__icon) {
    display: none;
  }

  .page-heading__title {
    font-size: 17px;
  }
}
</style>
