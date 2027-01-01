<script setup lang="ts">
import { useMediaQuery, useResizeObserver } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AccountSwitcher from '@/components/AccountSwitcher.vue'
import MobileBottomNav from '@/components/MobileBottomNav.vue'
import PageHeader from '@/components/PageHeader.vue'
import Sidebar from '@/components/Sidebar.vue'
import { provideAccountDialogs } from '@/composables/useAccountDialogs'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useUserStore } from '@/stores/user'

const appStore = useAppStore()
const accountStore = useAccountStore()
const userStore = useUserStore()
const route = useRoute()
// 餐厅页签共享一份账号快照。切换游戏账号时重建组件，清空弹窗、报价和操作草稿。
const viewKey = computed(() => {
  const workspace = route.meta.gameSpace === 'restaurant' && route.meta.restaurantSection !== 'settings'
    ? 'restaurant:' + accountStore.currentAccountId
    : route.path
  return [userStore.userInfo?.role, userStore.userInfo?.id || userStore.userInfo?.username, workspace].join(':')
})
const isDesktop = useMediaQuery('(min-width: 1024px)')
provideAccountDialogs(() => accountStore.currentAccountId, () => userStore.userInfo?.id)
const { sidebarOpen, activityDetailOpen } = storeToRefs(appStore)
const drawerOpen = computed(() => sidebarOpen.value && !isDesktop.value)
watch(isDesktop, () => appStore.closeSidebar())
watch(drawerOpen, async (open) => {
  await nextTick()
  const target = open ? '#app-sidebar .navigation-close' : '.navigation-toggle'
  document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
})
// 页头固定在滚动区之外；活动详情自带标题栏，打开时隐藏通用页头。
const activityDetail = computed(() => ['activity-center', 'ranch-activity-center'].includes(String(route.name)) && activityDetailOpen.value)
const showPageHeader = computed(() => !route.meta.fullBleed && !activityDetail.value)
const scrolled = ref(false)
const scrollEl = ref<HTMLElement | null>(null)
const pageTabsTarget = ref<HTMLElement | null>(null)
provide('page-tabs-target', pageTabsTarget)

function measureScrollbar() {
  const el = scrollEl.value
  if (!el)
    return
  // 页头右边缘与滚动区对齐：经典滚动条占位时让出它的宽度，悬浮滚动条（手机）为 0。
  el.parentElement?.style.setProperty('--scrollbar-w', `${Math.max(0, el.offsetWidth - el.clientWidth)}px`)
}

function onPageScroll(event: Event) {
  scrolled.value = (event.target as HTMLElement).scrollTop > 2
}

watch(() => route.fullPath, async () => {
  scrolled.value = false
  await nextTick()
  scrollEl.value?.scrollTo({ top: 0 })
  measureScrollbar()
}, { immediate: true })
useResizeObserver(scrollEl, measureScrollbar)
</script>

<template>
  <div class="liquid-layout w-screen flex overflow-hidden">
    <div
      v-if="drawerOpen"
      class="navigation-overlay fixed inset-0 z-40 lg:hidden"
      @click="appStore.closeSidebar"
    />

    <Sidebar />

    <main :inert="drawerOpen" class="app-main relative min-h-0 min-w-0 flex flex-1 flex-col overflow-hidden">
      <div class="app-content min-h-0 flex flex-1 flex-col overflow-hidden" :class="{ 'is-scrolled': scrolled }">
        <div v-if="showPageHeader" class="page-header-bar">
          <div class="page-header-content">
            <PageHeader />
            <div ref="pageTabsTarget" class="page-tabs-host" />
          </div>
        </div>
        <div
          ref="scrollEl"
          class="page-scroll custom-scrollbar flex flex-1 flex-col"
          :class="[
            route.meta.fullBleed ? 'overflow-hidden p-0' : 'overflow-y-auto',
            { 'page-scroll--fill': activityDetail },
          ]"
          @scroll.passive="onPageScroll"
        >
          <RouterView v-slot="{ Component }">
            <div :key="viewKey" class="page-view min-h-0 min-w-0 w-full flex flex-1 flex-col">
              <component :is="Component" />
            </div>
          </RouterView>
        </div>
      </div>
    </main>

    <MobileBottomNav v-if="!route.meta.fullBleed" :inert="drawerOpen" />
    <AccountSwitcher />
  </div>
</template>

<style scoped>
.liquid-layout {
  height: 100vh;
  height: 100dvh;
}

@media (prefers-reduced-motion: no-preference) {
  .page-view {
    animation: page-arrive 160ms ease-out;
  }
}
@keyframes page-arrive {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.navigation-overlay {
  background: rgba(0, 0, 0, 0.32);
}

/* 页头、标签页与内容区使用同一组边距。 */
.app-content {
  --page-pad: clamp(20px, 2.4vw, 36px);
  --sticky-top: 0px;
}

.page-header-bar {
  position: relative;
  z-index: 20;
  flex-shrink: 0;
  margin-right: var(--scrollbar-w, 0px);
  padding: max(14px, env(safe-area-inset-top)) var(--page-pad) 10px;
  background: var(--ui-bg);
}

.is-scrolled .page-header-bar:not(:has(.page-tabs)) {
  box-shadow: 0 1px 0 var(--ui-border);
}

.page-header-content {
  width: 100%;
  max-width: 1440px;
  margin-inline: auto;
}

.page-header-bar:has(.page-tabs) {
  padding-bottom: 0;
}

.page-tabs-host:empty {
  display: none;
}

.page-scroll {
  position: relative;
  z-index: 0;
  min-height: 0;
  padding: 0 var(--page-pad) max(28px, env(safe-area-inset-bottom));
  isolation: isolate;
}

.page-scroll > :deep(*) {
  flex: 0 0 auto;
  width: 100%;
  max-width: 1440px;
  margin-block-start: 16px;
  margin-inline: auto;
}

/* 活动详情隐藏通用页头；普通详情沿用页面滚动，游戏外壳保留内部滚动。 */
.page-scroll--fill > :deep(*) {
  margin-block-start: 0;
  flex: 1 1 auto;
  min-height: 0;
}

.page-scroll--fill :deep(.activity-shell) {
  flex: 1 1 auto;
  min-height: 0;
}

@media (max-width: 1023px) {
  /* 底栏参与布局，让每个页面的最后一行都能自然滚出。 */
  .liquid-layout {
    flex-direction: column;
  }

  .app-content {
    --page-pad: max(16px, env(safe-area-inset-left), env(safe-area-inset-right));
  }

  .page-header-bar {
    padding-top: max(6px, env(safe-area-inset-top));
    padding-bottom: 4px;
  }

  .page-scroll {
    padding-bottom: 20px;
  }

  .page-scroll:not(.page-scroll--fill) > :deep(*) {
    margin-block-start: 12px;
  }
}

@media (max-width: 375px) {
  .app-content {
    --page-pad: 12px;
  }
}
</style>
