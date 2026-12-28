import type { MarketCurrencyId, RanchAutomationConfig } from '../../config/ranch-automation';
import type { Charge, Limit } from '../automation-budget';
import { isMarketCurrencyEnabled, MARKET_CURRENCY } from '../../config/ranch-automation';
import { automationBudget, overBudget } from '../automation-budget';

const { canMap, itemMap, quantity } = require('./model');
const { getServerTimeSec } = require('../../utils/utils');
const { balance } = require('./state');
const { forCurrentAccount } = require('./operation-state');

type Settings = Partial<RanchAutomationConfig>;
type Rotation = { periodDay: string; roundIndex: number; endsAt: number };
type Budget = ReturnType<typeof automationBudget>;

export function available(raw: any, id: number): bigint {
    const funds = balance(raw.bag, id);
    return BigInt(funds.total) - BigInt(funds.locked) - BigInt(forCurrentAccount().reserved('item:' + id));
}

function spendable(stock: bigint, keep: bigint, cap: Limit, budget: Budget): bigint {
    const net = stock > keep ? stock - keep : 0n;
    if (!cap.limit || !net) return net;
    const left = budget.remaining(cap);
    return left < net ? left : net;
}

function marketLimits(auto: Settings, id: MarketCurrencyId, rotation: Rotation, goodsId: string) {
    const kind = MARKET_CURRENCY[id];
    return {
        keep: BigInt(auto[`ranch_market_${kind}_reserve`] || 0),
        daily: { key: 'exchange:' + id, limit: BigInt(auto[`ranch_market_${kind}_daily`] || 0) },
        perItem: {
            key: `rotation:${rotation.periodDay}:${rotation.roundIndex}:${goodsId}`,
            until: rotation.endsAt, limit: BigInt(auto.ranch_market_per_item || 1),
        },
    };
}

export function exchangeCount(auto: Settings, good: any, rotation: Rotation, stock: bigint, budget: Budget = automationBudget()): number {
    const id = Number(good.price.id) as MarketCurrencyId;
    const price = BigInt(good.price.count);
    if (!good.available || !isMarketCurrencyEnabled(auto, id) || !good.reward.id || Number(good.reward.id) === id
        || BigInt(good.reward.count) <= 0n || price <= 0n) return 0;
    const { keep, daily, perItem } = marketLimits(auto, id, rotation, good.id);
    const affordable = spendable(stock, keep, daily, budget) / price;
    return Math.min(2147483647, Number(affordable), good.remaining ?? Infinity,
        auto.ranch_market_all ? Number(budget.remaining(perItem)) : Infinity);
}

function canLimits(auto: Settings, organic: boolean, fill: boolean) {
    const kind = organic ? 'organic' : 'normal';
    const key = fill ? 'fill' : 'feed';
    const unit = fill ? 1n : 60n;
    return {
        keep: BigInt(auto[`ranch_${key}_${kind}_reserve`] || 0) * unit,
        daily: { key: key + ':' + kind, limit: BigInt(auto[`ranch_${key}_${kind}_daily`] || 0) * unit },
    };
}

export function feedAllowance(auto: Settings, bucket: number, stock: bigint, budget: Budget = automationBudget()) {
    const { keep, daily } = canLimits(auto, bucket === 7004, false);
    return { seconds: spendable(stock, keep, daily, budget), limited: keep > 0n || daily.limit > 0n };
}

// 服务端实际容量可能低于静态表。只在同一账号、同一桶、余量未下降时暂缓重试。
const fullBuckets = new Map<string, { seconds: number; retryAt: number }>();

function bucketState(raw: any, organic: boolean) {
    const id = organic ? 7004 : 7003;
    const seconds = Number(balance(raw.bag, id).total);
    return { key: `${process.env.FARM_ACCOUNT_ID}:${id}`, seconds, capacity: Number(itemMap.get(id)?.max_count) };
}

export function rememberFullBucket(raw: any, uid: string, now = getServerTimeSec()) {
    const row = raw.bag.physical_items.find((item: any) => quantity(item.uid) === uid);
    const can = canMap.get(Number(row?.id));
    if (!can) return;
    const { key, seconds } = bucketState(raw, can.feed_type === '有机罐头');
    fullBuckets.set(key, { seconds, retryAt: now + 1800 });
}

export function refillCount(auto: Settings, raw: any, uid: string, budget: Budget = automationBudget(), now = getServerTimeSec()): number {
    const items = raw.bag.physical_items;
    const selected = items.find((row: any) => quantity(row.uid) === uid);
    const can = canMap.get(Number(selected?.id));
    if (!auto.ranch_fill_cans || !can) return 0;
    const organic = can.feed_type === '有机罐头';
    if ((organic ? auto.ranch_fill_organic : auto.ranch_fill_normal) === false) return 0;
    const { key, seconds, capacity } = bucketState(raw, organic);
    const full = fullBuckets.get(key);
    if (full && full.retryAt > now && seconds >= full.seconds) return 0;
    fullBuckets.delete(key);
    const room = capacity > 0 ? Math.floor((capacity - seconds) / can.speed_up_secs) : Infinity;
    if (room < 1) return 0;
    const usable = items.filter((row: any) => canMap.get(Number(row.id))?.feed_type === can.feed_type && !row.is_locked
        && (!Number(row.expire_time) || Number(row.expire_time) > now));
    if (!usable.includes(selected)) return 0;
    const stock = new Map<number, bigint>();
    for (const item of usable) {
        const id = Number(item.id);
        stock.set(id, (stock.get(id) || 0n) + BigInt(quantity(item.count)));
    }
    let total = 0n;
    for (const [id, count] of stock) {
        const pending = BigInt(forCurrentAccount().reserved('item:' + id));
        const net = count > pending ? count - pending : 0n;
        total += net;
        stock.set(id, net);
    }
    const { keep, daily } = canLimits(auto, organic, true);
    return Math.min(room, 2147483647, Number(selected.count), Number(stock.get(Number(selected.id))), Number(spendable(total, keep, daily, budget)));
}

// 只有巡查能传入 auto，面板的手动报价不受自动上限影响。再次使用实际写入前的库存核对。
export async function withRanchBudget<T extends { costs: any[] }>(
    auto: Settings | undefined, plan: any, before: any, input: any, execute: () => Promise<T>,
): Promise<T> {
    if (!auto || !['useCan', 'exchange', 'feed'].includes(plan.action)) return execute();
    const budget = automationBudget();
    const cost = plan.costItems[0];
    const amount = BigInt(cost.count);
    const charges: Charge[] = [];
    if (plan.action === 'exchange') {
        const { keep, daily, perItem } = marketLimits(auto, cost.id, input.marketRotation, plan.payload.goods_id);
        if (!isMarketCurrencyEnabled(auto, cost.id) || available(before, cost.id) - keep < amount) throw overBudget();
        if (daily.limit) charges.push({ ...daily, amount });
        if (auto.ranch_market_all) charges.push({ ...perItem, amount: BigInt(plan.payload.count) });
    } else {
        const fill = plan.action === 'useCan';
        const { keep, daily } = canLimits(auto, plan.bucketId === 7004, fill);
        if (fill ? refillCount(auto, before, input.uid, budget) < Number(amount) : available(before, cost.id) - keep < amount) throw overBudget();
        if (daily.limit) charges.push({ ...daily, amount });
    }
    if (!charges.length) return execute();
    const settle = budget.reserve(charges);
    let result: T;
    try { result = await execute(); }
    catch (error: any) {
        if (!error.outcomeUnknown) settle(0n);
        throw error;
    }
    if (plan.action === 'feed') settle(BigInt(result.costs[0].count));
    return result;
}
