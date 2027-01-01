import { available as spendableStock, exchangeCount, refillCount, rememberFullBucket } from './limits';
import type { RanchAutomationConfig, RanchFeedStage } from '../../config/ranch-automation';
import type { RanchFriend } from './friend-roster';
import type { FriendPatrolProgress } from './friends';
import { getRanchFriendList, refreshRanchFriendStatus } from './friend-roster';
import { postToMaster } from '../friend/gid-manager';
export {};

const { RANCH_SWITCH_KEYS, RANCH_MARKET_SWITCH_KEYS, RANCH_NEAR_HARVEST_MS, isRanchMarketEnabled,
    RANCH_FRIEND_CONTROLS: FRIEND_CONTROLS, ranchFriendEnabled, isMarketCurrencyEnabled, RANCH_MARKET_SWITCH_BY_CURRENCY } = require('../../config/ranch-automation');
const { getAutomation, getRanchFriendBlacklist } = require('../../models/store');
const { inScene, isUnlocked } = require('./transport');
const { loadRaw, isPendingShed, shedAwaitingActivation, snapshot, inventory, catalog, market, readMarketRotation } = require('./state');
const { cubMap, quantity } = require('./model');
const { prepareAction, operate } = require('./actions');
const { getServerTimeSec, log, randomDelay } = require('../../utils/utils');
const { getShopGoodsById } = require('../../config/gameConfig');
const { getAmbientSendContext, runWithSendContext } = require('./context');
const daily = require('./daily');
const interactions = require('./friends');

let scheduleRevision = 0;
let nextCheckAt = 0;
let lastCycleEndAt = 0;
let retryAt = 0;
let nextFriendIndex = 0;
let friendOrderDay = -1;
let shinyGiftCheckAt = 0;
let friendVisits = 0;
let pendingFriend: { gid: string; progress: FriendPatrolProgress } | null = null;
let patrolFriends: RanchFriend[] | null = null;
let patrolStatusRefresh = { attempted: new Set<number>(), lastAt: 0, rejected: false };
const friendRetryAt = new Map<number, number>();
let cycleStartedAt = 0;
let cycleChanged = false;
let ownRecheckUsed = false;
const completedPhases = new Set<string>();
const completedSteps = new Set<string>();
const bookKinds = ['normal', 'giant', 'shiny'] as const;
const pendingBookKinds = new Set<typeof bookKinds[number]>();
let nextBookCheckAt = 0;
let nextLabCheckAt = 0;
let shedCheckPending = true;
let shedNotifyRevision = 0;
const PATROL_SLICE_MS = 5000;
const SCENE_REENTRY_MS = 20_000;
const FRIEND_STATUS_FRESH_MS = 10_000;
const FRIEND_ENTRY_RETRY_MS = 30 * 60_000;
const MARKET_EXCHANGES = [
    { currencyId: 7002, rewardPriority: [80012, 80011], minBalance: 3n },
    { currencyId: 1008, rewardPriority: [80013, 80012, 80011], minBalance: 1n },
    { currencyId: 1007, rewardPriority: [], minBalance: 1n },
].map(exchange => ({ ...exchange, key: RANCH_MARKET_SWITCH_BY_CURRENCY[exchange.currencyId] }));
type MarketRotation = { periodDay: string; roundIndex: number; startsAt: number; endsAt: number; present: boolean };
let marketCheckPending = true;
let marketRunId = 0;
let lastMarketRotation: MarketRotation | null = null;
const lastMarketBalances = new Map<number, bigint>();

function resetCycle(keepFriendProgress = false): void {
    completedPhases.clear();
    completedSteps.clear();
    if (!keepFriendProgress) {
        friendVisits = 0;
        pendingFriend = null;
        patrolFriends = null;
        patrolStatusRefresh = { attempted: new Set<number>(), lastAt: 0, rejected: false };
    }
    cycleStartedAt = 0;
    cycleChanged = false;
    ownRecheckUsed = false;
}
const enabled = (key: string) => getAutomation()[key] === true;
function logCanFeed(canLabel: string, message: string, result: 'skipped' | 'ok'): void {
    log('牧场', `${canLabel}：${message}`, {
        module: 'ranch', event: 'ranch_feed', result, accountId: process.env.FARM_ACCOUNT_ID,
    });
}
const canInteract = (action: string) => ranchFriendEnabled(getAutomation(), action) && !interactions.getInteractionQuotaResetAt(action);

function wakeRanchCheck(key: string): void {
    if (enabled(key) && !cycleStartedAt && Date.now() >= retryAt) {
        nextCheckAt = Math.min(nextCheckAt, lastCycleEndAt + SCENE_REENTRY_MS);
    }
}

function noteRanchFacilities(facilities: any[]): boolean {
    if (!facilities.some(isPendingShed)) return false;
    shedNotifyRevision++;
    if (shedCheckPending) return false;
    shedCheckPending = true;
    wakeRanchCheck('ranch_activate_shed');
    return true;
}

function noteBookReward(kind: typeof bookKinds[number], available: boolean): boolean {
    if (pendingBookKinds.has(kind) === available) return false;
    if (available) {
        pendingBookKinds.add(kind);
        wakeRanchCheck('ranch_illustrated');
    } else pendingBookKinds.delete(kind);
    return true;
}

function marketRotation(raw: any): MarketRotation {
    return { periodDay: quantity(raw.period_day), roundIndex: raw.round_index, startsAt: Number(raw.shop_start_time),
        endsAt: Number(raw.shop_end_time), present: raw.present };
}

function sameMarketRound(a: Pick<MarketRotation, 'periodDay' | 'roundIndex'>, b: MarketRotation): boolean {
    return a.periodDay === b.periodDay && a.roundIndex === b.roundIndex;
}

function marketIsOpen(rotation: MarketRotation | null): rotation is MarketRotation {
    const now = getServerTimeSec();
    return !!rotation?.present && rotation.startsAt <= now && now < rotation.endsAt;
}

function requestMarketCheck(): void {
    marketCheckPending = true;
    marketRunId++;
    completedPhases.delete('market-organic');
}

function noteMarketVisit(raw: any): boolean {
    const rotation = marketRotation(raw);
    const previous = lastMarketRotation;
    if (previous && sameMarketRound(previous, rotation) && previous.present === rotation.present
        && previous.startsAt === rotation.startsAt && previous.endsAt === rotation.endsAt) return false;
    lastMarketRotation = rotation;
    if (!marketIsOpen(rotation)) {
        marketRunId++;
        return false;
    }
    requestMarketCheck();
    return true;
}
const due = (state: any) => !state.doneToday && Date.now() >= (state.nextCheckAt || 0);

function getRoutineState(): any {
    if (!isUnlocked()) return { doneToday: true, nextCheckAt: Infinity };
    const auto = getAutomation();
    const strokeReset = ranchFriendEnabled(auto, 'stroke') ? interactions.getInteractionQuotaResetAt('stroke') : 0;
    const mosquitoReset = ranchFriendEnabled(auto, 'putMosquito') ? interactions.getInteractionQuotaResetAt('putMosquito') : 0;
    const work = Object.keys(FRIEND_CONTROLS).some(action => ranchFriendEnabled(auto, action) && !interactions.getInteractionQuotaResetAt(action))
        || RANCH_SWITCH_KEYS.some((key: string) => ![
            'ranch_task', 'ranch_illustrated', 'ranch_share', 'ranch_daily_benefit', 'ranch_activate_shed', 'ranch_grass_buy',
            'ranch_market_organic', 'ranch_market_all', ...RANCH_MARKET_SWITCH_KEYS, 'ranch_friend_enabled', ...Object.values(FRIEND_CONTROLS),
            'ranch_fill_normal', 'ranch_fill_organic', 'ranch_lab_paid', 'ranch_market_discount_only',
        ].includes(key) && auto[key]);
    const routineDue = work || auto.ranch_activate_shed && shedCheckPending || auto.ranch_illustrated && (pendingBookKinds.size > 0 || Date.now() >= nextBookCheckAt)
        || auto.ranch_task && due(daily.getTaskRoutineState()) || auto.ranch_share && due(daily.getShareRoutineState())
        || auto.ranch_daily_benefit && due(daily.getBenefitRoutineState());
    const pending = routineDue || isRanchMarketEnabled(auto) && (marketCheckPending || auto.ranch_market_all);
    return {
        doneToday: !pending,
        nextCheckAt: pending ? nextCheckAt : Math.min(strokeReset || Infinity, mosquitoReset || Infinity, auto.ranch_illustrated ? nextBookCheckAt : Infinity),
    };
}

function selectAnimal(goods: any[], settings: RanchAutomationConfig, kind: number): any {
    const strategy = settings.ranch_strategy === 'bag_priority' ? settings.ranch_bag_fallback : settings.ranch_strategy;
    const preferred = kind === 1 ? settings.ranch_coop_animal : settings.ranch_shed_animal;
    const candidates = goods.filter(good => good.available && good.animal?.enable_flag
        && good.animal.husbandry_type === (kind === 1 ? '窝' : '棚') && good.price.id === 1007 && BigInt(good.price.count) > 0n);
    if (strategy === 'preferred') return candidates.find(good => good.animal.id === preferred);
    const level = (good: any) => Number(getShopGoodsById(Number(good.id))?.conds?.match(/:(\d+)$/)?.[1] || good.requiredLevel || 0);
    return candidates.sort((a, b) => level(b) - level(a) || b.animal.id - a.animal.id)[0];
}

async function run(options: { farmDeadline?: () => number; canContinue?: () => boolean } = {}): Promise<void> {
    if (getRoutineState().doneToday) return;
    const revision = scheduleRevision;
    const auto: RanchAutomationConfig = getAutomation();
    if (!cycleStartedAt) cycleStartedAt = Date.now();
    nextCheckAt = cycleStartedAt + auto.ranch_check_minutes * 60_000;
    const shedNotifyAtStart = shedNotifyRevision;
    try {
        if (options.canContinue?.() === false || Date.now() >= (options.farmDeadline?.() ?? Infinity)) {
            nextCheckAt = Date.now() + SCENE_REENTRY_MS;
            return;
        }
        await inScene(async (cells: any) => {
            const startedAt = Date.now();
            let steps = 0;
            const markStep = (action?: string) => {
                steps++;
                if (action !== 'harvest' && action !== 'produce') ownRecheckUsed = false;
            };
            const shouldYield = (friendActed = false) => options.canContinue?.() === false
                || Date.now() >= (options.farmDeadline?.() ?? Infinity)
                || (steps > 0 || friendActed) && Date.now() >= startedAt + PATROL_SLICE_MS;
            const checkpoint = (checkDeadline = false) => {
                if (shouldYield(checkDeadline)) {
                    throw Object.assign(new Error('牧场巡查让路'), { code: 'RANCH_PATROL_YIELD' });
                }
            };
            async function phase(name: string, work: () => Promise<any>): Promise<void> {
                if (completedPhases.has(name)) return;
                await work();
                completedPhases.add(name);
            }
            checkpoint();
            let raw = await loadRaw(cells);
            const available = (id: number) => spendableStock(raw, id);
            let nextActionAt = Infinity;
            const updateDeadline = (reopenOwn = false) => {
                const state = snapshot(raw);
                const normalStage = auto.ranch_feed_normal && available(7003) > 0n && auto.ranch_feed_normal_stage;
                const organicStage = auto.ranch_feed_organic && available(7004) > 0n && auto.ranch_feed_organic_stage;
                const timedFeed = normalStage && normalStage !== 'any' || organicStage && organicStage !== 'any';
                const upcoming = state.facilities.flatMap((f: any) => [
                    ...(auto.ranch_harvest || auto.ranch_produce || timedFeed ? (f.ranch?.animals || []).flatMap((a: any) =>
                        [a.nextAtMs, auto.ranch_harvest ? a.deliveringUntilMs : 0]) : []),
                    auto.ranch_upgrade && f.upgradeState ? (f.upgradeEndTime < 100_000_000_000 ? f.upgradeEndTime * 1000 : f.upgradeEndTime) : 0,
                ]);
                if (normalStage === 'near_harvest' || organicStage === 'near_harvest') {
                    for (const facility of raw.cells.facilities) {
                        for (const animal of facility.ranch?.animals || []) {
                            if (animal.stage !== 4 || !animal.can_feed || (organicStage !== 'near_harvest' && animal.limited_can_used)) continue;
                            const harvestAt = Number(animal.mature_ready_at_ms);
                            if (harvestAt > state.serverTime) upcoming.push(Math.max(state.serverTime + 1000, harvestAt - RANCH_NEAR_HARVEST_MS));
                        }
                    }
                }
                const future = upcoming.filter((at: number) => at > state.serverTime);
                nextActionAt = future.length ? Date.now() + Math.min(...future) - state.serverTime : Infinity;
                for (const [action, flag] of [['harvest', 'can_harvest'], ['produce', 'can_deliver']]) {
                    const ready = raw.cells.facilities.some((f: any) => f.ranch?.animals.some((a: any) => a[flag])
                        || action === 'harvest' && f.ranch?.shelves.some((s: any) => s.can_collect));
                    if (ready && enabled(action === 'harvest' ? 'ranch_harvest' : 'ranch_produce')) {
                        if (reopenOwn && completedPhases.delete(action)) {
                            completedSteps.delete(`${action}:{"all":true}`);
                            ownRecheckUsed = true;
                        }
                        nextActionAt = Math.min(nextActionAt, Date.now());
                    }
                }
            };
            // 已完成的产出可以提前复查，随后先给本轮的其他待办一次执行机会。
            updateDeadline(!ownRecheckUsed);
            const affordable = (good: any, wanted: number) => {
                const money = available(good.price.id);
                const count = money > 0n ? money / BigInt(good.price.count) : 0n;
                return Number(count < BigInt(wanted) ? count : BigInt(wanted));
            };
            async function act(key: string, action: string, input: any = {}, currency?: number, progress?: string, expectedRewardId?: number): Promise<boolean> {
                const feedStageKey = action === 'feed'
                    ? input.bucketType === 2 ? 'ranch_feed_normal_stage' : 'ranch_feed_organic_stage'
                    : undefined;
                const feedStage: RanchFeedStage | undefined = feedStageKey ? getAutomation()[feedStageKey] : undefined;
                const canLabel = key === 'ranch_feed_organic' ? '有机罐头'
                    : key === 'ranch_feed_normal' ? (feedStage === 'longest' ? '普通罐头（仅最长阶段）' : '普通罐头') : '';
                const isEnabled = () => revision === scheduleRevision && enabled(key) && (key !== 'ranch_grass_buy' || enabled('ranch_grass'))
                    && (!feedStageKey || getAutomation()[feedStageKey] === feedStage);
                if (!isEnabled()) return false;
                const step = `${action}:${JSON.stringify(input)}${progress === undefined ? '' : `:${progress}`}`;
                if (completedSteps.has(step)) return false;
                checkpoint(action === 'exchange');
                let label = action;
                try {
                    const quote = await prepareAction(action, input, feedStage, auto);
                    label = quote.label;
                    if (quote.skipped || (key === 'ranch_open_shiny_gift' && (quote.costItems.length !== 1 || Number(quote.costItems[0].id) !== 300001))
                        || (action === 'research' && !enabled('ranch_lab_paid') && quote.costItems.some((cost: any) => Number(cost.id) === 1002))
                        || currency && quote.costItems.some((cost: any) => cost.id !== currency)
                        || action === 'exchange' && (quote.costItems.length !== 1 || quote.costItems[0].count !== input.totalPrice
                            || quote.rewards[0]?.count !== input.totalReward)
                        || expectedRewardId !== undefined && (quote.rewards.length !== 1 || Number(quote.rewards[0].id) !== expectedRewardId)) {
                        if (canLabel) logCanFeed(canLabel, quote.message || '本轮未找到喂养目标', 'skipped');
                        completedSteps.add(step);
                        markStep(action);
                        return false;
                    }
                    if (!isEnabled()) return false;
                    checkpoint(action === 'exchange');
                    const parent = getAmbientSendContext();
                    const result = await runWithSendContext({
                        check: (service: string, method: string) => parent?.check(service, method) || (isEnabled() ? null
                            : Object.assign(new Error('牧场操作设置已变化'), { code: 'RANCH_AUTOMATION_DISABLED' })),
                        onSent: (service: string, method: string) => parent?.onSent(service, method),
                    }, () => operate(action, { ...input, expected: quote.expected }, feedStage, auto));
                    completedSteps.add(step);
                    markStep(action);
                    if (result.status === 'skipped') {
                        if (canLabel) logCanFeed(canLabel, result.notice || '动物状态已变化，本轮未喂养', 'skipped');
                        return false;
                    }
                    cycleChanged = true;
                    if (canLabel) {
                        logCanFeed(canLabel, `喂养完成，目标 ${quote.count} 只，消耗 ${result.costs[0].count} 秒，桶内剩余 ${result.bucketRemainingSeconds} 秒`, 'ok');
                    } else {
                        log('牧场', `${quote.label}${result.notice ? `：${result.notice}` : '完成'}`, { module: 'ranch', event: `ranch_${action}`, result: 'ok' });
                    }
                    raw = await loadRaw();
                    updateDeadline();
                    return true;
                } catch (error: any) {
                    // 状态或余额变化交给下一次巡查重新报价；已发出但结果未知的写入由持久账本保护。
                    const canBucketFull = action === 'useCan' && error.code === 1003002
                        && /罐头容器已(?:达到上限|满)/.test(error.errorMessage ?? error.message);
                    if (canBucketFull) rememberFullBucket(raw, input.uid);
                    if (canBucketFull || ['AUTOMATION_BUDGET', 'RANCH_CAN_UNAVAILABLE', 'RANCH_BUCKET_EMPTY', 'INSUFFICIENT_BALANCE', 'RESERVE_PROTECTED', 'PENDING_CONFIRMATION', 'RANCH_OFFER_CHANGED', 'RANCH_EXCHANGE_UNAVAILABLE', 'GOODS_UNAVAILABLE', 'RANCH_STATE_CHANGED', 'RANCH_ITEM_UNAVAILABLE'].includes(error.code)) {
                        if (action === 'claimIllustrated' && error.code === 'RANCH_OFFER_CHANGED') pendingBookKinds.add(input.kind);
                        completedSteps.add(step);
                        markStep(action);
                        if (canLabel) logCanFeed(canLabel, `暂未执行：${error.message}`, 'skipped');
                        else log('牧场', `${label} 暂未执行：${error.message}`, { module: 'ranch', event: `ranch_${action}`, result: 'skipped' });
                        return false;
                    }
                    throw error;
                }
            }

            await phase('harvest', async () => {
                if (await act('ranch_harvest', 'harvest', { all: true })) completedPhases.delete('buy');
            });
            await phase('produce', () => act('ranch_produce', 'produce', { all: true }));
            await phase('clean', () => act('ranch_clean', 'clean'));
            await phase('sell', () => act('ranch_sell', 'sell', { all: true }));

            if (isRanchMarketEnabled(auto) && marketCheckPending) completedPhases.delete('market-organic');
            await phase('market-organic', async () => {
                if (!isRanchMarketEnabled(getAutomation())) return;
                const stockReady = MARKET_EXCHANGES.some(({ currencyId, minBalance }) => {
                    const stock = available(currencyId);
                    return isMarketCurrencyEnabled(auto, currencyId) && stock >= minBalance && stock > (lastMarketBalances.get(currencyId) ?? 0n);
                });
                if (!auto.ranch_market_all && !marketCheckPending && !stockReady && marketIsOpen(lastMarketRotation)) return;
                checkpoint(true);
                const runId = marketRunId;
                const rawRotation = await readMarketRotation();
                let rotation = rawRotation ? marketRotation(rawRotation) : null;
                let current = null;
                if (marketIsOpen(rotation)) {
                    checkpoint(true);
                    current = await market(raw);
                }
                if (current && marketIsOpen(rotation) && current.opened && current.present && sameMarketRound(current, rotation)) {
                    for (const { key, currencyId, rewardPriority } of MARKET_EXCHANGES) {
                        if (!isMarketCurrencyEnabled(auto, currencyId)) continue;
                        const toggle = auto.ranch_market_all ? 'ranch_market_all' : key;
                        const goods = current.goods.filter((entry: any) => entry.available && Number(entry.price.id) === currencyId
                            && (!auto.ranch_market_discount_only || currencyId !== 1008 || !rewardPriority.includes(Number(entry.reward.id)) || entry.discounted)
                            && (auto.ranch_market_all || rewardPriority.includes(Number(entry.reward.id))));
                        if (!auto.ranch_market_all) goods.sort((a: any, b: any) => rewardPriority.indexOf(Number(a.reward.id)) - rewardPriority.indexOf(Number(b.reward.id)));
                        for (const good of goods) {
                            if (!marketIsOpen(rotation) || revision !== scheduleRevision) return;
                            const stock = available(currencyId);
                            const count = exchangeCount(auto, good, rotation, stock);
                            if (!count) continue;
                            const totalPrice = String(BigInt(good.price.count) * BigInt(count));
                            const totalReward = String(BigInt(good.reward.count) * BigInt(count));
                            await act(toggle, 'exchange', { goodsId: good.id, count, marketRotation: rotation, totalPrice, totalReward },
                                currencyId, `${runId}:${good.id}:${stock}`, Number(good.reward.id));
                        }
                    }
                } else if (current) rotation = null;
                for (const { currencyId } of MARKET_EXCHANGES) lastMarketBalances.set(currencyId, available(currencyId));
                // 旧一轮结束时保留执行期间收到的到访或到账待办。
                if (runId === marketRunId) {
                    lastMarketRotation = rotation;
                    marketCheckPending = false;
                }
            });

            if (enabled('ranch_activate_shed')) {
                const shed = shedAwaitingActivation(raw);
                if (shed) {
                    shedCheckPending = true;
                    if (await act('ranch_activate_shed', 'activateShed', { facilityId: quantity(shed.instance_id) })) shedCheckPending = false;
                } else if (shedNotifyAtStart === shedNotifyRevision) shedCheckPending = false;
            }

            await phase('upgrade', async () => {
                if (enabled('ranch_upgrade')) {
                    for (const facility of snapshot(raw).facilities) {
                        const end = facility.upgradeEndTime < 100_000_000_000 ? facility.upgradeEndTime * 1000 : facility.upgradeEndTime;
                        if (facility.active && facility.upgradeState && (facility.upgradeState === 2 || end <= getServerTimeSec() * 1000)) {
                            await act('ranch_upgrade', 'completeUpgrade', { facilityId: facility.id });
                        } else if (facility.next?.available) {
                            await act('ranch_upgrade', 'upgrade', { facilityId: facility.id }, 1007);
                        }
                    }
                }
            });

            await phase('lab', async () => {
                if (!enabled('ranch_lab_auto') || Date.now() < nextLabCheckAt) return;
                const lab = require('./lab');
                const info = await lab.getLabInfo(raw);
                if (!info.active || info.remaining <= 0) {
                    const now = Date.now();
                    const resetAt = Number(info.resetTimeMs);
                    nextLabCheckAt = info.active && resetAt > now
                        ? Math.min(resetAt, now + 6 * 3600_000) : now + 30 * 60_000;
                    return;
                }
                const plan = lab.buildLabAutoPlan(info.animals);
                const used = Number(info.freeUsed || 0) + Number(info.paidUsed || 0);
                const total = Number(info.freeTotal || 0) + Number(info.paidTotal || 0);
                for (let index = used; index < plan.length && index < total; index++) {
                    const target = plan[index];
                    if (!target) break;
                    checkpoint();
                    const progressed = await act('ranch_lab_auto', 'research', { animalId: target.id }, undefined,
                        `lab:${info.resetTimeMs}:${index}`, Number(target.shineItemId));
                    if (!progressed) break;
                }
            });

            await phase('decor-place', async () => {
                if (!enabled('ranch_decor_place')) return;
                const decor = require('./decor');
                const panel = await decor.getRanchDecorPanel(raw);
                let remaining = panel.limit - panel.placedCount;
                if (remaining <= 0 || !panel.available.length) return;
                for (const candidate of decor.sortPlaceCandidates(panel.available)) {
                    if (remaining <= 0) break;
                    if (await act('ranch_decor_place', 'placeDecor', { uid: candidate.uid })) remaining--;
                }
            });

            await phase('decor-gift', async () => {
                if (!enabled('ranch_decor_gift')) return;
                const decor = require('./decor');
                const panel = await decor.getRanchDecorPanel(raw);
                for (const entry of panel.placed.filter((row: any) => row.pendingGifts > 0)) {
                    await act('ranch_decor_gift', 'claimDecorReward', { slot: entry.slot });
                }
            });

            await phase('open-shiny-gift', async () => {
                if (!enabled('ranch_open_shiny_gift') || Date.now() < shinyGiftCheckAt) return;
                // 复用本轮牧场库存；开箱仍按批次重新报价并校验锁定状态。
                const gifts = (raw.bag?.physical_items || []).filter((item: any) =>
                    Number(item.id) === 300001 && !item.is_locked && Number(item.count) > 0);
                for (const gift of gifts) {
                    checkpoint();
                    shinyGiftCheckAt = Date.now() + 5 * 60_000;
                    await act('ranch_open_shiny_gift', 'useItem', { uid: quantity(gift.uid), count: Number(gift.count) });
                }
            });

            // 成熟动物腾栏后，在补栏前核对一次。让路时保留尚未核对的图鉴。
            // 闪耀奖励没有稳定的推送；周期补查走原有报价与确认流程。
            if (enabled('ranch_illustrated') && Date.now() >= nextBookCheckAt) {
                nextBookCheckAt = Date.now() + 30 * 60_000;
                for (const kind of bookKinds) pendingBookKinds.add(kind);
            }
            for (const kind of bookKinds) {
                if (!enabled('ranch_illustrated') || !pendingBookKinds.delete(kind)) continue;
                completedSteps.delete(`claimIllustrated:${JSON.stringify({ kind })}`);
                try {
                    await act('ranch_illustrated', 'claimIllustrated', { kind });
                } catch (cause: any) {
                    if (cause.outcomeUnknown || cause.code === 'RANCH_RESULT_UNKNOWN') pendingBookKinds.delete(kind);
                    else pendingBookKinds.add(kind);
                    throw cause;
                }
            }

            if (enabled('ranch_buy')) {
                const bagFirst = auto.ranch_strategy === 'bag_priority';
                const pens: any[] = raw.cells.facilities.filter((f: any) => f.state === 1 && f.ranch?.animal_count < f.ranch?.capacity);
                const vacancies = (id: string) => {
                    const ranch = raw.cells.facilities.find((f: any) => quantity(f.instance_id) === id)?.ranch;
                    return ranch ? Math.max(0, ranch.capacity - ranch.animal_count) : 0;
                };
                async function placeCubs(pen: any, animalId?: number): Promise<boolean> {
                    const ranchId = quantity(pen.instance_id);
                    const isCoop = pen.ranch.husbandry_type === 1;
                    const ordered = isCoop ? auto.ranch_coop_cub_priority : auto.ranch_shed_cub_priority;
                    const ranks = new Map(ordered.map((id, index) => [id, index]));
                    const stock = inventory(raw).filter((item: any) => !item.locked && item.animalId && BigInt(item.count) > 0n
                        && cubMap.get(item.id).husbandry_type === (isCoop ? '窝' : '棚') && (bagFirst || item.animalId === animalId));
                    stock.sort((a: any, b: any) => (bagFirst ? (ranks.get(a.id) ?? ordered.length) - (ranks.get(b.id) ?? ordered.length) : 0)
                        || b.animalId - a.animalId || a.id - b.id);
                    for (const item of stock) {
                        const room = BigInt(vacancies(ranchId));
                        if (room === 0n) break;
                        const usable = available(item.id);
                        const count = Number(room < usable ? room : usable);
                        // 库存和空位重新确认后才能续放；已有未决操作时不转去购买同一栏位。
                        if (count > 0 && !await act('ranch_buy', 'place', { ranchId, itemId: item.id, count }, undefined, `${usable}:${room}`)) return false;
                    }
                    return true;
                }

                // 续跑也按最新空位放养。先处理两种设施的背包库存，之后才读取购买备选。
                const purchasePens = [];
                for (const pen of pens) {
                    if ((!bagFirst || await placeCubs(pen)) && vacancies(quantity(pen.instance_id)) > 0) purchasePens.push(pen);
                }
                if (purchasePens.length) await phase('buy', async () => {
                    checkpoint();
                    const shop = await catalog(raw, 5);
                    for (const pen of purchasePens) {
                        const selected = selectAnimal(shop.goods, auto, pen.ranch.husbandry_type);
                        if (!selected || !bagFirst && !await placeCubs(pen, selected.animal.id)) continue;
                        const id = quantity(pen.instance_id);
                        const count = affordable(selected, Math.min(vacancies(id), selected.maxCount, selected.remaining ?? Infinity));
                        if (count > 0) await act('ranch_buy', 'buy', { shopId: 5, goodsId: selected.id, count, autoPlace: true }, 1007, `${id}:${available(1007)}`);
                    }
                });
            }

            await phase('grass', async () => {
                if (enabled('ranch_grass')) {
                    for (const original of raw.cells.facilities.filter((f: any) => f.state === 1 && f.feed_machine)) {
                        const id = quantity(original.instance_id);
                        let room = original.capacity - original.feed_machine.feed_count;
                        if (room <= 0 || original.feed_machine.feed_count * 100 > original.capacity * auto.ranch_grass_threshold_percent) continue;
                        let stock = Math.max(0, Number(available(7001)));
                        if (stock < room && enabled('ranch_grass_buy')) {
                            const shop = await catalog(raw, 6);
                            const good = shop.goods.find((g: any) => g.available && g.reward.id === 7001 && g.reward.count === '1' && g.price.id === 1007 && BigInt(g.price.count) > 0n);
                            if (good) {
                                while (stock < room) {
                                    const count = affordable(good, Math.min(room - stock, good.maxCount, good.remaining ?? Infinity));
                                    // 按已到账库存区分限购批次，续跑时重新读取缺额，沿用农场到期让路。
                                    if (count <= 0 || !await act('ranch_grass_buy', 'buy', { shopId: 6, goodsId: good.id, count }, 1007, `${id}:${stock}`)) break;
                                    if (good.remaining !== null) good.remaining -= count;
                                    const current = raw.cells.facilities.find((f: any) => quantity(f.instance_id) === id);
                                    room = current.capacity - current.feed_machine.feed_count;
                                    stock = Math.max(0, Number(available(7001)));
                                }
                            }
                        }
                        const count = Math.min(room, Number(available(7001)));
                        if (count > 0) await act('ranch_grass', 'addGrass', { facilityId: id, count });
                    }
                }
            });

            await phase('cans', async () => {
                if (enabled('ranch_fill_cans')) {
                    for (const item of inventory(raw).filter((item: any) => item.can && !item.locked)) {
                        const count = refillCount(auto, raw, item.uid);
                        if (count > 0) await act('ranch_fill_cans', 'useCan', { uid: item.uid, count });
                    }
                }
            });

            await phase('feed-normal', async () => {
                if (!enabled('ranch_feed_normal')) return;
                const normalStage = getAutomation().ranch_feed_normal_stage;
                if (available(7003) <= 0n) {
                    logCanFeed(normalStage === 'longest' ? '普通罐头（仅最长阶段）' : '普通罐头', '罐头桶没有可用时长，本轮未喂养', 'skipped');
                    return;
                }
                await act('ranch_feed_normal', 'feed', { all: true, bucketType: 2 });
            });
            await phase('feed-organic', async () => {
                if (!enabled('ranch_feed_organic')) return;
                if (available(7004) <= 0n) {
                    logCanFeed('有机罐头', '罐头桶没有可用时长，本轮未喂养', 'skipped');
                    return;
                }
                await act('ranch_feed_organic', 'feed', { all: true, bucketType: 1 });
            });

            async function claimDailyRewards(): Promise<void> {
                if (cycleChanged && !completedPhases.has('tasks')) daily.markTasksChanged();
                await phase('tasks', async () => { if (enabled('ranch_task') && due(daily.getTaskRoutineState())) { checkpoint(); await daily.claimTasks(); markStep(); } });
                await phase('share', async () => { if (enabled('ranch_share') && due(daily.getShareRoutineState())) { checkpoint(); await daily.claimShare(); markStep(); } });
                await phase('benefit', async () => { if (enabled('ranch_daily_benefit') && due(daily.getBenefitRoutineState())) { checkpoint(); await daily.claimBenefit(); markStep(); } });
            }
            // 大名单会跨多个切片，到期的每日奖励在继续巡查前先执行。
            if (pendingFriend || friendVisits > 0) await claimDailyRewards();
            await phase('friends', async () => {
                if (Object.keys(FRIEND_CONTROLS).some(canInteract)) {
                    checkpoint();
                    const day = Math.floor((getServerTimeSec() + 8 * 3600) / 86400);
                    if (friendOrderDay !== day) {
                        friendOrderDay = day;
                        nextFriendIndex = 0;
                        friendVisits = 0;
                        pendingFriend = null;
                        patrolFriends = null;
                        patrolStatusRefresh = { attempted: new Set<number>(), lastAt: 0, rejected: false };
                    }
                    const slice = { mosquitoPlaced: 0 };
                    // 固定本轮次序，避免分片中途等级刷新后跳过或重复好友。
                    patrolFriends ??= [...await getRanchFriendList(completedBatch => {
                        if (completedBatch) markStep();
                        checkpoint();
                    })].sort((a, b) => (b.bigFarmLevel || 0) - (a.bigFarmLevel || 0));
                    const blacklist = new Set(getRanchFriendBlacklist(process.env.FARM_ACCOUNT_ID));
                    const friends = patrolFriends.filter(friend => !blacklist.has(friend.gid));
                    if (!friends.length) return;
                    const hasBulkWork = canInteract('steal') || canInteract('produceFriend') || canInteract('cleanFriend');
                    const times = hasBulkWork ? {} : await interactions.getInteractionTimes();
                    const wanted = (action: string) => canInteract(action) && times[action] !== 0;
                    const statusDecides = () => !wanted('stroke') && !wanted('putMosquito');
                    if (Object.keys(FRIEND_CONTROLS).some(wanted)) {
                        // 沿用本轮巡查，每轮最多拜访三位，避免长期占用农牧场共用连接。
                        for (let scanned = 0; scanned < friends.length && friendVisits < Math.min(3, friends.length)
                            && Object.keys(FRIEND_CONTROLS).some(wanted); scanned++, nextFriendIndex++) {
                            checkpoint();
                            const friend = (pendingFriend && friends.find(row => String(row.gid) === pendingFriend?.gid)) || friends[nextFriendIndex % friends.length];
                            const gid = String(friend.gid);
                            const canVisit = () => revision === scheduleRevision && getAutomation().ranch_friend_enabled === true && !getRanchFriendBlacklist(process.env.FARM_ACCOUNT_ID).includes(friend.gid);
                            if (!canVisit() || (friendRetryAt.get(friend.gid) ?? 0) > Date.now()) {
                                pendingFriend = null;
                                continue;
                            }
                            if (pendingFriend?.gid !== gid && statusDecides() && !patrolStatusRefresh.rejected
                                && !patrolStatusRefresh.attempted.has(friend.gid) && Date.now() - friend.statusAtMs > FRIEND_STATUS_FRESH_MS) {
                                if (Date.now() - patrolStatusRefresh.lastAt < 1000) await randomDelay(500, 1000);
                                checkpoint(true);
                                try {
                                    const queried = await refreshRanchFriendStatus(friends, nextFriendIndex % friends.length);
                                    for (const id of queried) patrolStatusRefresh.attempted.add(id);
                                } catch (error: any) {
                                    if (error.name !== 'GatewayError') throw error;
                                    patrolStatusRefresh.rejected = true;
                                    log('牧场', `好友状态刷新失败，本轮进门核对：${error.message}`, { module: 'ranch', event: 'ranch_friend', result: 'skipped' });
                                }
                                patrolStatusRefresh.lastAt = Date.now();
                                markStep();
                                checkpoint();
                            }
                            if (!canVisit() || (pendingFriend?.gid !== gid && statusDecides() && Date.now() - friend.statusAtMs <= FRIEND_STATUS_FRESH_MS
                                && !(wanted('steal') && friend.canSteal) && !(wanted('produceFriend') && friend.canMidwife)
                                && !(wanted('cleanFriend') && friend.canHelp))) {
                                pendingFriend = null;
                                continue;
                            }
                            if (pendingFriend?.gid !== gid) pendingFriend = { gid, progress: {} };
                            try {
                                const result = await interactions.automateFriend(friend.gid, action => wanted(action) && canVisit(), shouldYield, (outcome: any, nickname: string) => {
                                    const confirmed = outcome.status === 'confirmed';
                                    if (confirmed) daily.markTasksChanged();
                                    ownRecheckUsed = false;
                                    log('牧场', `${nickname || friend.name}：${outcome.notice}`, {
                                        module: 'ranch', event: `ranch_${outcome.action}`, result: confirmed ? 'ok' : 'skipped',
                                    });
                                }, pendingFriend.progress, slice);
                                Object.assign(times, result.times);
                                if (result.yielded) {
                                    throw Object.assign(new Error('牧场好友巡查让路'), { code: 'RANCH_PATROL_YIELD' });
                                }
                                friendRetryAt.delete(friend.gid);
                                markStep();
                            } catch (error: any) {
                                if (error.name !== 'GatewayError' || error.serviceName !== 'gamepb.visitpb.VisitService'
                                    || error.methodName !== 'EnterHomestead') throw error;
                                markStep();
                                friendRetryAt.set(friend.gid, Date.now() + FRIEND_ENTRY_RETRY_MS);
                                // 仅在服务端明确给出非好友原因时请求主进程持久化。
                                const nonFriend = error.code === 1002002 && /不是(?:你的)?好友|非好友|(?:没有|不存在)好友关系|\bnot (?:a |your )?friend\b/i.test(error.errorMessage);
                                if (!nonFriend || !postToMaster({ type: 'ranch_friend_blacklist_add', gid: friend.gid, friendName: friend.name })) {
                                    log('牧场', `暂不能拜访 ${friend.name}：${error.message}`, { module: 'ranch', event: 'ranch_friend', result: 'skipped' });
                                }
                            }
                            pendingFriend = null;
                            friendVisits++;
                        }
                    }
                }
            });

            await claimDailyRewards();
            lastCycleEndAt = Date.now();
            const bookDue = enabled('ranch_illustrated') && pendingBookKinds.size > 0;
            const shedDue = enabled('ranch_activate_shed') && shedCheckPending && shedNotifyAtStart !== shedNotifyRevision;
            const nextRoutine = Math.min(nextCheckAt, nextActionAt, cycleChanged ? lastCycleEndAt + 30_000 : Infinity);
            nextCheckAt = Math.max(lastCycleEndAt + SCENE_REENTRY_MS, bookDue || shedDue ? lastCycleEndAt : nextRoutine);
            retryAt = 0;
            resetCycle();
        });
    } catch (error: any) {
        if (error.code === 'RANCH_PATROL_YIELD') {
            nextCheckAt = Date.now() + SCENE_REENTRY_MS;
            return;
        }
        resetCycle(pendingFriend !== null);
        if (error.code === 'RANCH_AUTOMATION_DISABLED') return;
        nextCheckAt = Date.now() + Math.max(auto.ranch_check_minutes, 10) * 60_000;
        retryAt = nextCheckAt;
        log('牧场', `日常牧场巡查失败：${error.message}`, { module: 'ranch', event: 'ranch_automation', result: 'error' });
    }
}

module.exports = {
    run, getRoutineState, selectAnimal, requestMarketCheck, noteMarketVisit, noteBookReward, noteRanchFacilities,
    resetSchedule: () => {
        scheduleRevision++;
        nextLabCheckAt = 0;
        requestMarketCheck();
        nextCheckAt = 0;
        lastMarketRotation = null;
        lastMarketBalances.clear();
        friendRetryAt.clear();
        shedCheckPending = true;
        shedNotifyRevision++;
        retryAt = 0;
        resetCycle();
    },
};
