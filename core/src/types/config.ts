import type { NotificationTypes } from '../config/notification-types';
import type { RanchAutomationConfig } from '../config/ranch-automation';
export {};
export type PlantingStrategy =
  | 'preferred'
  | 'level'
  | 'max_exp'
  | 'max_fert_exp'
  | 'max_profit'
  | 'max_fert_profit'
  | 'bag_priority';

export type BagSeedFallbackStrategy = Exclude<PlantingStrategy, 'bag_priority'>;

export type FertilizerMode = 'both' | 'normal' | 'organic' | 'smart' | 'none' | 'normal_ripen' | 'organic_ripen';

export type FertilizerLandType = 'blue-crystal' | 'purple-gold' | 'gold' | 'black' | 'red' | 'normal';

export interface AutomationConfig extends RanchAutomationConfig {
  /** QQ 餐厅日常自动化：总开关默认关闭 */
  restaurant_auto_enabled: boolean;
  restaurant_auto_task: boolean;
  restaurant_auto_activity_claim: boolean;
  restaurant_auto_mall_free: boolean;
  restaurant_auto_mall_daily_welfare: boolean;
  restaurant_auto_mall_opening_share: boolean;
  restaurant_auto_clean_trash: boolean;
  restaurant_auto_clean_social_items: boolean;
  restaurant_auto_use_items: boolean;
  restaurant_auto_use_decor: boolean;
  restaurant_auto_gift_decor: boolean;
  restaurant_decor_gift_gids: string[];
  restaurant_auto_study_fast: boolean;
  restaurant_max_actions: number;
  restaurant_max_seconds: number;
  restaurant_restock_target: number;
  restaurant_coin_limit: number;
  restaurant_coin_daily: number;
  restaurant_voucher_daily: number;
  restaurant_diamond_daily: number;
  restaurant_voucher_reserve: number;
  restaurant_diamond_reserve: number;
  restaurant_auto_buy_takeout: boolean;
  restaurant_auto_buy_takeout_count: number;
  restaurant_auto_study: boolean;
  restaurant_auto_recall_study: boolean;
  restaurant_auto_research_recipe: boolean;
  restaurant_auto_select_dish: boolean;
  restaurant_auto_hire: boolean;
  restaurant_auto_restock: boolean;
  restaurant_auto_claim_reward: boolean;
  restaurant_auto_patrol: boolean;
  restaurant_auto_mooch: boolean;
  restaurant_auto_place_items: boolean;
  restaurant_auto_buy_takeout_voucher: boolean;
  restaurant_auto_buy_takeout_voucher_count: number;
  restaurant_auto_buy_takeout_diamond: boolean;
  restaurant_auto_buy_takeout_diamond_count: number;
  restaurant_auto_buy_takeout_limited_voucher: boolean;
  restaurant_auto_buy_takeout_limited_diamond: boolean;
  restaurant_auto_buy_takeout_limited_diamond_count: number;
  restaurant_interval_minutes: number;
  restaurant_coin_reserve: number;
  restaurant_daily_coin_limit: number;
  restaurant_hire_hours: number;
  restaurant_hire_limit: number;
  restaurant_hire_roles: number[];
  restaurant_friend_gids: string[];
  restaurant_friend_blacklist: string[];
  restaurant_quiet_enabled: boolean;
  restaurant_quiet_start: string;
  restaurant_quiet_end: string;
  restaurant_study_limit: number;
  restaurant_restock_threshold: number;
  restaurant_restock_count: number;
  restaurant_dish_strategy: 'level' | 'exp' | 'profit' | 'preferred';
  restaurant_main_dish: number;
  restaurant_side_dish: number;
  restaurant_fallback_strategy: 'none' | 'level' | 'exp' | 'profit';
  restaurant_inventory_first: boolean;
  restaurant_allow_stock_loss: boolean;
  restaurant_decor_budget: number;
  restaurant_auto_reveal_hint: boolean;
  farm: boolean;
  farm_harvest_tiangong: boolean;
  farm_push: boolean;
  farm_illustrated: boolean;
  land_upgrade: boolean;
  friend: boolean;
  friend_auto_accept: boolean;
  friend_help_exp_limit: boolean;
  friend_steal: boolean;
  friend_help: boolean;
  friend_bad: boolean;
  friend_help_protect_dog_ignore_exp_limit: boolean;
  /** 密友关系等级 >= 4 且对方未关闭权限时，巡查好友顺带帮收成熟作物 */
  friend_close_help_harvest: boolean;
  /** 密友关系等级 >= 4 且对方未关闭权限时，巡查好友用自己背包种子帮种空地 */
  friend_close_help_plant: boolean;
  task: boolean;
  fertilizer_gift: boolean;
  open_companion_gift: boolean;
  fertilizer_buy_organic: boolean;
  fertilizer_buy_normal: boolean;
  mystery_shop_auto_buy: boolean;
  mystery_shop_allow_gold: boolean;
  mystery_shop_allow_coupon: boolean;
  mystery_shop_allow_gold_bean: boolean;
  mystery_shop_allow_diamond: boolean;
  mystery_shop_arrival_notify: boolean;
  mystery_shop_purchase_notify: boolean;
  rare_shop_auto_refresh: boolean;
  rare_shop_allow_gold: boolean;
  rare_shop_allow_diamond: boolean;
  rare_shop_purchase_notify: boolean;
  /** 每日执行时刻 "HH:MM"，空串表示随轮询立即执行。 */
  rare_shop_execute_time: string;
  /** 错峰分钟数：实际执行时间 = 时刻 + 按账号派生的 0..N 分钟偏移。 */
  rare_shop_stagger_minutes: number;
  /** 只买图鉴未解锁的种子。 */
  rare_shop_only_missing_illustrated: boolean;
  sell: boolean;
  fertilizer: FertilizerMode;
  fertilizer_multi_season: boolean;
  fertilizer_land_types: FertilizerLandType[];
  fertilizer_smart_seconds: number;
  skip_own_weed_bug: boolean;
  show_manual_fertilizer: boolean;
  solar_calendar_claim_events: boolean;
  solar_calendar_claim_seasons: boolean;
  solar_calendar_answer_quiz: boolean;
  close_friend_auto_enabled: boolean;
  close_friend_auto_interval_minutes: number;
  close_friend_auto_gids: string[];
  close_friend_auto_place_item: boolean;
  close_friend_auto_firework_6001: boolean;
  close_friend_auto_firework_6002: boolean;
  close_friend_auto_firework_daily: number;
  close_friend_auto_firework_reserve: number;
  close_friend_auto_claim_reward: boolean;
  friend_recall_auto_claim: boolean;
  travel_auto_preferred_dog: string;
  bag_smart: boolean;
  plum_auto_plant: boolean;
  rare_shop_reward_ids: string[];
  mystery_shop_reward_ids: string[];
  plum_auto_claim_seed: boolean;
  plum_auto_brew_sell: boolean;
  travel_auto_enabled: boolean;
  travel_auto_claim_letter: boolean;
  travel_auto_claim_settle: boolean;
  travel_auto_claim_pass: boolean;
  travel_auto_start_trip: boolean;
  travel_auto_buy_food: boolean;
  travel_auto_buy_allow_gold: boolean;
  travel_auto_buy_allow_coupon: boolean;
  travel_auto_buy_allow_diamond: boolean;
  travel_auto_guard_swap: boolean;
  travel_auto_claim_initial: boolean;
  travel_auto_claim_card: boolean;
  travel_auto_claim_book_progress: boolean;
  travel_auto_activate_collection: boolean;
  travel_auto_claim_collection_score: boolean;
  travel_auto_invite: boolean;
  travel_auto_invite_uids: string[];
  travel_auto_accept_invite: boolean;
  travel_auto_accept_uids: string[];
  // 以薯换福（2026-11-25 ~ 2026-12-09）：会改状态的动作默认关闭，由用户主动开启。
  yishu_claim_seed: boolean;
  yishu_share: boolean;
  yishu_auto_sell: boolean;
  yishu_claim_commission: boolean;
  yishu_sell_fallback_own: boolean;
  yishu_scan_friend_limit: number;
  yishu_scan_interval_minutes: number;
  yishu_sell_min_count: number;
  yishu_sell_after_time: string;
}

export interface IntervalConfig {
  farm: number;
  farmMin: number;
  farmMax: number;
  friendMin: number;
  friendMax: number;
  helpMin: number;
  helpMax: number;
  stealMin: number;
  stealMax: number;
  [key: string]: number;
}

export interface QuietHoursConfig {
  enabled: boolean;
  start: string;
  end: string;
  continueFarm: boolean;
}

export interface AccountConfig {
  automation: AutomationConfig;
  plantingStrategy: PlantingStrategy;
  preferredSeedId: number;
  intervals: IntervalConfig;
  friendQuietHours: QuietHoursConfig;
  knownFriendGids: number[];
  knownFriendGidSyncCooldownSec: number;
  friendsListCacheTtlSec: number;
  friendBlacklist: number[];
  ranchFriendBlacklist: number[];
  plantBlacklist: number[];
  stealDelaySeconds: number;
  plantOrderRandom: boolean;
  plantDelaySeconds: number;
  fertilizerBuyOrganicCount: number;
  fertilizerBuyOrganicThresholdHours: number;
  fertilizerBuyNormalCount: number;
  fertilizerBuyNormalThresholdHours: number;
  fertilizerBuyCheckIntervalMinutes: number;
  /** 每天检查邮箱奖励的时间（0-23 点，默认 10 点）；到点后每天只触发一次。 */
  emailClaimHour: number;
  bagSeedPriority: number[];
  /** 是否为明确排在前面的多格背包种子保留尚未连成布局的空地。 */
  bagSeedMultiLandReservationEnabled: boolean;
  /** seedId -> 允许种植的土地类型。缺 key 视为不限制。 */
  bagSeedLandTypes: Record<string, FertilizerLandType[]>;
  bagSeedFallbackStrategy: BagSeedFallbackStrategy;
  autoAcceptFriendMinLevel: number;
  autoAcceptRequireOwnLevel: boolean;
  autoAcceptHarvestStealEnabled: boolean;
  autoAcceptHarvestStealHarvest: number;
  autoAcceptHarvestStealSteal: number;
}

export interface OfflineReminderChannel {
  channel: string;
  enabled: boolean;
  endpoint: string;
  token: string;
  secret: string;
}

export interface OfflineReminder {
  notificationTypes: NotificationTypes;
  channels: OfflineReminderChannel[];
  channel: string;
  endpoint: string;
  token: string;
  secret: string;
  title: string;
  msg: string;
  offlineDeleteSec: number;
}

export interface UIConfig {
  theme: 'light' | 'dark';
  /** 全局品牌主色（#rrggbb），由 owner 统一配置。 */
  brandColor: string;
  /** 预设标识；自定义颜色时为 custom。 */
  brandPreset: string;
}

export interface LoginSettings {
  wechatQrLogin: boolean;
  qqQrLogin: boolean;
  napCatEndpoint: string;
  napCatSignature: string;
}

export interface DeviceInfo {
  os: string;
  clientVersion: string;
  sysSoftware: string;
  network: string;
  memory: string;
  deviceId: string;
  userAgent: string;
}

export interface SystemConfig {
  serverUrl: string;
  clientVersion: string;
  clientVersionUpdatedAt?: number;
  wxClientVersion: string;
  wxClientVersionUpdatedAt?: number;
  platform: string;
  os: string;
  timeZone: string;
  deviceInfo: DeviceInfo;
}

export interface GlobalConfig {
  accountConfigs: Record<string, AccountConfig>;
  defaultAccountConfig: AccountConfig;
  ui: UIConfig;
  loginSettings: LoginSettings;
  offlineReminder: OfflineReminder;
  systemConfig: SystemConfig | null;
}
