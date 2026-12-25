import { animalMap, cubMap } from './ranch-animals';

const RANCH_FEED_STAGES = ['any', 'longest', 'infant', 'to_production', 'production', 'mature', 'near_harvest'] as const;
export type RanchFeedStage = typeof RANCH_FEED_STAGES[number];
export const RANCH_NEAR_HARVEST_MS = 10 * 60_000;

export const RANCH_AUTOMATION_DEFAULTS = {
    ranch_harvest: true,
    ranch_produce: true,
    ranch_buy: true,
    ranch_activate_shed: true,
    ranch_upgrade: true,
    ranch_sell: true,
    // 旧总开关仅用于兼容旧配置；运行时分别检查两种货币开关。
    ranch_market_organic: true,
    ranch_market_organic_poop: true,
    ranch_market_organic_pinecone: true,
    // 全商品模式独立授权，未分配预算的货币不能用于该模式。
    ranch_market_discount_only: false,
    ranch_market_all: false,
    ranch_market_per_item: 1,
    ranch_market_poop_daily: 0,
    ranch_market_poop_reserve: 0,
    ranch_market_pinecone_daily: 0,
    ranch_market_pinecone_reserve: 0,
    ranch_market_ticket_daily: 0,
    ranch_market_ticket_reserve: 0,
    ranch_grass: true,
    ranch_grass_buy: true,
    ranch_grass_threshold_percent: 20,
    ranch_fill_cans: true,
    ranch_fill_normal: true,
    ranch_fill_organic: true,
    ranch_fill_normal_daily: 0,
    ranch_fill_organic_daily: 0,
    ranch_fill_normal_reserve: 0,
    ranch_fill_organic_reserve: 0,
    ranch_feed_normal_daily: 0,
    ranch_feed_organic_daily: 0,
    ranch_feed_normal_reserve: 0,
    ranch_feed_organic_reserve: 0,
    ranch_feed_housing: 'all' as 'all' | 'coop' | 'shed',
    ranch_feed_normal: true,
    ranch_feed_normal_stage: 'longest' as RanchFeedStage,
    ranch_feed_organic: true,
    ranch_feed_organic_stage: 'near_harvest' as RanchFeedStage,
    ranch_clean: true,
    ranch_stroke: true,
    ranch_friend_enabled: false,
    ranch_friend_steal: true,
    ranch_friend_produce: false,
    ranch_friend_clean: true,
    ranch_friend_mosquito: true,
    ranch_task: true,
    ranch_illustrated: true,
    ranch_share: true,
    ranch_daily_benefit: true,
    ranch_lab_paid: false,
    ranch_lab_auto: false,
    ranch_decor_place: false,
    ranch_decor_gift: false,
    ranch_open_shiny_gift: false,
    ranch_check_minutes: 5,
    ranch_strategy: 'level' as 'level' | 'preferred' | 'bag_priority',
    ranch_bag_fallback: 'level' as 'level' | 'preferred',
    ranch_coop_animal: 0,
    ranch_shed_animal: 0,
    ranch_coop_cub_priority: [] as number[],
    ranch_shed_cub_priority: [] as number[],
};

export type RanchAutomationConfig = typeof RANCH_AUTOMATION_DEFAULTS;
export const RANCH_SWITCH_KEYS = Object.keys(RANCH_AUTOMATION_DEFAULTS).filter(key => typeof RANCH_AUTOMATION_DEFAULTS[key as keyof RanchAutomationConfig] === 'boolean');
export const RANCH_ANIMAL_OPTIONS = [...animalMap.values()].filter(animal => animal.enable_flag).map(animal => ({ value: animal.id, label: animal.name, kind: animal.husbandry_type }));

export function normalizeRanchSetting(key: string, value: unknown): boolean | number | string | number[] {
    if (key === 'ranch_feed_housing') {
        if (!['all', 'coop', 'shed'].includes(String(value))) {
            throw Object.assign(new Error('请选择有效的加速栏舍'), { code: 'INVALID_CONFIG' });
        }
        return String(value);
    }
    if (key === 'ranch_market_per_item' || /^ranch_(market|feed|fill)_\w+_(daily|reserve)$/.test(key)) {
        const min = key === 'ranch_market_per_item' ? 1 : 0;
        const max = min ? 999 : 1_000_000_000;
        const n = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN;
        if (!Number.isInteger(n) || n < min || n > max) {
            throw Object.assign(new Error(`请填写 ${min}–${max} 之间的整数`), { code: 'INVALID_CONFIG' });
        }
        return n;
    }
    if (key === 'ranch_feed_normal_stage' || key === 'ranch_feed_organic_stage') {
        if (typeof value !== 'string' || !RANCH_FEED_STAGES.includes(value as RanchFeedStage)) {
            throw Object.assign(new Error('请选择有效的罐头使用时机'), { code: 'INVALID_CONFIG' });
        }
        return value;
    }
    if (key === 'ranch_strategy' || key === 'ranch_bag_fallback') {
        const allowed = key === 'ranch_strategy' ? ['level', 'preferred', 'bag_priority'] : ['level', 'preferred'];
        if (!allowed.includes(String(value))) throw Object.assign(new Error('请选择有效的养殖策略'), { code: 'INVALID_CONFIG' });
        return String(value);
    }
    if (key === 'ranch_coop_animal' || key === 'ranch_shed_animal') {
        const id = Number(value);
        if (id !== 0 && !RANCH_ANIMAL_OPTIONS.some(animal => animal.value === id && animal.kind === (key === 'ranch_coop_animal' ? '窝' : '棚'))) {
            throw Object.assign(new Error('所选动物不适用于当前窝或棚'), { code: 'INVALID_CONFIG' });
        }
        return id;
    }
    if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
        const housing = key === 'ranch_coop_cub_priority' ? '窝' : '棚';
        if (!Array.isArray(value) || value.some(id => cubMap.get(id)?.husbandry_type !== housing)) {
            throw Object.assign(new Error(`${housing}的背包顺序只能包含适用于${housing}的幼崽`), { code: 'INVALID_CONFIG' });
        }
        return [...new Set<number>(value)];
    }
    if (key === 'ranch_check_minutes') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 60) {
            throw Object.assign(new Error('牧场巡查间隔必须是 1–60 的整数分钟'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_grass_threshold_percent') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 100) {
            throw Object.assign(new Error('牧草补充阈值必须是 1–100 的整数百分比'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (typeof value !== 'boolean') throw Object.assign(new Error('牧场开关必须为布尔值'), { code: 'INVALID_CONFIG' });
    return value;
}

export const RANCH_MARKET_SWITCH_BY_CURRENCY = {
    7002: 'ranch_market_organic_poop',
    1008: 'ranch_market_organic_pinecone',
} as const;
export const RANCH_MARKET_SWITCH_KEYS = Object.values(RANCH_MARKET_SWITCH_BY_CURRENCY);

/** 旧配置的总开关只填充缺失的新字段，已明确设置的独立开关优先。 */
export function migrateRanchMarketAutomation(input: Record<string, any>): Record<string, any> {
    const result = { ...input };
    if (typeof result.ranch_market_organic === 'boolean') {
        for (const key of RANCH_MARKET_SWITCH_KEYS) {
            if (result[key] === undefined) result[key] = result.ranch_market_organic;
        }
    }
    return result;
}

// 只迁移存量快照。局部保存某个子项时不能顺手打开用户已关闭的总开关。
export function migrateRanchAutomation(input: Record<string, any>): Record<string, any> {
    const result = migrateRanchMarketAutomation(input);
    if (result.ranch_friend_enabled === undefined) {
        const keys = Object.values(RANCH_FRIEND_CONTROLS);
        if (keys.some(key => typeof result[key] === 'boolean')) {
            result.ranch_friend_enabled = keys.some(key => result[key] === true);
        }
    }
    return result;
}

export const MARKET_CURRENCY = { 7002: 'poop', 1008: 'pinecone', 1007: 'ticket' } as const;
export type MarketCurrencyId = keyof typeof MARKET_CURRENCY;

export function isMarketCurrencyEnabled(input: Partial<RanchAutomationConfig>, id: MarketCurrencyId): boolean {
    if (input.ranch_market_all === true) return input[`ranch_market_${MARKET_CURRENCY[id]}_daily`] > 0;
    return id !== 1007 && (input[RANCH_MARKET_SWITCH_BY_CURRENCY[id]] ?? input.ranch_market_organic) === true;
}

export function isRanchMarketEnabled(input: Partial<RanchAutomationConfig>): boolean {
    return Object.keys(MARKET_CURRENCY).some(id => isMarketCurrencyEnabled(input, Number(id) as MarketCurrencyId));
}

export const RANCH_FRIEND_CONTROLS = {
    steal: 'ranch_friend_steal', produceFriend: 'ranch_friend_produce', cleanFriend: 'ranch_friend_clean',
    stroke: 'ranch_stroke', putMosquito: 'ranch_friend_mosquito',
} as const;

export function ranchFriendEnabled(input: Partial<RanchAutomationConfig>, action: string): boolean {
    return input.ranch_friend_enabled === true && input[RANCH_FRIEND_CONTROLS[action]] === true;
}
