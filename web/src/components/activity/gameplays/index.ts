import type { Component } from 'vue'

// 此处只依赖目录的原始字段。页面键由下文的清单生成，不能反向依赖已归一化的 store 类型。
interface PageEntry {
  activityIds: string[]
  instanceId?: string | null
  detailTarget: string | null
  gameplayTargets: string[]
}

interface ActivityPage {
  load: () => Promise<{ default: Component }>
  props?: (entry: PageEntry) => Record<string, unknown>
  image?: string
  icon?: string
  // 复用老活动的集中式快照。新页面默认自行按账号读写。
  detail?: { path: string, field?: 'qixi' | 'qingMei' | 'charity' | 'weather' }
  // 仅供缺少玩法标记的旧目录兼容。新活动、复刻的 ID 和周期均在服务端登记。
  legacyIds?: readonly string[]
}

const stellarTabs = ['travel', 'constellation', 'shop', 'solar'] as const
export type StellarTabKey = typeof stellarTabs[number]

function registerPages<K extends string>(entries: Record<K, ActivityPage>): Record<K, ActivityPage> {
  return entries
}

// 每个入口各自加载，打开目录时不下载全部活动的组件和样式。
const pages = registerPages({
  'invite-gifts': {
    load: () => import('@/views/activity-center/InviteGiftsPage.vue'),
    image: '/game-config/seed_images_named/seed_images/1050.png',
  },
  'friend-recall': {
    load: () => import('@/views/activity-center/FriendRecallPage.vue'),
    props: entry => ({ activityId: entry.instanceId || entry.activityIds.find(id => id === '2026111801') }),
    image: '/activity-assets/friend-recall/icon.png',
  },
  winterwish: {
    load: () => import('@/views/activity-center/WinterWishPage.vue'),
    image: '/activity-assets/winter-wish/icon_skinLottery.png',
  },
  chuanshu: {
    load: () => import('@/views/activity-center/ChuanShuActivityPage.vue'),
    image: '/activity-assets/chuanshu/petTravelDogIcon/icon_petTravel_dog_0.png',
    legacyIds: ['2026122500', '2026122501'],
  },
  muge: {
    load: () => import('@/views/activity-center/MugePage.vue'),
    image: '/activity-assets/muge/icon.png',
  },
  pet: {
    load: () => import('@/views/activity-center/PetDiaryPage.vue'),
    icon: 'i-carbon-dog-walker',
    legacyIds: ['2026090100', '2026090101', '2026090102', '2026090103'],
  },
  wish: {
    load: () => import('@/views/activity-center/AutumnActivityPage.vue'),
    props: () => ({ kind: 'wish' }),
    image: '/activity-assets/autumn/wish.png',
  },
  milk: {
    load: () => import('@/views/activity-center/MilkTeaPage.vue'),
    image: '/activity-assets/milk-tea/logo.png',
  },
  happy: {
    load: () => import('@/components/activity/ShareRewardActivity.vue'),
    props: entry => ({ activityId: entry.instanceId || entry.activityIds.find(id => ['2026092501', '2026110104'].includes(id)) || '' }),
    image: '/activity-assets/autumn/happy.png',
  },
  stellar: {
    load: () => import('@/views/activity-center/StellarActivityPage.vue'),
    props: entry => ({ entryTab: [entry.detailTarget, ...entry.gameplayTargets].find(tab => tab && isStellarTab(tab)) || 'travel' }),
    icon: 'i-carbon-star',
    detail: { path: 'stellar' },
    legacyIds: ['2026072700', '2026072701'],
  },
  qixi: {
    load: () => import('@/views/activity-center/QixiActivityPage.vue'),
    icon: 'i-carbon-favorite',
    detail: { path: 'qixi', field: 'qixi' },
    legacyIds: ['2026081800', '2026081801', '2026081802'],
  },
  qingmei: {
    load: () => import('@/views/activity-center/QingMeiActivityPage.vue'),
    image: '/game-config/seed_images_named/seed_images/40017.png',
    detail: { path: 'qingmei', field: 'qingMei' },
  },
  charity: {
    load: () => import('@/views/activity-center/CharityActivityPage.vue'),
    icon: 'i-carbon-favorite-filled',
    detail: { path: 'charity-red-flower', field: 'charity' },
    legacyIds: ['2026090900', '2026090901'],
  },
  weather: {
    load: () => import('@/views/activity-center/WeatherActivityPage.vue'),
    icon: 'i-carbon-rain',
    detail: { path: 'weather', field: 'weather' },
    legacyIds: ['2026070300', '2026070301', '2026070302', '2026070303', '2026070304', '2026070305'],
  },
  yishuhuanfu: {
    load: () => import('@/views/activity-center/YishuHuanfuActivityPage.vue'),
    icon: 'i-carbon-sprout',
    legacyIds: ['2026111707', '2026111708', '2026111709'],
  },
})

export type ActivityGameplayKey = keyof typeof pages
export type ActivityTabKey = Exclude<ActivityGameplayKey, 'stellar'> | StellarTabKey
export const activityPages: Readonly<Record<ActivityGameplayKey, ActivityPage>> = pages
const keys = Object.keys(pages) as ActivityGameplayKey[]

function isStellarTab(value: string): value is StellarTabKey {
  return stellarTabs.some(tab => value === tab)
}

export function isActivityTab(value: string): value is ActivityTabKey {
  return isStellarTab(value) || (value !== 'stellar' && keys.some(key => key === value))
}

export function resolveActivityKey(key: string | undefined, tab: ActivityTabKey | null, ids: string[]): ActivityGameplayKey | null {
  if (keys.some(candidate => candidate === key))
    return key as ActivityGameplayKey
  // 已由新版服务端指定但旧面板不认识的玩法只能显示时间，不按同名活动猜写操作。
  if (key !== undefined)
    return null
  if (tab)
    return isStellarTab(tab) ? 'stellar' : tab
  return keys.find(k => activityPages[k].legacyIds?.some(id => ids.includes(id)))
    || null
}
