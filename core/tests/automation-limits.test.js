const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test, after } = require('node:test');

const dir = mkdtempSync(join(tmpdir(), 'farm-budgets-'));
process.env.FARM_DATA_DIR = dir;
process.env.FARM_ACCOUNT_ID = 'limits-test';
after(() => rmSync(dir, { recursive: true, force: true }));

const { automationBudget } = require('../dist/services/automation-budget');
const { exchangeCount, feedAllowance, refillCount, rememberFullBucket, withRanchBudget } = require('../dist/services/ranch/limits');
const { RANCH_AUTOMATION_DEFAULTS, isMarketCurrencyEnabled, ranchFriendEnabled } = require('../dist/config/ranch-automation');
const { applyConfigSnapshot, getAutomation } = require('../dist/models/store/account-config');
const { getServerTimeSec } = require('../dist/utils/utils');

test('额度按账号持久化，预扣可按实退回，午夜只重置每日额度', () => {
    const now = Date.parse('2026-12-16T23:59:59+08:00') / 1000;
    const daily = { key: 'feed:normal', limit: 600n };
    const round = { key: 'rotation:1:2:3', limit: 1n, until: now + 60 };
    const first = automationBudget('A', dir, now);
    const settle = first.reserve([{ ...daily, amount: 300n }]);
    first.reserve([{ ...round, amount: 1n }]);
    assert.equal(automationBudget('A', dir, now).remaining(daily), 300n);
    assert.equal(automationBudget('B', dir, now).remaining(daily), 600n);
    assert.throws(() => first.reserve([{ ...daily, amount: 301n }]), { code: 'AUTOMATION_BUDGET' });
    settle(100n);
    settle(0n);
    assert.equal(first.remaining(daily), 500n);
    assert.equal(automationBudget('A', dir, now + 1).remaining(daily), 600n);
    assert.equal(automationBudget('A', dir, now + 1).remaining(round), 0n);
    assert.equal(automationBudget('A', dir, now + 60).remaining(round), 1n);
});

test('牧场好友总开关保留子项，局部更新和跨账号不互相覆盖', () => {
    const save = (accountId, automation) => applyConfigSnapshot({ automation }, { persist: false, accountId });
    const { normalizeAccountConfig } = require('../dist/models/store/shared-state');
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_friend_enabled, false);
    assert.equal(normalizeAccountConfig({ automation: { ranch_stroke: true } }).automation.ranch_friend_enabled, true);
    assert.equal(normalizeAccountConfig({ automation: { ranch_stroke: false, ranch_friend_clean: false } }).automation.ranch_friend_enabled, false);
    save('A', { ranch_friend_enabled: true, ranch_friend_produce: true, ranch_friend_steal: false, ranch_market_organic: false });
    save('B', { ranch_friend_enabled: true, ranch_friend_steal: true, ranch_market_ticket_daily: 10, ranch_feed_normal_daily: 60 });
    assert.equal(ranchFriendEnabled(getAutomation('A'), 'produceFriend'), true);
    save('A', { ranch_friend_enabled: false });
    save('A', { ranch_stroke: true });
    for (const key of ['produceFriend', 'steal', 'stroke', 'cleanFriend', 'putMosquito'])
        assert.equal(ranchFriendEnabled(getAutomation('A'), key), false);
    assert.equal(getAutomation('A').ranch_friend_produce, true);
    assert.equal(getAutomation('A').ranch_market_ticket_daily, 0);
    assert.equal(isMarketCurrencyEnabled(getAutomation('A'), 1008), false);
    assert.equal(isMarketCurrencyEnabled(getAutomation('B'), 1007), false);
    assert.equal(ranchFriendEnabled(getAutomation('B'), 'steal'), true);
    save('A', { ranch_friend_enabled: true });
    assert.equal(ranchFriendEnabled(getAutomation('A'), 'produceFriend'), true);
    assert.equal(ranchFriendEnabled(getAutomation('A'), 'steal'), false);
    assert.throws(() => save('B', { ranch_feed_normal_daily: -1 }), { code: 'INVALID_CONFIG' });
    assert.throws(() => save('B', { ranch_market_all: 'true' }), { code: 'INVALID_CONFIG' });
    assert.throws(() => save('B', { close_friend_auto_firework_reserve: -1 }), { code: 'INVALID_CONFIG' });
});

test('集市按货币、场次、限购、保留量和最新余额核对，重启不会重复兑换', async () => {
    const rotation = { periodDay: '18', roundIndex: 1, endsAt: getServerTimeSec() + 3600 };
    const item = { id: '28', available: true, price: { id: 1007, count: '4' }, reward: { id: 80013, count: '1' }, remaining: null };
    const auto = { ...RANCH_AUTOMATION_DEFAULTS, ranch_market_all: true, ranch_market_per_item: 3, ranch_market_ticket_reserve: 4 };
    assert.equal(exchangeCount(auto, item, rotation, 100n), 0);
    auto.ranch_market_ticket_daily = 10;
    assert.equal(exchangeCount(auto, item, rotation, 100n), 2);
    assert.equal(exchangeCount(auto, item, rotation, 9n), 1);
    assert.equal(exchangeCount(auto, { ...item, remaining: 1 }, rotation, 99n), 1);
    assert.equal(exchangeCount(auto, { ...item, available: false }, rotation, 99n), 0);
    const plan = { action: 'exchange', costItems: [{ id: 1007, count: '8' }], payload: { goods_id: item.id, count: 2 } };
    const raw = { bag: { physical_items: [], virtual_items: [{ id: 1007, count: 10 }] } };
    const run = fn => withRanchBudget(auto, plan, raw, { marketRotation: rotation }, fn);
    await assert.rejects(run(() => assert.fail('不得动用保留量')), { code: 'AUTOMATION_BUDGET' });
    raw.bag.virtual_items[0].count = 20;
    await assert.rejects(run(async () => { throw new Error('明确拒绝'); }), /明确拒绝/);
    assert.equal(exchangeCount(auto, item, rotation, 100n), 2);
    await run(async () => ({ costs: plan.costItems }));
    assert.equal(exchangeCount(auto, item, rotation, 100n), 0);
    auto.ranch_market_ticket_daily = 100;
    assert.equal(exchangeCount(auto, item, rotation, 100n), 1);
    assert.equal(exchangeCount(auto, item, { ...rotation, roundIndex: 2 }, 100n), 3);
    assert.equal(exchangeCount(auto, { ...item, price: { id: 1004, count: 1 } }, rotation, 100n), 0);
});

test('烟花过滤过期和锁定的批次，每种每好友冷却，共用每日总额度', () => {
    const { canPlaceFirework, reserveFirework, usableFireworkStack, fireworkConfirmed } = require('../dist/services/friend-fireworks');
    const now = getServerTimeSec();
    const batch = { uid: '9007199254740993', id: 6001, count: 1, expire_time: now + 100 };
    assert.ok(usableFireworkStack(batch, now));
    assert.ok(!usableFireworkStack({ ...batch, locked: true }, now));
    assert.ok(!usableFireworkStack({ ...batch, expire_time: now * 1000 }, now));
    assert.ok(fireworkConfirmed({ used_items: [batch] }, 6001, batch.uid));
    assert.ok(!fireworkConfirmed({ used_items: [batch] }, 6002, batch.uid));
    assert.ok(!fireworkConfirmed({ used_items: [{ ...batch, uid: '5' }] }, 6001, batch.uid));
    applyConfigSnapshot({ friendQuietHours: { enabled: false }, friendBlacklist: [13], automation: {
        close_friend_auto_enabled: true, close_friend_auto_gids: ['10', '11', '13'],
        close_friend_auto_firework_6001: true, close_friend_auto_firework_6002: true,
        close_friend_auto_firework_daily: 2, close_friend_auto_firework_reserve: 1,
    } }, { persist: false, accountId: process.env.FARM_ACCOUNT_ID });
    assert.equal(canPlaceFirework('10', '6001', 1), false);
    assert.equal(canPlaceFirework('12', '6001', 10), false);
    assert.equal(canPlaceFirework('13', '6001', 10), false);
    const rollback = reserveFirework('10', '6001', 5);
    assert.equal(canPlaceFirework('10', '6001', 5), false);
    assert.equal(canPlaceFirework('11', '6001', 5), true);
    rollback(0n);
    reserveFirework('10', '6001', 5);
    reserveFirework('10', '6002', 5);
    assert.equal(canPlaceFirework('11', '6002', 5), false);
});

test('补充按类型合并批次，扣除锁定和过期库存，再按件计日限', async () => {
    const auto = { ...RANCH_AUTOMATION_DEFAULTS, ranch_fill_normal_daily: 2, ranch_fill_normal_reserve: 4 };
    const raw = { bag: { virtual_items: [], physical_items: [
        { id: 80021, uid: 1, count: 5 }, { id: 80022, uid: 2, count: 2 },
        { id: 80023, uid: 3, count: 50, is_locked: true }, { id: 80021, uid: 4, count: 50, expire_time: 1 },
        { id: 80031, uid: 5, count: 3 },
    ] } };
    assert.equal(refillCount(auto, raw, '1'), 2);
    assert.equal(refillCount({ ...auto, ranch_fill_normal_daily: 0 }, raw, '1'), 3);
    assert.equal(refillCount(auto, raw, '3'), 0);
    assert.equal(refillCount(auto, raw, '4'), 0);
    assert.equal(refillCount({ ...auto, ranch_fill_organic: false }, raw, '5'), 0);
    const plan = { action: 'useCan', bucketId: 7003, costItems: [{ id: 80021, count: '2' }] };
    await assert.rejects(withRanchBudget(auto, plan, raw, { uid: '1' }, async () => {
        throw Object.assign(new Error('断线'), { outcomeUnknown: true });
    }), /断线/);
    assert.equal(refillCount(auto, raw, '2'), 0);
    assert.equal(refillCount(auto, raw, '5'), 3);
});

test('加速只选指定栏舍和阶段，普通罐头跳过已用动物，按实际扣秒结算', async () => {
    const { planAction } = require('../dist/services/ranch/actions');
    const auto = { ...RANCH_AUTOMATION_DEFAULTS, ranch_feed_housing: 'coop', ranch_feed_normal_daily: 10, ranch_feed_normal_reserve: 1 };
    const now = getServerTimeSec();
    const animal = (id, seconds, props = {}) => ({ animal_id: 60001, ranch_inst_id: 10, animal_inst_id: id,
        stage: 1, can_feed: true, infant_ready_at_ms: (now + seconds) * 1000, ...props });
    const raw = { cells: { facilities: [
        { state: 1, instance_id: 10, ranch: { husbandry_type: 1, animals: [
            animal(1, 900), animal(2, 90), animal(3, 30, { limited_can_used: true }), animal(4, 10, { stage: 3 }),
        ] } },
        { state: 1, instance_id: 11, ranch: { husbandry_type: 2, animals: [animal(5, 60, { ranch_inst_id: 11 })] } },
    ] }, bag: { physical_items: [], virtual_items: [{ id: 7003, count: 720 }, { id: 7004, count: 900 }] } };
    const plan = await planAction('feed', { all: true, bucketType: 2 }, raw, undefined, 'infant', auto);
    assert.deepEqual(plan.payload.targets, [{ ranch_inst_id: '10', animal_inst_id: 2 }]);
    assert.equal(plan.costItems[0].count, '120');
    await withRanchBudget(auto, plan, raw, {}, async () => ({ costs: [{ id: 7003, count: '89' }] }));
    assert.equal(feedAllowance(auto, 7003, 720n).seconds, 511n);
    assert.equal(feedAllowance(auto, 7003, 70n).seconds, 10n);
    assert.equal(feedAllowance(auto, 7004, 900n).seconds, 900n);
    const organic = await planAction('feed', { all: true, bucketType: 1 }, raw, undefined, 'infant', auto);
    assert.ok(organic.payload.targets.some(t => t.animal_inst_id === 3));
});

test('罐头按桶剩余空间填充，满桶记忆按账号和类型隔离，喂养或超时后恢复', () => {
    const auto = { ranch_fill_cans: true };
    const bucket = { id: 7003, count: 3599999 - 3600 };
    const raw = { bag: { virtual_items: [bucket], physical_items: [
        { id: 80021, uid: 1, count: 4 }, { id: 80031, uid: 2, count: 3 },
    ] } };
    const count = (uid, now = 100) => refillCount(auto, raw, uid, undefined, now);
    assert.equal(count('1'), 1);
    bucket.count++;
    assert.equal(count('1'), 0);
    bucket.count--;
    rememberFullBucket(raw, '1', 100);
    assert.equal(count('1'), 0);
    assert.equal(count('2'), 3);
    const previous = process.env.FARM_ACCOUNT_ID;
    try {
        process.env.FARM_ACCOUNT_ID = 'other';
        assert.equal(count('1'), 1);
    } finally {
        process.env.FARM_ACCOUNT_ID = previous;
    }
    assert.equal(count('1'), 0);
    bucket.count -= 3600;
    assert.equal(count('1'), 2);
    rememberFullBucket(raw, '1', 100);
    assert.equal(count('1', 1901), 2);
});
