const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const protobuf = require('protobufjs');
const { createQingMeiActivityService } = require('../dist/services/activity-center/qingmei');
const { createInviteGiftsService } = require('../dist/services/activity-center/invite-gifts');
const { plumBrew, inviteGifts, protectSeasonalItems } = require('../dist/services/activity-center/seasonal');
const { directoryWindowsFromList } = require('../dist/services/activity-gameplay-registry');
const { buildActivityDirectory } = require('../dist/services/activity-center');
const { isSellConditionSatisfied } = require('../dist/config/sell-conditions');

const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/activitypb.proto'), { keepCase: true });
const types = Object.fromEntries(['GetGroupRequest', 'GetGroupReply', 'ActivityOperateReply', 'QueryActivityRequest',
    'ClaimQingMeiDailySeedRequest', 'StartQingMeiBrewRequest', 'ContinueQingMeiBrewRequest', 'SettleQingMeiBrewRequest',
    'ExchangeShopRequest', 'InviteExchangeReply'].map(name => [name, root.lookupType('gamepb.activitypb.' + name)]));
const now = 1797660000;
const plumUid = '9007199254740999';
const groupHeader = spec => ({ activity_id: spec.groupId, begin_time: spec.beginTime, end_time: spec.endTime });

function fixture() {
    const state = {
        now, gid: 1, day: '2026-12-19', calls: [], writes: [], shares: [],
        bag: [
            { id: 40017, count: 50, uid: plumUid, mutant_types: [3, 4] },
            { id: 40017, count: 2, uid: 2, locked: true },
            { id: 40017, count: 3, uid: 3, expire_time: now - 1 },
            { id: 41221, count: 99, uid: 4 },
            { id: 1005, count: 8123 },
            { id: 1050, count: 12 },
        ],
        windows: [{ id: plumBrew.groupId, beginTime: plumBrew.beginTime, endTime: plumBrew.endTime }],
        seed: { activity: { activity_id: plumBrew.daily }, qingmei_daily_seed: { claimed: false, grant: {
            grant_id: 5, item: { item_id: 20017, count: 24 },
        } } },
        brew: { activity: { activity_id: plumBrew.brew, field_22: 1 }, qingmei_brew: { max_rounds: 3 } },
        invite: { activity: groupHeader(inviteGifts), children: [
            { activity: { activity_id: inviteGifts.progress }, invite_gifts: {
                invited: 3, tiers: [{ tier_id: 1, threshold: 2, reward: { item_id: 1050, count: 2 } }],
            } },
            { activity: { activity_id: inviteGifts.items }, catalog: { goods: [
                { goods_id: 12, status: 1, item: { item_id: 55, count: 3 }, cost: { item_id: 1050, count: 5 } },
            ] } },
            { activity: { activity_id: inviteGifts.physical }, invite_physical_shop: { goods: [
                { goods_id: 13, name: '特产', item_id: 80, cost_item_id: 1050, cost_count: 10,
                    stocks: [{ time: now + 3600, stock: 50 }, { time: now - 3600, stock: 1 }, { time: now - 7200, stock: 0 }] },
            ] } },
        ] },
    };
    let tail = Promise.resolve();
    const deps = {
        types,
        serializeMutation(fn) {
            const run = tail.then(fn);
            tail = run.catch(() => {});
            return run;
        },
        getServerTimeSec: () => state.now, getSystemDateKey: () => state.day,
        getUserState: () => ({ gid: state.gid }), getActivityWindows: async () => state.windows,
        int64String: value => String(value ?? 0), int64Number: value => Number(value) || 0,
        itemDto: item => ({ id: String(item.item_id || item.id), count: String(item.count), name: '物品' + (item.item_id || item.id) }),
        bytesToText: value => value ? Buffer.from(value).toString() : '',
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        positiveDecimal(value) { assert.match(String(value), /^[1-9]\d*$/); return String(value); },
        getMutantEffectsByIds: () => [{ name: '暗化' }], getMutantSaleFactor: id => id === '3' ? 2 : 1,
        getBag: async ({ fresh }) => {
            assert.equal(fresh, true);
            if (state.bagUnavailable) throw new Error('busy');
            return state.bag;
        },
        getBagItems: rows => rows,
        reportActivityShare: async (...args) => state.shares.push(args),
        async sendMsgAsync(service, method, payload) {
            assert.equal(service, 'gamepb.activitypb.ActivityService');
            state.calls.push(method);
            if (method === 'GetGroup') {
                const id = String(types.GetGroupRequest.decode(payload).group_id);
                if (state.groupError) throw new Error('busy');
                const group = id === inviteGifts.groupId ? state.invite : {
                    activity: groupHeader(plumBrew), children: [
                        state.placeholder ? { activity: state.brew.activity, qingmei_brew: {} } : state.brew,
                        state.seed,
                    ],
                };
                assert.ok([plumBrew.groupId, inviteGifts.groupId].includes(id));
                return { body: types.GetGroupReply.encode({ group }).finish() };
            }
            assert.equal(method, 'Operate');
            const { activity_id, operate_type } = types.QueryActivityRequest.decode(payload);
            const cmd = Number(operate_type);
            const id = String(activity_id);
            const reply = result => ({ body: types.ActivityOperateReply.encode({ activity_id, operate_type, ...result }).finish() });
            if (cmd === 7) {
                assert.equal(id, plumBrew.brew);
                if (state.queryError) throw new Error('missing');
                return reply({ data: state.brew });
            }
            state.writes.push(cmd);
            if (cmd === 1) {
                const req = types.ExchangeShopRequest.decode(payload);
                const goodsId = Number(req.exchange_shop_operate.goods_id);
                assert.equal(id, goodsId === 12 ? inviteGifts.items : inviteGifts.physical);
                assert.equal(Number(req.exchange_shop_operate.count), 1);
                if (!state.noEffect) state.bag.at(-1).count -= goodsId === 12 ? 5 : 10;
                const shop_buy = state.emptyReceipt ? null : { awards: [{ id: 55, count: 3 }] };
                return { body: types.InviteExchangeReply.encode({ activity_id, operate_type, shop_buy }).finish() };
            }
            if (cmd === 4) {
                assert.equal(id, plumBrew.daily);
                assert.equal(Number(types.ClaimQingMeiDailySeedRequest.decode(payload).params.grant_id), 5);
                if (state.already) throw Object.assign(new Error('already'), { code: 1034014 });
                return state.emptyReceipt ? reply({}) : reply({ rewards: [{ id: 20017, count: 24 }] });
            }
            assert.equal(id, plumBrew.brew);
            const brew = state.brew.qingmei_brew;
            if (cmd === 14) {
                const inputs = types.StartQingMeiBrewRequest.decode(payload).params.ingredients;
                assert.equal(inputs.length, 1);
                assert.equal(String(inputs[0].uid), plumUid);
                brew.base_gold = 2 * Number(inputs[0].count);
                state.bag[0].count -= Number(inputs[0].count);
            } else if (cmd === 15) {
                if (!state.stuck) {
                    brew.current_round = (brew.current_round || 0) + 1;
                    (brew.quote_totals ||= []).push(100);
                    brew.finished = state.early || brew.current_round === 3;
                }
            } else {
                assert.equal(cmd, 16);
                assert.equal(Number(types.SettleQingMeiBrewRequest.decode(payload).params.settlement_mode), 2);
                state.brew.qingmei_brew = {};
                return reply({ rewards: [{ id: 1005, count: 150 }] });
            }
            return reply({});
        },
    };
    return { ...createQingMeiActivityService(deps), ...createInviteGiftsService(deps), state };
}

test('黑布林种植、图标、变异价与活动售卖条件使用真实静态配置', () => {
    const config = require('../dist/config/gameConfig');
    config.loadConfigs();
    const plant = config.getPlantBySeedId(20017);
    assert.equal(plant.fruit.id, 40017);
    assert.equal(config.getItemImageById(101664), config.getItemImageById(101651));
    assert.ok(config.getItemImageById(101664));
    assert.equal(config.getMutantSaleFactor(1), 3);
    assert.equal(config.getMutantSaleFactor(2), 1);
    assert.equal(config.getMutantSaleFactor(3), 2);
    for (const id of [1050, 20017, 40017]) {
        assert.ok(config.getItemImageById(id).endsWith('/' + id + '.png'));
        const windows = new Map([['42', { id: '42', beginTime: 1, endTime: 2 }]]);
        const canSell = time => config.getEffectiveSellInfo(id, {
            nowSec: time, activityWindowsLoaded: true, activityWindows: protectSeasonalItems(windows, time),
        }).sellable;
        assert.equal(canSell(now), false);
        assert.equal(canSell(plumBrew.endTime + 1), true);
    }
});

test('活动目录合并子活动，有限期兜底不覆盖服务器时间，不误绑故友重逢', () => {
    const windows = new Map([plumBrew.daily, plumBrew.groupId, plumBrew.brew, inviteGifts.items, inviteGifts.progress,
        inviteGifts.physical, inviteGifts.groupId].map(id => [id, { id, name: id, beginTime: now - 60, endTime: now + 10 }]));
    const rows = directoryWindowsFromList(windows, [], now);
    const entries = buildActivityDirectory(rows).filter(row => ['qingmei', 'invite-gifts'].includes(row.gameplayKey));
    assert.equal(entries.length, 2);
    assert.deepEqual(entries.map(entry => entry.activityIds.length), [3, 4]);
    assert.ok(entries.every(entry => entry.endTime === now + 10));
    const minimal = new Map([['42', { id: '42', beginTime: 10, endTime: 20 }]]);
    const names = time => directoryWindowsFromList(minimal, [], time).map(row => row.gameplayKey);
    assert.ok(names(now).includes('invite-gifts'));
    assert.ok(!names(inviteGifts.endTime).includes('invite-gifts'));
    assert.ok(!names(plumBrew.endTime).includes('qingmei'));
    assert.equal(directoryWindowsFromList(new Map(), [], now).length, 0);
    const guarded = protectSeasonalItems(minimal, now);
    for (const condition of ['活动区间外:2026121702', '活动结束后:2026121601']) {
        assert.equal(isSellConditionSatisfied(condition, { activityWindows: guarded, activityWindowsLoaded: true, nowSec: now }), false);
    }
    assert.equal(minimal.size, 1);
});

test('每日领种状态只认子活动，连续点击仅领一次，换账号和跨天不沿用已领状态', async () => {
    const a = fixture();
    const b = fixture();
    const detail = await a.getCurrentQingMeiActivity();
    assert.equal(detail.dailySeed.claimed, false);
    assert.equal(detail.dailySeed.reward.count, '24');
    assert.equal(detail.balance, '50');
    assert.equal(detail.ingredients[0].unitBeans, 2);
    assert.equal(detail.beanBalance, '8123');
    assert.deepEqual(a.state.calls, ['GetGroup', 'Operate']);
    const results = await Promise.all([a.claimQingMeiDailySeed(), a.claimQingMeiDailySeed()]);
    assert.ok(results.every(result => result.qingMei.dailySeed.claimed));
    assert.deepEqual(a.state.writes, [4]);
    assert.equal((await b.getCurrentQingMeiActivity()).dailySeed.claimed, false);
    a.state.gid = 2;
    assert.equal((await a.getCurrentQingMeiActivity()).dailySeed.claimed, false);
    a.state.gid = 1;
    a.state.day = '2026-12-20';
    assert.equal((await a.getCurrentQingMeiActivity()).dailySeed.claimed, false);
});

test('每日回包支持已领取错误码，无法确认时保留手动核对能力，查询降级只查酿造', async () => {
    const a = fixture();
    a.state.already = true;
    assert.equal((await a.claimQingMeiDailySeed()).qingMei.dailySeed.claimed, true);
    await a.runPlumAutomation('seed', () => true);
    assert.deepEqual(a.state.writes, [4]);
    const b = fixture();
    b.state.emptyReceipt = true;
    await assert.rejects(b.claimQingMeiDailySeed(), /未确认/);
    b.state.groupError = true;
    b.state.bagUnavailable = true;
    const detail = await b.getCurrentQingMeiActivity();
    assert.equal(detail.balanceKnown, false);
    assert.equal(detail.actions.claimSeed.enabled, true);
    assert.equal(detail.actions.start.enabled, false);
    assert.deepEqual(b.state.writes, [4]);
});

test('活动组只返回空壳时以单独查询的真实报价为准，不会再次投料', async () => {
    const a = fixture();
    a.state.placeholder = true;
    a.state.brew.qingmei_brew = { base_gold: 40, current_round: 1, quote_totals: [44], quote_prices: [11000] };
    const view = await a.getCurrentQingMeiActivity();
    assert.equal(view.started, true);
    assert.equal(view.actions.start.enabled, false);
    assert.equal(view.actions.settle.enabled, true);
    assert.equal(view.quoteTotals[0], '44');
    await assert.rejects(a.startQingMeiBrew([{ uid: plumUid, count: 1 }]), /刷新/);
    a.state.queryError = true;
    assert.equal((await a.getCurrentQingMeiActivity()).brewKnown, false);
    await a.runPlumAutomation('brew', () => true);
    assert.deepEqual(a.state.writes, []);
});

test('子活动只有领种数据时酿造失败不能卡住领种', async () => {
    const a = fixture();
    delete a.state.brew.qingmei_brew;
    a.state.queryError = true;
    const detail = await a.getCurrentQingMeiActivity();
    assert.equal(detail.brewKnown, false);
    assert.equal(detail.actions.start.enabled, false);
    assert.equal(detail.actions.claimSeed.enabled, true);
    await a.runPlumAutomation('seed', () => true);
    assert.deepEqual(a.state.writes, [4]);
});

test('手动投料复查背包，拒绝锁定、过期、其他果实、重复和超量，保留 int64 UID', async () => {
    const a = fixture();
    for (const uid of ['2', '3', '4']) await assert.rejects(a.startQingMeiBrew([{ uid, count: 1 }]), /不足/);
    const valid = { uid: plumUid, count: 2 };
    await assert.rejects(a.startQingMeiBrew([valid, valid]), /重复/);
    await assert.rejects(a.startQingMeiBrew([{ ...valid, count: 51 }]), /不足/);
    await a.startQingMeiBrew([valid]);
    await assert.rejects(a.startQingMeiBrew([valid]), /刷新/);
    assert.deepEqual(a.state.writes, [14]);
});

test('自动酿造只执行一批，至末轮或提前结束再出售，报价卡住即停止', async () => {
    for (const [mode, commands] of [['normal', [14, 15, 15, 15, 16]], ['early', [14, 15, 16]], ['stuck', [14, 15]]]) {
        const a = fixture();
        a.state[mode] = true;
        await a.runPlumAutomation('brew', () => true);
        assert.deepEqual(a.state.writes, commands);
        assert.deepEqual(a.state.shares, mode === 'stuck' ? [] : [[32, 216]]);
    }
    const b = fixture();
    await b.runPlumAutomation('brew', () => !b.state.writes.length);
    assert.deepEqual(b.state.writes, [14]);
    b.state.now = plumBrew.endTime;
    const count = b.state.calls.length;
    await b.runPlumAutomation('brew', () => true);
    assert.equal(b.state.calls.length, count);
    await assert.rejects(b.continueQingMeiBrew(), /刷新/);
    assert.deepEqual(b.state.writes, [14]);
});

test('自动化默认关闭，只有布尔值 true 可以单独启用种子或酿造', () => {
    const { DEFAULT_ACCOUNT_CONFIG: defaults, normalizeAccountConfig } = require('../dist/models/store/shared-state');
    for (const key of ['plum_auto_claim_seed', 'plum_auto_brew_sell']) {
        assert.equal(defaults.automation[key], false);
        for (const value of [true, false, 'true', 'false', 1, undefined]) {
            const account = normalizeAccountConfig({ automation: { [key]: value } }, defaults);
            assert.equal(account.automation[key], value === true);
            assert.equal(account.automation.friend_recall_auto_claim, false);
        }
    }
});

test('活动结束后清掉酿造定时器，已开启的账号重连不再挂任务', async () => {
    const { syncActivityRewardTimers } = require('../dist/services/activity-center/automation');
    let time = now;
    const timers = new Map();
    const key = 'plum_auto_brew_sell';
    const deps = {
        nowSec: () => time, ready: () => true, getAutomation: () => ({ [key]: true }),
        scheduler: {
            clear: name => timers.delete(name), has: name => timers.has(name),
            setTimeoutTask: (name, delay, fn) => timers.set(name, fn),
            setIntervalTask: (name, delay, fn) => timers.set(name, fn),
        },
        runExclusive: async () => {},
    };
    syncActivityRewardTimers(deps);
    await timers.get(key + '_initial')();
    timers.delete(key + '_initial');
    time = plumBrew.endTime;
    await timers.get(key)();
    syncActivityRewardTimers(deps);
    assert.equal(timers.size, 0);
});

const expected = gift => ({ balance: 12, cost: gift.cost, itemId: gift.reward.id, count: gift.reward.count, name: gift.name });

test('邀友兑好礼独立解析进度与两类商店，只用本账号当前档位和余额，一次一份', async () => {
    assert.equal(types.GetGroupReply.fields.group.resolvedType.fields.invite_gifts.id, 131);
    const a = fixture();
    const b = fixture();
    b.state.bag.at(-1).count = 0;
    const view = await a.getInviteGifts();
    assert.equal(view.invited, 3);
    assert.equal(view.tiers[0].reward.id, '1050');
    assert.equal(view.physical[0].stock, 1);
    assert.equal(view.physical[0].nextTime, now + 3600);
    assert.equal(view.items[0].reason, '');
    assert.equal((await b.getInviteGifts()).items[0].reason, '兑换券不足');
    const item = expected(view.items[0]);
    await assert.rejects(b.exchangeInviteGift('items', '12', item), /兑换券不足/);
    const result = await a.exchangeInviteGift('items', '12', item);
    assert.equal(result.rewards[0].id, '55');
    assert.equal((await a.getInviteGifts()).balance, 7);
    await assert.rejects(a.exchangeInviteGift('items', '12', item), /余额已变化/);
    await assert.rejects(a.exchangeInviteGift('physical', '13', expected(view.physical[0])), /兑换券不足/);
    assert.deepEqual(a.state.writes, [1]);
    assert.deepEqual(b.state.writes, []);
});

test('实物兑换拒绝未来档、未解锁、缺失余额、临时变价和过期，空回执回读且不重发', async () => {
    const a = fixture();
    const gift = (await a.getInviteGifts()).physical[0];
    const goods = a.state.invite.children[2].invite_physical_shop.goods[0];
    const submit = () => a.exchangeInviteGift('physical', gift.goodsId, expected(gift));
    goods.unlock_time = now + 10;
    await assert.rejects(submit(), /尚未开放/);
    goods.unlock_time = 0;
    goods.stocks[1].stock = 0;
    await assert.rejects(submit(), /库存/);
    goods.stocks[1].stock = 1;
    goods.cost_count = 11;
    await assert.rejects(submit(), /变化/);
    goods.cost_count = 10;
    a.state.bagUnavailable = true;
    await assert.rejects(submit(), /余额未同步/);
    a.state.bagUnavailable = false;
    a.state.now = inviteGifts.endTime;
    await assert.rejects(submit(), /兑换时间/);
    a.state.now = now;
    assert.deepEqual(a.state.writes, []);
    a.state.emptyReceipt = true;
    await submit();
    assert.deepEqual(a.state.writes, [1]);
    const b = fixture();
    b.state.emptyReceipt = b.state.noEffect = true;
    await assert.rejects(b.exchangeInviteGift('physical', gift.goodsId, expected(gift)), /未确认/);
    assert.deepEqual(b.state.writes, [1]);
});
