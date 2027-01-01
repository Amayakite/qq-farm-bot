<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useUserStore } from '@/stores/user'

const userStore = useUserStore()
const route = useRoute()

const ownerItems = [
  { path: '/admin', label: '管理', icon: 'i-carbon-dashboard' },
  { path: '/admin/tenants', label: '用户', icon: 'i-carbon-user-admin' },
  { path: '/personal', label: '农场', icon: 'i-carbon-sprout' },
  { path: '/ranch', label: '牧场', icon: 'i-farm-barn' },
  { path: '/restaurant', label: '餐厅', icon: 'i-carbon-restaurant' },
  { path: '/settings', label: '我的', icon: 'i-carbon-settings' },
]

const tenantItems = [
  { path: '/home', label: '首页', icon: 'i-carbon-home' },
  { path: '/personal', label: '农场', icon: 'i-carbon-sprout' },
  { path: '/ranch', label: '牧场', icon: 'i-farm-barn' },
  { path: '/restaurant', label: '餐厅', icon: 'i-carbon-restaurant' },
  { path: '/activity', label: '活动', icon: 'i-carbon-events' },
  { path: '/settings', label: '我的', icon: 'i-carbon-settings' },
]

const items = computed(() => userStore.isOwner ? ownerItems : tenantItems)

// 牧场子页归在牧场标签，跨页面时保持当前位置可见。
const currentTab = computed(() => {
  if (route.meta.gameSpace === 'restaurant')
    return '/restaurant'
  if (route.meta.gameSpace === 'ranch')
    return '/ranch'
  if (route.name === 'admin-appearance')
    return '/admin'
  if ((route.name === 'pet-travel' || route.name === 'solar-calendar') && !userStore.isOwner)
    return '/activity'
  if (route.meta.group === 'game' && (route.name !== 'activity-center' || userStore.isOwner))
    return '/personal'
  return route.path
})
</script>

<template>
  <nav class="mobile-bottom-nav lg:hidden" aria-label="主要导航">
    <RouterLink
      v-for="item in items"
      :key="item.path"
      :to="item.path"
      class="mobile-bottom-nav__item"
      :class="{ 'is-current': currentTab === item.path }"
      :aria-current="currentTab === item.path ? 'page' : undefined"
    >
      <div :class="item.icon" class="mobile-bottom-nav__icon" />
      <span>{{ item.label }}</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
.mobile-bottom-nav {
  flex: none;
  display: none;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  padding: 4px max(8px, env(safe-area-inset-right)) max(4px, env(safe-area-inset-bottom)) max(8px, env(safe-area-inset-left));
  border-top: 1px solid var(--ui-border);
  background: var(--ui-surface);
}

@media (max-width: 1023px) {
  .mobile-bottom-nav {
    display: grid;
  }
}

.mobile-bottom-nav__item {
  display: flex;
  min-width: 0;
  min-height: 50px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 4px;
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: var(--fw-500);
  line-height: 1.15;
  text-decoration: none;
  transition: color 0.16s ease;
}

.mobile-bottom-nav__icon {
  width: 23px;
  height: 23px;
}

.mobile-bottom-nav__item.is-current {
  color: var(--ui-primary);
  font-weight: var(--fw-700);
}

@media (orientation: landscape) and (max-height: 500px) {
  .mobile-bottom-nav__item {
    flex-direction: row;
    min-height: 40px;
    gap: 7px;
    font-size: 13px;
  }
}
</style>
