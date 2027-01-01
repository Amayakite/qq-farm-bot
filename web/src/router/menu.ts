export interface MenuItem {
  path: string
  name: string
  label: string
  icon: string
  component: () => Promise<any>
  meta?: {
    fullBleed?: boolean
    gameSpace?: 'ranch' | 'restaurant'
    restaurantSection?: 'overview' | 'activity' | 'opening' | 'battlePass' | 'tasks' | 'personal' | 'decor' | 'recipes' | 'warehouse' | 'work' | 'friends' | 'mall' | 'settings'
    ranchSection?: 'personal' | 'illustrated' | 'mall' | 'friends' | 'activity'
    ownerOnly?: boolean
    tenantOnly?: boolean
    tenantHidden?: boolean
    hideSpaceSwitch?: boolean
    group?: 'admin' | 'game'
  }
}

export const menuRoutes: MenuItem[] = [
  {
    path: 'home',
    name: 'home',
    label: '首页',
    icon: 'i-carbon-home',
    component: () => import('@/views/UserHome.vue'),
    meta: { tenantOnly: true },
  },
  {
    path: 'admin',
    name: 'admin-home',
    label: '管理控制台',
    icon: 'i-carbon-dashboard',
    component: () => import('@/views/AdminOverview.vue'),
    meta: { ownerOnly: true, hideSpaceSwitch: true, group: 'admin' },
  },
  {
    path: 'admin/tenants',
    name: 'admin-tenants',
    label: '用户与激活码',
    icon: 'i-carbon-user-admin',
    component: () => import('@/views/AdminTenants.vue'),
    meta: { ownerOnly: true, hideSpaceSwitch: true, group: 'admin' },
  },
  {
    path: 'admin/appearance',
    name: 'admin-appearance',
    label: '外观设置',
    icon: 'i-carbon-color-palette',
    component: () => import('@/views/AppearanceSettings.vue'),
    meta: { ownerOnly: true, hideSpaceSwitch: true, group: 'admin' },
  },
  {
    path: 'personal',
    name: 'personal',
    label: '农场',
    icon: 'i-carbon-sprout',
    component: () => import('@/views/Personal.vue'),
    meta: { group: 'game' },
  },
  {
    path: '',
    name: 'dashboard',
    label: '农场概览',
    icon: 'i-carbon-dashboard',
    component: () => import('@/views/Dashboard.vue'),
    meta: { group: 'game', tenantHidden: true },
  },
  {
    path: 'illustrated',
    name: 'illustrated',
    label: '图鉴',
    icon: 'i-carbon-book',
    component: () => import('@/views/Illustrated.vue'),
    meta: { group: 'game' },
  },
  {
    path: 'activity',
    name: 'activity-center',
    label: '活动',
    icon: 'i-carbon-events',
    component: () => import('@/views/ActivityCenter.vue'),
    meta: { group: 'game' },
  },
  {
    path: 'pet-travel',
    name: 'pet-travel',
    label: '宠物旅行',
    icon: 'i-carbon-earth',
    component: () => import('@/views/TravelPage.vue'),
    meta: { group: 'game' },
  },
  {
    path: 'friends',
    name: 'friends',
    label: '好友',
    icon: 'i-carbon-user-multiple',
    component: () => import('@/views/Friends.vue'),
    meta: { group: 'game' },
  },
  {
    path: 'analytics',
    name: 'analytics',
    label: '分析',
    icon: 'i-carbon-chart-line',
    component: () => import('@/views/Analytics.vue'),
    meta: { group: 'game', tenantHidden: true },
  },
  {
    path: 'solar-calendar',
    name: 'solar-calendar',
    label: '节令日历',
    icon: 'i-carbon-calendar',
    component: () => import('@/views/SolarCalendar.vue'),
    meta: { group: 'game', tenantHidden: true },
  },
  {
    path: 'game-mall',
    name: 'game-mall',
    label: '游戏商城',
    icon: 'i-carbon-shopping-cart',
    component: () => import('@/views/GameMall.vue'),
    meta: { group: 'game' },
  },
  {
    path: 'settings',
    name: 'Settings',
    label: '设置',
    icon: 'i-carbon-settings',
    component: () => import('@/views/Settings.vue'),
  },
]

export const ranchMenuRoutes: MenuItem[] = [
  { path: 'ranch', name: 'ranch-dashboard', label: '牧场概览', icon: 'i-carbon-dashboard', component: () => import('@/views/RanchOverview.vue'), meta: { gameSpace: 'ranch', group: 'game' } },
  { path: 'ranch/personal', name: 'ranch-personal', label: '个人', icon: 'i-carbon-sprout', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'personal', group: 'game' } },
  { path: 'ranch/illustrated', name: 'ranch-illustrated', label: '图鉴', icon: 'i-carbon-book', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'illustrated', group: 'game' } },
  { path: 'ranch/activity', name: 'ranch-activity-center', label: '活动', icon: 'i-carbon-gift', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'activity', group: 'game' } },
  { path: 'ranch/friends', name: 'ranch-friends', label: '好友', icon: 'i-carbon-user-multiple', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'friends', group: 'game' } },
  { path: 'ranch/strategy', name: 'ranch-strategy', label: '策略', icon: 'i-carbon-settings-adjust', component: () => import('@/views/RanchStrategy.vue'), meta: { gameSpace: 'ranch', group: 'game' } },
  { path: 'ranch/game-mall', name: 'ranch-game-mall', label: '游戏商城', icon: 'i-carbon-shopping-cart', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'mall', group: 'game' } },
  { path: 'ranch/settings', name: 'ranch-Settings', label: '设置', icon: 'i-carbon-settings', component: () => import('@/views/Settings.vue'), meta: { gameSpace: 'ranch' } },
]

export const restaurantMenuRoutes: MenuItem[] = [
  { path: 'restaurant', name: 'restaurant-overview', label: '概览', icon: 'i-carbon-dashboard', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'overview' } },
  { path: 'restaurant/personal', name: 'restaurant-personal', label: '个人', icon: 'i-carbon-sprout', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'personal' } },
  { path: 'restaurant/decor', name: 'restaurant-decor', label: '装修', icon: 'i-carbon-paint-brush', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'decor' } },
  { path: 'restaurant/recipes', name: 'restaurant-recipes', label: '菜谱', icon: 'i-carbon-book', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'recipes' } },
  { path: 'restaurant/warehouse', name: 'restaurant-warehouse', label: '仓库', icon: 'i-carbon-cube', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'warehouse' } },
  { path: 'restaurant/mall', name: 'restaurant-mall', label: '商城', icon: 'i-carbon-shopping-cart', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'mall' } },
  { path: 'restaurant/work', name: 'restaurant-work', label: '工作', icon: 'i-carbon-user-multiple', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'work' } },
  { path: 'restaurant/friends', name: 'restaurant-friends', label: '好友', icon: 'i-carbon-user-avatar', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'friends' } },
  { path: 'restaurant/opening', name: 'restaurant-opening', label: '开业大吉', icon: 'i-carbon-gift', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'opening' } },
  { path: 'restaurant/battlepass', name: 'restaurant-battlepass', label: '爆单计划', icon: 'i-carbon-growth', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'battlePass' } },
  { path: 'restaurant/tasks', name: 'restaurant-tasks', label: '任务', icon: 'i-carbon-task', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'tasks' } },
  { path: 'restaurant/activity', name: 'restaurant-activity', label: '活动', icon: 'i-carbon-gift', component: () => import('@/views/Restaurant.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'activity' } },
  { path: 'restaurant/settings', name: 'restaurant-settings', label: '策略设置', icon: 'i-carbon-settings', component: () => import('@/components/settings/RestaurantStrategyPanel.vue'), meta: { group: 'game', gameSpace: 'restaurant', restaurantSection: 'settings' } },
]

export const allMenuRoutes = [...menuRoutes, ...ranchMenuRoutes, ...restaurantMenuRoutes]
export function getSpaceMenu(inRanch: boolean) {
  return inRanch ? ranchMenuRoutes : menuRoutes
}
