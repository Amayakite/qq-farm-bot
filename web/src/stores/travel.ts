import type { ActivityRecord } from './activity-center'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useAccountStore } from './account'
import { useUserStore } from './user'
import api from '@/api'
import { useToastStore } from './toast'

/** 川蜀纪行（宠物旅行）前端状态：独立 store，不复用活动中心快照，避免污染既有活动。 */

export interface TravelItemDto {
  id: string
  count: string
  name: string
  image: string
  rarity: number
}

/**
 * 游历日记（TravelService.GetDiaries）：每次旅行结束生成一条。
 * 内容里的 <b> / <color=#rrggbb> 已在服务端拆成 segments，前端不碰 v-html。
 */
export interface TravelDiaryDto {
  /** 1 = 已查看（界面盖「已查看」印章） */
  state: number
  createdAt: number
  segments: Array<{ text: string, color: string, bold: boolean }>
  /** 去标签纯文本：列表标题用（「我和【好友示例】的比熊犬…」） */
  text: string
  city: string
  cityId: string
  dogName: string
  dogId: string
  /** 本次旅行的全部奖励 */
  rewards: TravelItemDto[]
  /** 「2026年12月11日」 */
  dateText: string
  /** 「晴」 */
  weather: string
  /** 同游好友昵称，单人旅行为空 */
  companionName: string
  /** 有同游好友：界面打「同游」标签 */
  together: boolean
}

export interface TravelCardDto {
  id: string
  name: string
  /** 游戏内文案（Card.desc） */
  desc: string
  rarity: number
  rarityColor: string
  /** 界面显示的星数（Card.star_level） */
  star: number
  /** 解锁消耗的卡牌碎片数（10 / 20 / 60） */
  cost: number
  canExchange: boolean
  city: string
  owned: boolean
  /** 持有张数（卡册 count）：>1 才有多余的可赠送 */
  count: number
  /** 新收录未查看（NEW 角标），标为已读后消失 */
  fresh: boolean
  image: string
}

/** 好友持有某张明信片的数量（CardBookService.GetFriendCardCounts） */
export interface TravelCardHolderDto {
  uid: string
  /** 好友昵称：协议回包没有名字，由后端按同游名单/好友列表补齐；补不到就是空串 */
  name?: string
  /** 该好友持有张数（GetFriendCardCounts field 2）；多数账号只下发可交易位，这里会是 0 */
  count: number
  /** 是否可交易（field 3，1=可交易）。之前误把它当 count，才出现「每人恒 1 张」的假象 */
  tradeable?: boolean
}

/** 明信片收件箱条目：kind=1 好友赠卡（收取）、kind=2 好友求卡（同意/谢绝） */
export interface TravelCardInboxDto {
  message: string
  kind: number
  uid: string
  cardId: string
  createdAt: number
  nickname: string
}

export interface TravelTripDto {
  status: number
  starterKnown: boolean
  starterPending: boolean
  pendingRewards: number
  dogId: string
  dogName: string
  beginTime: number
  endTime: number
  remainingSec: number
  travelMinutes: number
  inviteCode: string
  food: TravelItemDto | null
  toy: TravelItemDto | null
  remaining: TravelItemDto[]
}

export interface TravelLetterDto {
  /** 1 = 待领取 */
  state: number
  letterId: string
  createdAt: number
  beginTime: number
  dogId: string
  dogName: string
  rewards: Array<{ id: string, count: number, name: string }>
}

/** 已领取信件记录：服务端领完就把这封信从 TravelData.field 9 里删掉，只能本次登录期间留档。 */
export interface TravelLetterLogDto {
  /** letterId + createdAt，够防重复 */
  key: string
  letterId: string
  dogName: string
  /** 服务端下发这封信的时间 */
  createdAt: number
  claimedAt: number
  rewards: Array<{ id: string, count: number, name: string }>
}

export interface TravelCollectionDto {
  id: string
  name: string
  desc: string
  effectDesc: string
  rarity: number
  rarityColor: string
  series: string
  image: string
  /** 出自哪个城市（TravelCity.collect_list）：详情里作为「获取途径」 */
  city: string
  /** 获取途径文案，后端已拼好 */
  wayDesc: string
  /** 已收进珍藏室 */
  owned: boolean
  count: number
  /** 以下来自 CollectionService.GetCollections（未读到时为缺省值） */
  starLevel?: number
  maxStarLevel?: number
  activated?: boolean
  displayed?: boolean
  canUpgrade?: boolean
  unlocked?: boolean
  nextStarCosts?: Array<{ itemId: number, count: number, name: string, image?: string }>
  score?: number
}

export interface TravelShopDto {
  /** Goods.id，TravelService.BuyGoods 请求的 goods_id */
  goodsId: string
  price: number
  currencyId: string
  currency: string
  cond: string
  /** 每份商品实际给的食物数量 */
  itemCount: number
  /** 单次购买上限（Goods.one_buy_count，实测 99） */
  oneBuyCount: number
}

export interface TravelFoodDto extends TravelItemDto {
  level: number
  /** 稀有度配色（后端从 ItemInfo.rarity_color 带下来，卡片描边用） */
  rarityColor: string
  placeMax: number
  /** 单份时长（分钟），出发时长 = travelMinutes × 份数 */
  travelMinutes: number
  tag: string
  effects: string
  /** 配置里的食物说明（如「有概率去到成都或者都江堰」） */
  desc: string
  unlocked: boolean
  owned: number
  /** 解锁所需旅行等级（服务端档位 + 条件文案） */
  unlockLevel: number
  unlockTitle: string
  unlockValue: string
  /** 单份售价；0 表示不需购买 */
  price: number
  currency: string
  shop: TravelShopDto | null
}

export interface TravelSkillDto {
  id: string
  name: string
  desc: string
}

export interface TravelDogDto {
  id: string
  name: string
  speed: number
  skills: string[]
  /** 技能明细：长见识 / 导航仪 / 不白来 / 伴手礼 */
  skillList: TravelSkillDto[]
  /** 旅行加快百分比（speed / 100） */
  speedBonus: number
  skillDesc: string
  image: string
  /** 已拥有（未拥有的不能选） */
  unlocked: boolean
  /** trip.field 2 的原始状态：0 空闲 / 2 旅行中 / 3 休息中 / 4 疲劳中 */
  state: number
  /** 正在旅行 */
  busy: boolean
  /** 休息中（旅行回来要歇，期间不能出游，界面显示倒计时） */
  resting: boolean
  /** 休息结束时间戳（trip.owned_dogs.field 2），0 表示不在休息 */
  restEndTime: number
  /** 距离休息结束还剩多少秒（服务端按当前时间算好） */
  restRemainingSec: number
  /** 兼容旧字段，恒为 false */
  pendingClaim: boolean
  /** 疲劳中（按好友侧枚举同义处理） */
  fatigued: boolean
  /** 正在农场守护：要先收回才能出游 */
  guarding: boolean
  shop: TravelShopDto | null
}

export interface TravelToyDto extends TravelItemDto {
  type: string
  desc: string
}

export interface TravelCityDto {
  id: string
  name: string
  desc: string
  hidden: boolean
  discovered: boolean
  visits: number
  cards: TravelCardDto[]
  /** 地图图标名（img_petTrevelIcon_city0…），已解锁用彩色图 */
  image?: string
  position: { x: number, y: number }
}

export interface TravelInviteDto {
  uid: string
  nickname: string
  avatar: string
  level: number
  /** 1=可邀请 3=好友旅行中 4=疲劳中 6=已结伴 */
  state: number
  /** 我已发出邀请、对方还没处理（与 state 无关：抓包实测待响应时 state 仍是 1） */
  pending: boolean
  beginTime: number
  endTime: number
  /** 好友已旅行秒数（界面「旅行中 2时44分」= 该值，不是剩余时间） */
  elapsedSec: number
  remainingSec: number
  /** 收到邀请时：整段行程秒数 / 分钟数（界面「总时长 3.3时」） */
  durationSec: number
  durationMin: number
  trip?: number
  inviteCode: string
  invitedAt: number
  gifts: TravelItemDto[]
}

export interface TravelCollectionRewardDto {
  target: number
  item: TravelItemDto
  /** claimed=已领取 / claimable=达标可领 / locked=未达标 */
  state: 'claimed' | 'claimable' | 'locked'
}

export interface TravelActivityDto {
  activityId: string
  groupId: string
  title: string
  serverTime: number
  beginTime: number
  endTime: number
  active: boolean
  /** 宠物寄回来的信（TravelData.field 9） */
  letters: TravelLetterDto[]
  /** 文创藏品（旅行纪念第二 tab） */
  collections: TravelCollectionDto[]
  /** 卡牌碎片·川蜀（明信片册顶部持有数） */
  cardChip: {
    id: string
    name: string
    desc: string
    image: string
    count: number
    /** 解锁一张明信片需要的碎片区间（10~60） */
    minCost: number
    maxCost: number
  }
  /** 每日赠送 / 索要剩余次数（GetDailyQuota）；卡册服务不可用时为 null */
  cardQuota: { giveLeft: number, askLeft: number } | null
  /** 钱包余额：1001 金币 / 1004 钻石 / 1005 金豆豆 */
  wallet: { gold: number, diamond: number, goldBean: number }
  trip: TravelTripDto
  /** 归家后「游历结算」待领：结算单有城市记录且无已领标记（TravelData.field 6） */
  settlePending: boolean
  /** 宠物游历等级 / 当前等级内经验 / 升到下一级所需经验 */
  level: number
  exp: number
  nextLevelExp: number
  /** 当前等级解锁的宠物特长 */
  levelSkills: TravelSkillDto[]
  /** 当前守护中的宠物犬 id；非空时对应狗要先收回才能出游 */
  guardDogId: string
  dogs: TravelDogDto[]
  foods: TravelFoodDto[]
  toys: TravelToyDto[]
  cities: TravelCityDto[]
  collection: {
    total: number
    owned: number
    cards: TravelCardDto[]
    rewards: TravelCollectionRewardDto[]
  }
  /** 游历日记（每次旅行结束一条，按时间倒序） */
  diaries: TravelDiaryDto[]
  cardInbox: TravelCardInboxDto[]
  cardFresh: string[]
  cardInboxUnavailable: boolean
  cardBookUnavailable: boolean
  /** 宠物寄信的信纸模板（与日记无关，只是文案表） */
  letterTemplates: Array<{ id: string, content: string, rewards: string }>
  invites: {
    sent: TravelInviteDto[]
    received: TravelInviteDto[]
    inviteCode: string
    /** 本次已结伴的同游人数（TravelData.field 11.4），>0 时不能再邀请 */
    companionCount: number
    /** 正在同游的好友（ListSentInvites state=6 的行；接受方可能为空，只剩人数） */
    companions: Array<{ uid: string, nickname: string, avatar: string }>
    alreadyCompanion: boolean
    /** 出发后 60 分钟内可邀请 */
    inviteWindowSec: number
    inviteDeadline: number
    inviteOpen: boolean
    /** 这次有邀请列表没读到（网关限流）：界面沿用上一次的名单，别把空当权威 */
    degraded?: boolean
    sentFailed?: boolean
    receivedFailed?: boolean
  }
}

export interface TravelPassTierDto {
  id: number
  state: number
  rewards: TravelItemDto[]
  conditions: Array<{ type: string, current: number, target: number, reached: boolean }>
}

export interface TravelPassDto {
  serverTime?: number
  beginTime?: number
  activityId: string
  title: string
  endTime: number
  unlocked: boolean
  costs: TravelItemDto[]
  progress: number
  tiers: TravelPassTierDto[]
  claimable: number[]
}

function payload<T>(response: any): T {
  if (!response?.data?.ok)
    throw new Error(response?.data?.error || '请求失败')
  return response.data.data as T
}

function failMessage(error: unknown): string {
  const value = (error as ActivityRecord)?.response as ActivityRecord | undefined
  const data = (value?.data ?? {}) as ActivityRecord
  const message = String(data.error || (error as Error)?.message || '请求失败').trim()
  // 服务端原始业务原因最清楚：兜底文案没信息量时直接用它，否则拼在后面
  const detail = String(data.errorDetail || '').trim()
  if (!detail || detail === message)
    return message
  if (/^(活动操作失败|请求失败)/.test(message))
    return detail
  return `${message}：${detail}`
}

export const useTravelStore = defineStore('travel', () => {
  const activity = ref<TravelActivityDto | null>(null)
  const pass = ref<TravelPassDto | null>(null)
  const loading = ref(false)
  const passLoading = ref(false)
  const error = ref('')
  /** 操作成功/失败都走全局 toast，自动消失，不在页面里常驻 */
  const toast = useToastStore()
  const pending = ref<Record<string, boolean>>({})
  const loadedAccountId = ref('')
  /** 已领信件记录：服务端领完就从 TravelData.field 9 删掉，只能自己在本次登录期间留档 */
  const letterLog = ref<TravelLetterLogDto[]>([])
  /** 好友持卡：按 cardId 缓存在前端，索要面板打开时查一次 */
  const cardHolders = ref<Record<string, TravelCardHolderDto[]>>({})
  const memoryLoaded = ref(false)
  const memoryLoading = ref(false)
  const memoryError = ref('')
  let sequence = 0
  let memoryRequest = 0
  let inviteRequest = 0

  const LETTER_LOG_LIMIT = 30
  const accounts = useAccountStore()
  const user = useUserStore()
  let scope = 0
  let passRequest = 0
  const activeId = computed(() => String(accounts.currentAccountId || ''))
  const letterHistory = new Map<string, TravelLetterLogDto[]>()
  // Clear synchronously before the next account is rendered, including sign-out.
  watch([activeId, () => user.token], ([id, token], [, previousToken]) => {
    scope++
    sequence++
    memoryRequest++
    inviteRequest++
    memoryLoaded.value = false
    memoryLoading.value = false
    memoryError.value = ''
    passRequest++
    if (token !== previousToken)
      letterHistory.clear()
    activity.value = null
    pass.value = null
    pending.value = {}
    loadedAccountId.value = ''
    loading.value = false
    passLoading.value = false
    error.value = ''
    letterLog.value = letterHistory.get(id) || []
    cardHolders.value = {}
  }, { flush: 'sync' })

  /** 旅行中以狗的实际状态为准；status 是行程序号（1/2），不能当状态枚举用 */
  const tripRunning = computed(() => !!activity.value?.dogs.some(dog => dog.busy))
  /** 归家后弹出的「游历结算」待领：对应 ClaimSettle */
  const settlePending = computed(() => activity.value?.settlePending === true)
  const claimableCount = computed(() => pass.value?.claimable.length || 0)

  function mark(key: string, value: boolean) {
    pending.value = { ...pending.value, [key]: value }
  }

  async function load(accountId: string, force = false) {
    const id = String(accountId || '').trim()
    if (!id || id !== activeId.value)
      return false
    if (!force && loadedAccountId.value === id && activity.value)
      return true
    return loadSection(id, 'trip')
  }

  async function loadPass(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id || id !== activeId.value)
      return false
    const version = ++passRequest
    error.value = ''
    passLoading.value = true
    try {
      const response = await api.get('/api/activity-center/travel/pass', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (version !== passRequest)
        return false
      pass.value = payload<TravelPassDto>(response)
      return true
    }
    catch (err) {
      if (version === passRequest)
        error.value = failMessage(err)
      return false
    }
    finally {
      if (version === passRequest)
        passLoading.value = false
    }
  }

  async function mutate<T>(id: string, key: string, request: (isCurrent: () => boolean) => Promise<T>, reload: () => Promise<unknown>, onError?: (error: any) => void) {
    const version = scope
    const isCurrent = () => version === scope && !!id && id === activeId.value
    if (!isCurrent() || pending.value[key])
      return null
    mark(key, true)
    try {
      const result = await request(isCurrent)
      if (!isCurrent())
        return null
      await reload()
      return isCurrent() ? result : null
    }
    catch (mutationError) {
      if (!isCurrent())
        return null
      // 失败原因直接走 toast，描述清楚即可，不在页面里留常驻红条
      toast.error(failMessage(mutationError))
      onError?.(mutationError)
      return null
    }
    finally {
      if (isCurrent())
        mark(key, false)
    }
  }

  function place(
    accountId: string,
    input: {
      foodId?: string
      /** 食物份数：每份按 travelMinutes 叠加（2 份宠物香肠 = 8 小时） */
      foodCount?: number
      toyId?: string
      dogId?: string
      companionUid?: string
      companionTrip?: number
      inviteCode?: string
    },
  ) {
    const id = String(accountId || '')
    return mutate(id, 'place', async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/place', input, {
        timeout: 25000,
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<any>(response)
      const extra = input.foodCount && input.foodCount > 1 ? `（${input.foodCount} 份食物）` : ''
      // autoSettled：上一次被「当前不能调整行囊」挡住时，后端已自动补领上一趟游历结算并重发
      if (result?.autoSettled)
        toast.success(`已自动领取上一趟游历结算，宠物已出发${extra}`)
      else
        toast.success(input.companionUid ? `已与好友结伴出发${extra}` : `已出发，宠物开始旅行${extra}`)
      return result
    }, () => loadSection(id, 'trip'))
  }

  type Invites = TravelActivityDto['invites']
  function mergeInvites(previous: Invites, next: Partial<Invites>) {
    // 只有读取失败才沿用缓存。成功返回空名单表示这一侧的邀请已经处理。
    const failed = (key: 'sent' | 'received') =>
      next[key === 'sent' ? 'sentFailed' : 'receivedFailed'] ?? (next.degraded && !next[key]?.length)
    return {
      ...previous,
      ...next,
      sent: failed('sent') ? previous.sent : next.sent ?? [],
      received: failed('received') ? previous.received : next.received ?? [],
    }
  }

  async function loadInvites(accountId: string) {
    const id = String(accountId || '').trim()
    if (!id || id !== loadedAccountId.value || !activity.value)
      return false
    const version = ++inviteRequest
    try {
      const response = await api.get('/api/activity-center/travel/invites', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const next = payload<Partial<Invites>>(response)
      if (!next || version !== inviteRequest || id !== loadedAccountId.value || !activity.value)
        return false
      activity.value.invites = mergeInvites(activity.value.invites, next)
      return true
    }
    catch {
      if (version === inviteRequest && activity.value)
        activity.value.invites.degraded = true
      return false
    }
  }

  // 行程和纪念册独立刷新。后端返回的另一分区仅为占位值，不能覆盖已加载的数据。
  const SECTION_FIELDS = {
    trip: [
      'trip', 'settlePending', 'level', 'exp', 'nextLevelExp', 'levelSkills',
      'guardDogId', 'dogs', 'foods', 'toys', 'letters', 'wallet', 'invites',
      'activityId', 'groupId', 'title', 'serverTime', 'beginTime', 'endTime', 'active',
    ],
    memory: [
      'cities', 'diaries', 'collection', 'collections', 'cardChip', 'cardQuota', 'letterTemplates',
      'cardInbox', 'cardFresh', 'cardInboxUnavailable', 'cardBookUnavailable',
    ],
  } as const

  async function loadSection(accountId: string, section: keyof typeof SECTION_FIELDS) {
    const id = String(accountId || '').trim()
    const trip = section === 'trip'
    if (!id || id !== activeId.value || (!trip && loadedAccountId.value !== id))
      return false
    const version = trip ? ++sequence : ++memoryRequest
    const invitesVersion = trip ? ++inviteRequest : 0
    const fresh = () => version === (trip ? sequence : memoryRequest) && id === activeId.value
    const busy = trip ? loading : memoryLoading
    const failure = trip ? error : memoryError
    busy.value = true
    failure.value = ''
    try {
      const response = await api.get('/api/activity-center/travel/' + section, {
        timeout: 25000,
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!fresh())
        return false
      const next = payload<TravelActivityDto>(response)
      const previous = activity.value
      const merged = { ...(previous || next) }
      for (const key of SECTION_FIELDS[section]) {
        if (key in next)
          Object.assign(merged, { [key]: next[key] })
      }
      if (previous && trip) {
        merged.invites = invitesVersion === inviteRequest
          ? mergeInvites(previous.invites, next.invites)
          : { ...next.invites, sent: previous.invites.sent, received: previous.invites.received, degraded: previous.invites.degraded }
      }
      if (!trip) {
        if (previous && memoryLoaded.value) {
          if (next.cardInboxUnavailable)
            merged.cardInbox = previous.cardInbox
          if (next.cardBookUnavailable) {
            merged.collection = previous.collection
            merged.cardFresh = previous.cardFresh
          }
        }
        memoryLoaded.value = true
        cardHolders.value = {}
      }
      activity.value = merged
      loadedAccountId.value = id
      return true
    }
    catch (cause) {
      if (fresh())
        failure.value = failMessage(cause)
      return false
    }
    finally {
      if (fresh())
        busy.value = false
    }
  }

  function loadMemory(accountId: string) {
    return loadSection(accountId, 'memory')
  }

  function sendInvite(accountId: string, uid: string) {
    const id = String(accountId || '')
    return mutate(id, 'invite', async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/invite/send', { uid }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<{ inviteCode: string, expireMinutes: number, note?: string }>(response)
      if (result.note)
        toast.success(result.note)
      else
        toast.success(result.inviteCode ? `邀请已发出，邀请码 ${result.inviteCode.slice(0, 8)}…` : '邀请已发出')
      return result
    }, () => loadInvites(id))
  }

  function claimPass(accountId: string) {
    const id = String(accountId || '')
    return mutate(id, 'claimPass', async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/pass/claim', {}, {
        timeout: 25000,
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<{ claimed: number[], rewards: TravelItemDto[] }>(response)
      toast.success(result.claimed?.length ? `已领取 ${result.claimed.length} 档奖励` : '纪行奖励已领取')
      return result
    }, () => loadPass(id))
  }

  /** 收回守护中的宠物犬（DogService.WithdrawDog，空请求），收回后才能去旅行。 */
  function withdrawGuardDog(accountId: string) {
    const id = String(accountId || '')
    return mutate(id, 'withdrawDog', async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/dog/withdraw', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<{ ok: boolean, dogId: string }>(response)
      toast.success(result.dogId ? '宠物已收回，可以出门旅行了' : '已收回守护宠物')
      return result
    }, () => loadSection(id, 'trip'))
  }

  /**
   * 启用看护（DogService.DeployDog）。守护与旅行只对同一只狗互斥：
   * 另一只狗在旅途中也能给这只狗启用看护，所以这里不做旅行前置判断。
   */
  function deployGuardDog(accountId: string, dogId: string) {
    const id = String(accountId || '')
    return mutate(id, 'deployDog', async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/dog/deploy', { dogId }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<{ ok: boolean, dogId: string, name?: string }>(response)
      toast.success(`${result.name || '宠物'} 已开始看护，可随时收回`)
      return result
    }, () => loadSection(id, 'trip'))
  }

  /**
   * 领取游历结算（TravelService.ClaimSettle，空请求）。
   * 归家后 status=1 时游戏弹「游历结算」，点领取才把基础 / 随机 / 事件 / 剩余道具奖励入账，
   * 并给游历经验；回包是全量 TravelData，所以成功后整页刷新即可。
   */
  function claimSettle(accountId: string) {
    const id = String(accountId || '')
    return mutate(id, 'claimSettle', async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/settle/claim', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<{ ok: boolean, trip: any, alreadyClaimed?: boolean }>(response)
      // 服务端说这份结算已经领过时，别再提示「已领取奖励」，直接把状态刷掉即可
      if (result?.alreadyClaimed)
        toast.info('游历结算此前已领取，已刷新状态')
      else
        toast.success('已领取游历结算奖励')
      return result
    }, () => loadSection(id, 'trip'), (error) => {
      // 服务端说「没有可领取的结算」时，重读状态把可能已过期的结算卡片收起来
      if (/1049013|没有可领取的结算/.test(failMessage(error)))
        void loadSection(id, 'trip')
    })
  }

  /** 领到的奖励写进本次登录记录：奖励 id/count 来自服务端回包，名字用待领信件里的对应项 */
  function rememberLetterClaim(accountId: string, letter: TravelLetterDto, rewards: TravelLetterLogDto['rewards']) {
    const key = `${letter.letterId}-${letter.createdAt}`
    const rows = (letterHistory.get(accountId) || []).filter(row => row.key !== key)
    rows.unshift({
      key,
      letterId: letter.letterId,
      dogName: letter.dogName,
      createdAt: letter.createdAt,
      claimedAt: Math.floor(Date.now() / 1000),
      rewards,
    })
    letterLog.value = rows.slice(0, LETTER_LOG_LIMIT)
    letterHistory.set(accountId, letterLog.value)
  }

  /** 领取宠物寄回的信件奖励（TravelService.ClaimLetter）。 */
  function claimLetter(accountId: string) {
    const id = String(accountId || '')
    return mutate(id, 'claimLetter', async (isCurrent) => {
      // 领之前先记下这封信：服务端领完就删，之后再读不到信纸与狗名
      const letter = activity.value?.letters.find(row => row.state === 1) || null
      const response = await api.post('/api/activity-center/travel/letter/claim', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<{ ok: boolean, rewards: Array<{ id: string, count: number }> }>(response)
      // 回包只给 id+count，名字从待领信件的 rewards 里按 id 反查，不假定是金豆
      const rewards = (result.rewards || []).map(item => ({
        ...item,
        name: letter?.rewards.find(row => row.id === item.id)?.name || '',
      }))
      const gained = rewards.map(item => `${item.name || '道具'} ×${item.count}`).join('、')
      toast.success(rewards.length ? `已领取信件奖励：${gained}` : '已领取信件')
      if (letter)
        rememberLetterClaim(id, letter, rewards)
      return result
    }, () => loadSection(id, 'trip'))
  }

  /** 用卡牌碎片解锁明信片（CardBookService.UnlockCardByFragment）。碎片不足时服务端原文会抛出来。 */
  function unlockCard(accountId: string, cardId: string) {
    const id = String(accountId || '')
    return mutate(id, 'unlockCard', async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/card/unlock', { cardId }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<{ ok: boolean, cardId: string, name: string, cost: number }>(response)
      toast.success(result.cost
        ? `已用 ${result.cost} 个碎片解锁「${result.name}」`
        : `已解锁「${result.name}」`)
      return result
    }, () => loadSection(id, 'memory'))
  }

  /** 好友持卡数量（只读查询，不消耗索要次数） */
  function loadCardHolders(accountId: string, cardId: string) {
    const id = String(accountId || '')
    const key = String(cardId || '')
    if (!key)
      return Promise.resolve([])
    return mutate(id, 'cardHolders:' + key, async (isCurrent) => {
      const response = await api.get('/api/activity-center/travel/card/holders', {
        params: { cardId: key },
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const rows = payload<TravelCardHolderDto[]>(response) || []
      cardHolders.value = { ...cardHolders.value, [key]: rows }
      return rows
    }, async () => {})
  }

  interface CardResult {
    name?: string
    fragments?: boolean
    unconfirmed?: boolean
    alreadyClaimed?: boolean
    items?: Array<{ name: string, count: number }>
  }

  function writeCard(id: string, key: string, path: string, input: object, success?: (result: CardResult) => string) {
    return mutate(id, key, async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/card/' + path, input, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<CardResult>(response)
      if (result.unconfirmed)
        toast.info('请求已提交，请刷新卡册核对结果')
      else if (result.alreadyClaimed)
        toast.info('这一档此前已领取')
      else if (success)
        toast.success(success(result))
      return result
    }, () => loadMemory(id))
  }

  function giftCard(id: string, uid: string, cardId: string) {
    return writeCard(id, 'giftCard', 'gift', { uid, cardId }, r => '已送出「' + r.name + '」')
  }
  function requestCard(id: string, uid: string, cardId: string) {
    return writeCard(id, 'requestCard', 'request', { uid, cardId }, r => '已向好友索要「' + r.name + '」')
  }
  function claimCardGift(id: string, message: string) {
    return writeCard(id, 'claimCardGift', 'claim', { message }, r =>
      r.fragments ? '已收取重复明信片，已折成碎片' : '已收取「' + (r.name || '明信片') + '」')
  }
  function agreeCardRequest(id: string, message: string) {
    return writeCard(id, 'agreeCard', 'agree', { message }, () => '已同意求卡，明信片已送出')
  }
  function declineCardRequest(id: string, message: string) {
    return writeCard(id, 'declineCard', 'decline', { message }, () => '已谢绝求卡')
  }
  function markCardsRead(id: string, ids: string[]) {
    if (!ids?.length)
      return Promise.resolve(null)
    return writeCard(id, 'markCards', 'mark-read', { ids })
  }
  function claimBookProgress(id: string, target: number) {
    return writeCard(id, 'claimBookProgress', 'progress/claim', { target }, (result) => {
      const items = result.items?.map(row => row.name + ' ×' + row.count).join('、')
      return items ? '已领取 ' + items : '图鉴进度奖励已领取'
    })
  }

  /**
   * 行囊食物购买（TravelService.BuyGoods）。
   * 成功后只刷行程分区（行囊库存、钱包余额、旅行进度）。
   */
  function buyFood(accountId: string, input: { goodsId: string, count: number }) {
    const id = String(accountId || '')
    return mutate(id, 'buyFood', async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/food/buy', {
        goodsId: input.goodsId,
        count: input.count,
      }, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<{
        ok: boolean
        goodsId: string
        count: number
        gained: Array<{ id: string, count: number, name: string }>
      }>(response)
      const gained = (result.gained || [])
        .map(item => `${item.name || '道具'} ×${item.count}`)
        .join('、')
      toast.success(gained ? `已购买并放入行囊：${gained}` : '已购买并放入行囊')
      return result
    }, () => loadSection(id, 'trip'))
  }

  function claimInitial(accountId: string) {
    const id = String(accountId || '')
    return mutate(id, 'initial', async (isCurrent) => {
      const response = await api.post('/api/activity-center/travel/initial/claim', {}, {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      if (!isCurrent())
        return null
      const result = payload<{ alreadyClaimed?: boolean }>(response)
      if (result.alreadyClaimed)
        toast.info('此前已领取初始道具')
      else
        toast.success('已领取初始道具')
      return result
    }, () => loadSection(id, 'trip'))
  }

  return {
    activity,
    pass,
    loading,
    passLoading,
    error,
    pending,
    loadedAccountId,
    /** 已领信件记录（本次登录期间留档，按账号隔离） */
    letterLog,
    /** 好友持卡缓存（cardId → 好友列表） */
    cardHolders,
    tripRunning,
    settlePending,
    claimableCount,
    load,
    loadMemory,
    memoryLoaded,
    memoryLoading,
    memoryError,
    loadInvites,
    loadPass,
    place,
    sendInvite,
    claimPass,
    claimInitial,
    claimLetter,
    claimSettle,
    buyFood,
    unlockCard,
    loadCardHolders,
    giftCard,
    requestCard,
    claimCardGift,
    agreeCardRequest,
    declineCardRequest,
    markCardsRead,
    claimBookProgress,
    withdrawGuardDog,
    deployGuardDog,
  }
})
