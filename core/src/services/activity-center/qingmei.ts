import { childOf, inPeriod, periodFor, plumBrew as event, readGroup } from './seasonal';
import { activityRules } from './rules';

const { toTimeSec } = require('../../utils/utils');
const ALREADY_CLAIMED = 1034014;

export function createQingMeiActivityService(deps: any) {
    const {
        types, sendMsgAsync, getBag, getBagItems, getMutantEffectsByIds, getMutantSaleFactor,
        getActivityWindows, getSystemDateKey, getServerTimeSec, getUserState, reportActivityShare,
        int64String: str, int64Number: num, itemDto, businessError, positiveDecimal, serializeMutation,
    } = deps;
    // 每个账号的 worker 独立持有，换角色、跨天后均不沿用已领状态。
    let claimedKey = '';
    const dayKey = () => str(getUserState()?.gid) + '/' + getSystemDateKey();
    const unavailable = () => businessError('BREW_UNAVAILABLE', '活动状态有变化，请刷新后再试');
    const action = (enabled: boolean) => ({ enabled, available: enabled });

    async function operate(type: any, activityId: string, cmd: number, params?: any) {
        const body = type.encode({ activity_id: activityId, operate_type: cmd, params }).finish();
        const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', body,
            { expectedErrorCodes: cmd === 4 ? [ALREADY_CLAIMED] : [] });
        const reply = types.ActivityOperateReply.decode(response.body);
        if ((num(reply.activity_id) && str(reply.activity_id) !== activityId)
            || (num(reply.operate_type) && num(reply.operate_type) !== cmd)) throw unavailable();
        return reply;
    }

    function ingredientsOf(bag: any): any[] {
        const now = getServerTimeSec();
        return getBagItems(bag).filter((item: any) => {
            const expiry = toTimeSec(item?.expire_time ?? item?.expireTime);
            return num(item?.id) === event.fruit && num(item?.count) > 0 && BigInt(str(item?.uid)) > 0n
                && !Number(item.locked) && (!expiry || expiry > now);
        }).map((item: any) => {
            const mutantTypes = [...new Set<string>((item.mutant_types || item.mutantTypes || []).map(str))].filter(id => id !== '0');
            const mutantEffects = getMutantEffectsByIds(mutantTypes);
            const uid = str(item.uid);
            return {
                ...itemDto(item), uid, mutantTypes, mutantEffects,
                mutantTypeNames: mutantEffects.map((effect: any) => effect.name),
                unitBeans: mutantTypes.reduce((amount, id) => amount * getMutantSaleFactor(id), 1),
                key: uid + ':' + mutantTypes.join(','),
            };
        });
    }

    async function readState(withBag = true, mode: 'full' | 'seed' | 'brew' = 'full') {
        const windows = await getActivityWindows();
        const find = (id: string) => windows.find((entry: any) => entry.id === id);
        const parent = find(event.groupId);
        const fallback = periodFor(parent, event);
        const present = parent || find(event.daily) || find(event.brew);
        if (!present || !inPeriod(fallback, getServerTimeSec())) return null;
        // 领种状态只在组内的每日子活动，不能对每日活动发酿造查询，也不能用主活动的入口标记推断。
        async function fetchGroup() {
            return readGroup(deps, event.groupId).catch((error: any) => {
                if (error?.code === 'ACTIVITY_CHANGED') throw error;
                return null;
            });
        }
        let group = mode === 'brew' ? null : await fetchGroup();
        // 组里的酿造字段可能只是空壳。以酿造查询为准，自动推进时不重复拉取整组和背包。
        let query;
        if (mode !== 'seed' || !childOf(group, event.daily)) {
            try {
                query = await operate(types.QueryActivityRequest, event.brew, 7);
            } catch (error: any) {
                if (error?.code === 'BREW_UNAVAILABLE') throw error;
            }
            if (mode === 'brew' && !query?.data?.qingmei_brew) group = await fetchGroup();
        }
        const daily = childOf(group, event.daily);
        const data = query?.data;
        if (num(data?.activity?.activity_id) && str(data.activity.activity_id) !== event.brew) throw unavailable();
        const groupMain = childOf(group, event.brew);
        const main = data?.qingmei_brew ? data : groupMain;
        if (!daily && !main) throw unavailable();

        const period = periodFor(group?.activity, fallback);
        const seedPeriod = periodFor(daily?.activity, periodFor(find(event.daily), period));
        const brewPeriod = periodFor(main?.activity, periodFor(groupMain?.activity, periodFor(find(event.brew), period)));
        const now = getServerTimeSec();
        const seed = daily?.qingmei_daily_seed;
        const grantId = num(seed?.grant?.grant_id) || event.grantId;
        const seedId = num(seed?.grant?.item?.item_id) || event.seed;
        const claimed = !!seed?.claimed || dayKey() === claimedKey;
        const brew = main?.qingmei_brew;
        const quote = query?.qingmei_quote || main?.qingmei_quote;
        const quotePrices = (brew?.quote_prices || []).map(str);
        const quoteTotals = (brew?.quote_totals || []).map(str);
        const currentRound = num(brew?.current_round) || num(quote?.round) || quoteTotals.length;
        const started = num(brew?.base_gold) > 0 || currentRound > 0 || !!brew?.finished;
        const maxRounds = Math.max(1, num(brew?.max_rounds) || 3);
        const brewKnown = !!data?.qingmei_brew || (started && !!brew);
        const open = inPeriod(period, now) && inPeriod(brewPeriod, now) && brewKnown;
        const canClaim = inPeriod(period, now) && inPeriod(seedPeriod, now) && !claimed
            && grantId === event.grantId && seedId === event.seed;
        let ingredients: any[] | null = null;
        let beanBalance: string | null = null;
        if (withBag) {
            try {
                const bag = await getBag({ fresh: true });
                ingredients = ingredientsOf(bag);
                beanBalance = getBagItems(bag).reduce((sum: bigint, row: any) =>
                    num(row.id) === event.currency ? sum + BigInt(str(row.count)) : sum, 0n).toString();
            } catch { /* 仍可领种、查看报价和结算。 */ }
        }
        const total = ingredients?.reduce((sum: bigint, item: any) => sum + BigInt(item.count), 0n).toString();
        return {
            activityId: event.brew, dailyActivityId: event.daily, name: event.name,
            startTime: period.beginTime, endTime: period.endTime, brewPeriod, seedPeriod,
            rules: activityRules(main?.activity?.extra) || activityRules(groupMain?.activity?.extra) || activityRules(group?.activity?.extra),
            ingredient: itemDto({ item_id: event.fruit, count: total || '0' }),
            ingredients: ingredients || [], balance: total ?? null, balanceKnown: ingredients !== null,
            beanBalance, brewKnown, baseGold: str(brew?.base_gold), currentRound, started, maxRounds, finished: !!brew?.finished,
            quotePrices, quoteTotals,
            quote: quote ? {
                round: num(quote.round), unitPrice: str(quote.unit_price), totalGold: str(quote.total_gold), doubled: !!quote.doubled,
            } : null,
            dailySeed: {
                claimed, grantId: String(grantId),
                reward: itemDto({ item_id: seedId, count: num(seed?.grant?.item?.count) || event.quantity }),
            },
            actions: {
                claimSeed: action(canClaim),
                start: action(open && !started && !!ingredients?.length),
                continue: action(open && started && currentRound < maxRounds && !brew.finished),
                settle: action(open && started && (quoteTotals.length > 0 || !!brew.finished || num(quote?.total_gold) > 0)),
            },
        };
    }

    type State = NonNullable<Awaited<ReturnType<typeof readState>>>;

    async function claim(state: State) {
        const key = dayKey();
        const already = { rewards: [], message: '今日黑布林种子已领取', alreadyClaimed: true };
        if (state.dailySeed.claimed) return already;
        if (!state.actions.claimSeed.enabled || !inPeriod(state.seedPeriod, getServerTimeSec())) throw unavailable();
        let reply;
        try {
            reply = await operate(types.ClaimQingMeiDailySeedRequest, event.daily, 4, { grant_id: event.grantId });
        } catch (error: any) {
            if (Number(error?.code) !== ALREADY_CLAIMED) throw error;
            claimedKey = key;
            return already;
        }
        const rewards = (reply.rewards || []).map(itemDto);
        // 只记住有依据的领取结果，避免一次空回执把整天的按钮锁住。
        if (reply.data?.qingmei_daily_seed?.claimed || rewards.some((item: any) => Number(item.id) === event.seed && Number(item.count) > 0)) {
            claimedKey = key;
        } else if ((await readState(false, 'seed'))?.dailySeed.claimed) {
            claimedKey = key;
        } else {
            throw businessError('BREW_UNKNOWN', '领种结果暂未确认，请刷新核对');
        }
        return { rewards, message: '已领取今日黑布林种子', alreadyClaimed: false };
    }

    async function start(state: State, input: unknown) {
        if (!state.actions.start.enabled) throw unavailable();
        const candidates = state.ingredients;
        let requested: any[];
        if (Array.isArray(input)) {
            requested = input;
        } else {
            const count = positiveDecimal(input, 'INVALID_QINGMEI_COUNT', 'count');
            const candidate = candidates.find(item => BigInt(item.count) >= BigInt(count));
            requested = [{ uid: candidate?.uid, count }];
        }
        if (!requested.length) throw businessError('INVALID_QINGMEI_INGREDIENTS', '至少选择一组黑布林');
        const seen = new Set<string>();
        const ingredients = requested.map(entry => {
            const uid = positiveDecimal(entry?.uid, 'INVALID_QINGMEI_UID', 'uid');
            const count = positiveDecimal(entry?.count, 'INVALID_QINGMEI_COUNT', 'count');
            if (seen.has(uid)) throw businessError('DUPLICATE_QINGMEI_UID', '请勿重复选择同一组原料');
            seen.add(uid);
            const candidate = candidates.find(item => item.uid === uid);
            if (!candidate || BigInt(candidate.count) < BigInt(count)) {
                throw businessError('INSUFFICIENT_QINGMEI', '可用黑布林不足，请刷新背包');
            }
            return { uid, count };
        });
        const total = ingredients.reduce((sum, item) => sum + BigInt(item.count), 0n);
        await operate(types.StartQingMeiBrewRequest, event.brew, 14, { ingredients });
        return { message: '已投入 ' + total + ' 个黑布林开始酿造' };
    }

    async function advance(state: State) {
        if (!state.actions.continue.enabled) throw unavailable();
        const reply = await operate(types.ContinueQingMeiBrewRequest, event.brew, 15, {});
        const quote = reply?.qingmei_quote || reply?.data?.qingmei_quote;
        return {
            message: quote ? '第 ' + num(quote.round) + ' 轮报价 ' + str(quote.total_gold) + ' 金豆豆' + (quote.doubled ? '（暴击）' : '') : '酿造进度已更新',
        };
    }

    async function settle(state: State, canRun: () => boolean) {
        if (!state.actions.settle.enabled) throw unavailable();
        await reportActivityShare(event.source, event.scene);
        if (!canRun() || !inPeriod(state.brewPeriod, getServerTimeSec())) throw unavailable();
        const reply = await operate(types.SettleQingMeiBrewRequest, event.brew, 16, { settlement_mode: 2 });
        const settlement = reply.qingmei_settlement;
        const rewards = (settlement?.reward ? [settlement.reward] : reply.rewards || []).map(itemDto);
        const amount = rewards.find((row: any) => Number(row.id) === event.currency)?.count || str(settlement?.total_gold);
        return {
            rewards, settlement: { mode: num(settlement?.settlement_mode) || 2, totalGold: amount },
            message: Number(amount) > 0 ? '分享出售获得 ' + amount + ' 金豆豆' : '出售已提交，请核对结算结果',
        };
    }

    function manual(task: (state: State) => Promise<any>, includeBag = false) {
        return serializeMutation(async () => {
            const state = await readState(includeBag, task === claim ? 'seed' : 'brew');
            const now = getServerTimeSec();
            if (!state || now < state.startTime || now >= state.endTime
                || !inPeriod(task === claim ? state.seedPeriod : state.brewPeriod, now)) throw unavailable();
            const result = await task(state);
            // 仅回读本活动。其他玩法暂时不可用时，不应把已成功的写入误报为失败。
            const qingMei = await readState().catch(() => null);
            return { ...result, qingMei };
        });
    }

    function runPlumAutomation(mode: 'seed' | 'brew', canRun: () => boolean) {
        return serializeMutation(async () => {
            const done: string[] = [];
            const enabled = () => canRun() === true && inPeriod(event, getServerTimeSec());
            if (!enabled() || (mode === 'seed' && dayKey() === claimedKey)) return done;
            let state = await readState(mode === 'brew', mode);
            if (!state || !enabled()) return done;
            if (mode === 'seed') {
                if (state.actions.claimSeed.enabled && !(await claim(state)).alreadyClaimed) done.push('seed');
                return done;
            }
            // 每次只处理一批。每步回读，报价未推进、账号停用或到期时立即停，不重放消耗操作。
            if (!state.started) {
                if (!state.actions.start.enabled || !inPeriod(state.brewPeriod, getServerTimeSec())) return done;
                await start(state, state.ingredients);
                done.push('start');
                if (!enabled()) return done;
                state = await readState(false, 'brew');
            }
            for (let step = 0; step <= 3 && state?.started && enabled() && inPeriod(state.brewPeriod, getServerTimeSec()); step++) {
                if (state.finished || state.currentRound >= state.maxRounds) {
                    if (state.actions.settle.enabled) {
                        await settle(state, enabled);
                        done.push('settle');
                    }
                    break;
                }
                if (!state.actions.continue.enabled || step === 3) break;
                const previous = state.currentRound;
                await advance(state);
                done.push('continue');
                if (!enabled()) return done;
                state = await readState(false, 'brew');
                if (!state || (!state.finished && state.currentRound <= previous)) break;
            }
            return done;
        });
    }

    return {
        getCurrentQingMeiActivity: () => readState(),
        claimQingMeiDailySeed: () => manual(claim),
        startQingMeiBrew: (input: unknown) => manual(state => start(state, input), true),
        continueQingMeiBrew: () => manual(advance),
        settleQingMeiBrew: () => manual(state => settle(state, () => true)),
        runPlumAutomation,
    };
}
