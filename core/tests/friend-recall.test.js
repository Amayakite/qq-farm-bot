const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const protobuf = require('protobufjs');
const { createFriendRecallService } = require('../dist/services/activity-center/friend-recall');

const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/activitypb.proto'), { keepCase: true });
const types = Object.fromEntries(['ActivityListRequest', 'ActivityListReply', 'FriendRecallOperateRequest', 'FriendRecallOperateReply']
    .map(name => [name, root.lookupType('gamepb.activitypb.' + name)]));

function fixture(options = {}) {
    const calls = [];
    const id = options.id || '2026111801';
    const state = { daily_invite_count: 3, recall_reward_pending_count: 1, return_gift_pending: [{ id: 55, count: 2 }] };
    let tail = Promise.resolve();
    const service = createFriendRecallService({
        types,
        getAutomationActivities: options.getAutomationActivities,
        isAutomationActivityOpen: options.isAutomationActivityOpen,
        getServerTimeSec: () => options.now || 120,
        itemDto: row => ({ id: String(row.id), count: String(row.count) }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => {
            const queued = tail.then(fn);
            tail = queued.catch(() => {});
            return queued;
        },
        async sendMsgAsync(service, method, payload) {
            assert.equal(service, 'gamepb.activitypb.ActivityService');
            if (method === 'List') {
                calls.push('List');
                const activity = { activity_id: id, begin_time: options.begin || 100, end_time: options.end || 150,
                    extra: Buffer.from(JSON.stringify({ tips: { txt: ['<b>规则</b><br>仅限本期'] } })) };
                const child = { activity, friend_recall: state };
                return { body: types.ActivityListReply.encode({ activities: [{ children: [child] }] }).finish() };
            }
            assert.equal(method, 'Operate');
            const req = types.FriendRecallOperateRequest.decode(payload);
            assert.equal(String(req.id), id);
            const cmd = Number(req.cmd);
            calls.push(cmd);
            const key = Object.keys(req).find(k => k.startsWith('friend_recall_'));
            assert.equal(types.FriendRecallOperateRequest.fields[key].id, 98 + cmd);
            assert.equal(types.FriendRecallOperateReply.fields[key].id, 99 + cmd);
            if (options.fail === cmd) throw new Error('busy');
            if (cmd === 19 && !options.unchanged) state.recall_reward_pending_count = 0;
            if (cmd === 20) state.return_gift_pending = [];
            const data = cmd < 19
                ? { list: [{ player: { nick: '测试好友', level: 4 }, offline_days: 3 }] }
                : { awards: options.empty ? [] : [{ id: 12, count: 1 }] };
            return { body: types.FriendRecallOperateReply.encode({ [key]: data, ...options.reply }).finish() };
        },
    });
    return { ...service, calls, id };
}

test('复刻实例读取合并，名单读取失败与空名单分开，实例之间不共享数据', async () => {
    const a = fixture({ id: '2026121602', fail: 17 });
    const b = fixture();
    const [first, second, other] = await Promise.all([a.getFriendRecallActivity(a.id), a.getFriendRecallActivity(a.id), b.getFriendRecallActivity()]);
    assert.deepEqual(first, second);
    assert.equal(first.activityId, a.id);
    assert.equal(first.recallable, null);
    assert.deepEqual(first.rules, ['规则', '仅限本期']);
    assert.equal(first.recalled[0].name, '测试好友');
    assert.equal(other.recallable[0].days, 3);
    assert.deepEqual(a.calls, ['List', 17, 18]);
    assert.deepEqual(b.calls, ['List', 17, 18]);
});

test('过期、跨期及不支持的命令不会调用 Operate', async () => {
    const a = fixture({ end: 120 });
    assert.equal((await a.getFriendRecallActivity()).active, false);
    await assert.rejects(a.operateFriendRecallActivity('claimRecallReward', a.id), { code: 'FR_EMPTY' });
    await assert.rejects(a.operateFriendRecallActivity('claimRecallReward', '28'), { code: 'FR_UNAVAILABLE' });
    await assert.rejects(a.operateFriendRecallActivity('constructor', a.id), { code: 'FR_ACTION' });
    assert.deepEqual(a.calls, ['List', 'List', 'List']);
});

test('奖励以实物或数量判断，回包可以省略 cmd/id，显式冲突不得确认', async () => {
    const a = fixture();
    assert.deepEqual((await a.operateFriendRecallActivity('claimReturnGift', a.id)).rewards, [{ id: '12', count: '1' }]);
    assert.deepEqual(a.calls, ['List', 20]);
    for (const reply of [{ id: 456 }, { cmd: 17 }]) {
        const b = fixture({ reply });
        await assert.rejects(b.operateFriendRecallActivity('claimRecallReward', b.id), { code: 'FR_UNCONFIRMED' });
        assert.deepEqual(b.calls, ['List', 19]);
    }
});

test('并发领取串行复查；回执没有奖励时只读确认，不自动重发', async () => {
    const a = fixture({ empty: true });
    const results = await Promise.allSettled([1, 2].map(() => a.operateFriendRecallActivity('claimRecallReward', a.id)));
    assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected']);
    assert.deepEqual(a.calls, ['List', 19, 'List', 'List']);
    const b = fixture({ empty: true, unchanged: true });
    await assert.rejects(b.operateFriendRecallActivity('claimRecallReward', b.id), { code: 'FR_UNCONFIRMED' });
    assert.deepEqual(b.calls, ['List', 19, 'List']);
});

test('故友自动领奖只读取一期的本人状态，手动与自动并发也只领取一次', async () => {
    const a = fixture();
    const b = fixture();
    assert.deepEqual(await b.runFriendRecallAutomation(() => false), []);
    const results = await Promise.allSettled([
        a.runFriendRecallAutomation(() => true),
        a.operateFriendRecallActivity('claimRecallReward', a.id),
    ]);
    assert.deepEqual(results[0].value, ['claimRecallReward', 'claimReturnGift']);
    assert.equal(results[1].reason.code, 'FR_EMPTY');
    assert.deepEqual(a.calls, ['List', 19, 20, 'List']);
    assert.deepEqual(b.calls, []);
    assert.deepEqual(await a.runFriendRecallAutomation(() => true), []);
    assert.deepEqual(a.calls, ['List', 19, 20, 'List', 'List']);
});

test('故友巡检复用活动时间查询，空列表或无奖励跳过，动态复刻不依赖固定编号', async () => {
    const rows = [];
    const id = '2026121701';
    const a = fixture({
        id,
        getAutomationActivities: async key => {
            assert.equal(key, 'friend-recall');
            return rows;
        },
    });
    assert.deepEqual(await a.runFriendRecallAutomation(() => true), []);
    const entry = { activity: { activity_id: id, begin_time: 110, end_time: 190 }, friend_recall: {} };
    rows.push(entry);
    assert.deepEqual(await a.runFriendRecallAutomation(() => true), []);
    entry.friend_recall.return_gift_pending = [{ id: '66', count: 1 }];
    assert.deepEqual(await a.runFriendRecallAutomation(() => true), ['claimReturnGift']);
    assert.deepEqual(a.calls, [20]);
});

test('故友自动任务在关闭、过期、回执不明确时停止，既不重试也不读取名单', async () => {
    const closed = fixture();
    assert.deepEqual(await closed.runFriendRecallAutomation(() => !closed.calls.length), []);
    assert.deepEqual(closed.calls, ['List']);
    const switched = fixture();
    assert.deepEqual(await switched.runFriendRecallAutomation(() => !switched.calls.includes(19)), ['claimRecallReward']);
    assert.deepEqual(switched.calls, ['List', 19]);
    const expired = fixture({ end: 120 });
    assert.deepEqual(await expired.runFriendRecallAutomation(() => true), []);
    assert.deepEqual(expired.calls, ['List']);
    const uncertain = fixture({ empty: true, unchanged: true });
    await assert.rejects(uncertain.runFriendRecallAutomation(() => true), { code: 'FR_UNCONFIRMED' });
    assert.deepEqual(uncertain.calls, ['List', 19, 'List']);
});

test('子活动正文省略时间时，仍服从对应实例的结束时间，不借另一开放期领取', async () => {
    const seen = [];
    const a = fixture({
        getAutomationActivities: async () => [{
            activity: { activity_id: '8000', begin_time: 100, end_time: 200 },
            children: [{ activity: { activity_id: '8011' }, friend_recall: { recall_reward_pending_count: 1 } }],
        }],
        isAutomationActivityOpen(key, id) {
            seen.push([key, id]);
            return id === '8012';
        },
    });
    assert.deepEqual(await a.runFriendRecallAutomation(() => true), []);
    assert.deepEqual(seen, [['friend-recall', '8011']]);
    assert.deepEqual(a.calls, []);
});

test('故友重逢只有当前账号显式开启才运行，不依赖密友互动设置', () => {
    const { ALLOWED_AUTOMATION_KEYS, DEFAULT_ACCOUNT_CONFIG, normalizeAccountConfig } = require('../dist/models/store/shared-state');
    const key = 'friend_recall_auto_claim';
    assert.ok(ALLOWED_AUTOMATION_KEYS.has(key));
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation[key], false);
    for (const value of [true, false, undefined, 'true', 'false', 1]) {
        const account = normalizeAccountConfig({ automation: { [key]: value } }, DEFAULT_ACCOUNT_CONFIG);
        assert.equal(account.automation[key], value === true);
        assert.equal(account.automation.close_friend_auto_enabled, false);
    }
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation[key], false);
});

test('活动奖励定时器只挂一次，队列等待期间关掉开关后不会启动或续领', async () => {
    const { syncActivityRewardTimers } = require('../dist/services/activity-center/automation');
    const timers = new Map();
    const key = 'friend_recall_auto_claim';
    const automation = { [key]: false };
    const scheduler = {
        has: name => timers.has(name),
        clear: name => timers.delete(name),
        setTimeoutTask: (name, ms, run) => timers.set(name, { ms, run }),
        setIntervalTask: (name, ms, run) => timers.set(name, { ms, run }),
    };
    const a = fixture();
    let configChange = false;
    const deps = {
        scheduler,
        ready: () => true,
        getAutomation: () => automation,
        getService: () => a,
        runExclusive: async (_name, run) => {
            if (configChange) automation[key] = false;
            await run();
        },
        log: () => {},
    };
    syncActivityRewardTimers(deps);
    assert.equal(timers.size, 0);
    automation[key] = true;
    syncActivityRewardTimers(deps);
    const initial = timers.get(key + '_initial');
    syncActivityRewardTimers(deps);
    assert.equal(timers.get(key + '_initial'), initial);
    assert.ok(initial.ms > 0);
    await initial.run();
    timers.delete(key + '_initial');
    assert.deepEqual(a.calls, ['List', 19, 20]);
    assert.equal(timers.get(key).ms, 30 * 60_000);
    configChange = true;
    await timers.get(key).run();
    assert.deepEqual(a.calls, ['List', 19, 20]);
    syncActivityRewardTimers(deps);
    assert.equal(timers.size, 0);
});

test('复刻活动允许混合时间单位，活动结束后不会提交领奖', async () => {
    const live = fixture({ now: 1796960000, begin: 1796954400000, end: 1797000000 });
    assert.equal((await live.getFriendRecallActivity()).active, true);
    const past = fixture({ now: 1797000000, begin: 1796954400, end: 1797000000000 });
    await assert.rejects(past.operateFriendRecallActivity('claimRecallReward', past.id), { code: 'FR_EMPTY' });
    assert.deepEqual(past.calls, ['List']);
});
