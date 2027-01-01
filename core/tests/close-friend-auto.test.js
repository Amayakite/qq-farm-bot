const test = require('node:test');
const assert = require('node:assert/strict');

const auto = require('../dist/services/close-friend-auto');

function deps(overrides = {}) {
    return {
        fetchInteractions: async () => ({ interactions: [] }),
        fetchWeeklyIntimacy: async () => ({ remaining: 500 }),
        getFriendInteractionItems: async () => ({ items: [] }),
        claimReward: async () => ({ ok: true }),
        placeItem: async () => ({ successCount: 1 }),
        isInteractionLimitError: () => false,
        log: () => {},
        sleep: async () => {},
        ...overrides,
    };
}

function enabled(extra = {}) {
    return {
        close_friend_auto_enabled: true,
        close_friend_auto_place_item: true,
        close_friend_auto_claim_reward: true,
        close_friend_auto_interval_minutes: 30,
        close_friend_auto_gids: [],
        ...extra,
    };
}

test('配置归一：间隔保持数字、多选 GID 保持字符串数组', () => {
    const { normalizeAccountConfig } = require('../dist/models/store/shared-state');
    const normalizeAutomationValue = (key, value) => normalizeAccountConfig({ automation: { [key]: value } }).automation[key];
    assert.equal(normalizeAutomationValue('close_friend_auto_interval_minutes', 45, 30), 45);
    assert.equal(normalizeAutomationValue('close_friend_auto_interval_minutes', 9999, 30), 1440);
    assert.deepEqual(
        normalizeAutomationValue('close_friend_auto_gids', ['123', '456', '123', 'bad', ''], []),
        ['123', '456'],
    );
});

test('总开关关闭或两个子任务都关 ⇒ 不启用', () => {
    assert.equal(auto.isEnabled({ close_friend_auto_enabled: false }), false);
    assert.equal(auto.isEnabled(enabled({ close_friend_auto_place_item: false, close_friend_auto_claim_reward: false })), false);
    assert.equal(auto.isEnabled(enabled()), true);
});

test('执行间隔被限制在 5~1440 分钟，默认 30 分钟', () => {
    assert.equal(auto.intervalMinutes({}), 30);
    assert.equal(auto.intervalMinutes({ close_friend_auto_interval_minutes: 1 }), 5);
    assert.equal(auto.intervalMinutes({ close_friend_auto_interval_minutes: 9999 }), 1440);
    assert.equal(auto.intervalMinutes({ close_friend_auto_interval_minutes: 45 }), 45);
});

test('选定好友 GID 去重、过滤非法值，可多选', () => {
    assert.deepEqual(
        auto.selectedGids({ close_friend_auto_gids: ['123', '456', '123', '', 'abc', 789] }),
        ['123', '456', '789'],
    );
    assert.deepEqual(auto.selectedGids({}), []);
});

test('开关关闭时不发任何写请求', async () => {
    let wrote = 0;
    const result = await auto.runCloseFriendAutomation(
        { close_friend_auto_enabled: false },
        deps({ claimReward: async () => { wrote++; }, placeItem: async () => { wrote++; } }),
    );
    assert.equal(result.skipped, true);
    assert.equal(wrote, 0);
});

test('领奖：按互动记录逐条领取，同一条不重复提交', async () => {
    const claimed = [];
    const interactions = [
        { gid: '111', eventType: 1, createdAt: 100, name: '甲' },
        { gid: '222', eventType: 1, createdAt: 200, name: '乙' },
    ];
    const options = deps({
        fetchInteractions: async () => ({ interactions }),
        claimReward: async (gid, eventType) => { claimed.push([gid, eventType]); },
    });
    const config = enabled({ close_friend_auto_place_item: false });
    const first = await auto.runCloseFriendAutomation(config, options);
    assert.equal(first.claimed, 2);
    assert.deepEqual(claimed, [['111', 1], ['222', 1]]);

    const second = await auto.runCloseFriendAutomation(config, options);
    assert.equal(second.claimed, 0);
    assert.equal(second.skippedClaims, 2);
    assert.equal(claimed.length, 2);
});

test('放道具：未选好友时只领奖，不发放置请求', async () => {
    let placements = 0;
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: [] }),
        deps({
            getFriendInteractionItems: async () => ({ items: [{ itemId: '6011', name: '小兔子', targetKind: 'farm' }] }),
            placeItem: async () => { placements++; return { successCount: 1 }; },
        }),
    );
    assert.equal(result.placed, 0);
    assert.equal(placements, 0);
});

test('放道具：多个好友 × 自己有的道具，只放农场级道具且额度为 0 时跳过', async () => {
    const placed = [];
    const weeklyChecks = [];
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: ['111', '222'], close_friend_auto_firework_6001: true, close_friend_auto_firework_daily: 2 }),
        deps({
            getFriendInteractionItems: async () => ({
                items: [
                    { itemId: '6011', name: '小兔子', targetKind: 'farm' },
                    { itemId: '301101', name: '黄金虫', targetKind: 'land' },
                    { itemId: '6001', name: '烟花', targetKind: 'farm', count: 3 },
                ],
            }),
            fetchWeeklyIntimacy: async (gid, itemId) => {
                weeklyChecks.push([gid, itemId]);
                return { remaining: itemId === '6001' ? 0 : 120 };
            },
            placeItem: async (gid, itemId) => { placed.push([gid, itemId]); return { successCount: 1 }; },
        }),
    );
    assert.equal(result.placed, 2);
    assert.deepEqual(placed, [['111', '6011'], ['222', '6011']]);
    assert.deepEqual(weeklyChecks, [['111', '6011'], ['111', '6001'], ['222', '6011'], ['222', '6001']]);
});

test('普通道具与两种烟花分别授权，烟花只放给选中好友并保留每种库存', async () => {
    const used = [];
    const config = enabled({ close_friend_auto_gids: ['17'], close_friend_auto_firework_daily: 2, close_friend_auto_firework_reserve: 1 });
    const fake = deps({
        getFriendInteractionItems: async () => ({ items: ['6001', '6002', '6011'].map(itemId =>
            ({ itemId, count: itemId === '6002' ? 1 : 2, targetKind: 'farm' })) }),
        placeItem: async (gid, itemId) => { used.push([gid, itemId]); return { successCount: 1 }; },
    });
    await auto.runCloseFriendAutomation(config, fake);
    assert.deepEqual(used, [['17', '6011']]);
    const fireworks = { ...config, close_friend_auto_place_item: false, close_friend_auto_claim_reward: false,
        close_friend_auto_firework_6001: true, close_friend_auto_firework_6002: true };
    await auto.runCloseFriendAutomation(fireworks, fake);
    await auto.runCloseFriendAutomation({ ...fireworks, close_friend_auto_firework_daily: 0 }, fake);
    await auto.runCloseFriendAutomation(fireworks, { ...fake, canPlaceFirework: () => false });
    assert.deepEqual(used, [['17', '6011'], ['17', '6001']]);
});

test('放道具：无法确认额度时不消耗道具', async () => {
    const placed = [];
    const messages = [];
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: ['333'] }),
        deps({
            getFriendInteractionItems: async () => ({ items: [{ itemId: '6011', name: '小兔子', targetKind: 'farm' }] }),
            fetchWeeklyIntimacy: async () => { throw new Error('非密友不支持查询'); },
            placeItem: async (gid, itemId) => { placed.push([gid, itemId]); return { successCount: 1 }; },
            log: (_tag, message) => { messages.push(String(message)); },
        }),
    );
    assert.equal(result.placed, 0);
    assert.deepEqual(placed, []);
    assert.equal(result.skippedPlacements, 1);
    assert.equal(result.errors, 0);
    assert.ok(messages.some(message => /额度查询失败/.test(message)));
});

test('放道具：额度已用完 / 同时在场上限只跳过，不算异常', async () => {
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: ['111'] }),
        deps({
            getFriendInteractionItems: async () => ({ items: [{ itemId: '6011', name: '小兔子', targetKind: 'farm' }] }),
            fetchWeeklyIntimacy: async () => ({ remaining: 120 }),
            placeItem: async () => { throw Object.assign(new Error('互动道具同时存在数量已达上限'), { code: 1033011 }); },
            isInteractionLimitError: error => String(error?.code) === '1033011',
        }),
    );
    assert.equal(result.placed, 0);
    assert.equal(result.skippedPlacements, 1);
    assert.equal(result.errors, 0);
});

test('放道具：非限制类失败只记异常，不重试同一笔', async () => {
    let attempts = 0;
    const result = await auto.runCloseFriendAutomation(
        enabled({ close_friend_auto_gids: ['111'] }),
        deps({
            getFriendInteractionItems: async () => ({ items: [{ itemId: '6011', name: '小兔子', targetKind: 'farm' }] }),
            placeItem: async () => { attempts++; throw new Error('网关超时'); },
        }),
    );
    assert.equal(result.errors, 1);
    assert.equal(attempts, 1);
});

test('分别保存两个账号的设置，局部更新不改变间隔或串用好友名单', () => {
    const { applyConfigSnapshot, getAutomation } = require('../dist/models/store/account-config');
    const save = (accountId, automation) => applyConfigSnapshot({ automation }, { persist: false, accountId });
    save('test-a', { close_friend_auto_interval_minutes: 75, close_friend_auto_gids: ['111', '222'] });
    save('test-b', { close_friend_auto_gids: ['333'], travel_auto_enabled: 'false' });
    save('test-a', { travel_auto_enabled: true, travel_auto_claim_letter: true });
    const first = getAutomation('test-a');
    assert.equal(first.close_friend_auto_interval_minutes, 75);
    assert.deepEqual(first.close_friend_auto_gids, ['111', '222']);
    assert.equal(first.travel_auto_enabled, true);
    assert.equal(first.travel_auto_buy_food, false);
    assert.deepEqual(getAutomation('test-b').close_friend_auto_gids, ['333']);
    assert.equal(getAutomation('test-b').travel_auto_enabled, false);
});

test('无可领奖励按互动和等级去重，不阻断下一位密友', async () => {
    const interactions = [{ gid: '671', relationLevel: 1 }, { gid: '672', relationLevel: 1 }];
    const config = enabled({ close_friend_auto_place_item: false });
    const calls = [];
    const options = deps({
        fetchInteractions: async () => ({ interactions }),
        claimReward: async (gid, level) => {
            calls.push([gid, level]);
            if (gid === '671' && level === 1) throw Object.assign(new Error(), { code: 1047103 });
        },
    });
    const result = await auto.runCloseFriendAutomation(config, options);
    assert.equal(result.errors, 0);
    assert.equal(result.claimed, 1);
    await auto.runCloseFriendAutomation(config, options);
    interactions[0].relationLevel++;
    await auto.runCloseFriendAutomation(config, options);
    assert.deepEqual(calls, [['671', 1], ['672', 1], ['671', 2]]);
});
