const test = require('node:test');
const assert = require('node:assert/strict');
const { mountActivityCenterRoutes } = require('../dist/controllers/admin/activity-center');
const { createDataProvider } = require('../dist/runtime/data-provider');
const { activityEndpoints, invokeActivityEndpoint } = require('../dist/services/activity-center/endpoints');
const service = require('../dist/services/activity-center');

// 使用真实的 HTTP 注册、账号鉴权和 provider。只替换进程间通信与游戏服务的实际执行。
function harness() {
    const routes = new Map();
    const app = Object.fromEntries(['get', 'post', 'delete'].map(verb => [verb, (path, handler) => {
        const key = verb + ' ' + path;
        assert.equal(routes.has(key), false, '重复路由 ' + key);
        routes.set(key, handler);
    }]));
    const calls = [];
    const provider = createDataProvider({
        store: {},
        workers: {},
        getAccounts: () => ({ accounts: [
            { id: 'a', uin: '123', ownerId: 'alice' },
            { id: 'b', uin: '456', ownerId: 'bob' },
        ] }),
        callWorkerApi: async (accountId, method, ...args) => {
            calls.push({ accountId, method, args });
            return invokeActivityEndpoint({ [method]: (...received) => ({ accountId, method, received }) }, method, args);
        },
    });
    mountActivityCenterRoutes(app, { provider });
    async function send(verb, path, input = {}) {
        const handler = routes.get(verb + ' /api/activity-center/' + path);
        assert.ok(handler, verb + ' ' + path);
        const req = {
            auth: { user: { role: 'tenant', id: 'alice' } },
            headers: { 'x-account-id': '123' },
            query: {}, params: {}, body: {},
            ...input,
        };
        const res = {
            statusCode: 200,
            status(value) { this.statusCode = value; return this; },
            json(payload) {
                assert.ok(!this.headersSent);
                this.headersSent = true;
                this.body = payload;
                return this;
            },
        };
        await handler(req, res);
        return res;
    }
    return { send, calls, routes };
}

test('活动路由逐个经过当前账号检查，解析成唯一 worker 方法，并对应真实服务导出', async () => {
    const { send, calls, routes } = harness();
    assert.equal(routes.size, activityEndpoints.size + 4); // 查询、保存和移除分享票据由主进程处理。
    for (const [method, spec] of activityEndpoints) {
        assert.equal(typeof service[method], 'function', method);
        const res = await send(spec.verb, spec.path, {
            body: { action: 'claimReturnGift', activityId: '2026111801', accountId: 'b', method: 'constructor' },
            params: { termId: '15', nodeId: '11' },
        });
        assert.equal(res.body.ok, true, method);
        assert.equal(res.body.data.accountId, 'a');
        assert.equal(res.body.data.method, method);
        if (spec.verb === 'post') assert.ok(!spec.parallel, method);
        if (spec.parallel) assert.match(spec.path, /^travel\//);
    }
    assert.equal(calls.length, activityEndpoints.size);
    assert.equal(activityEndpoints.get('getTravelCardInbox').parallel, true);
    assert.ok(!activityEndpoints.get('getTravelActivity').parallel);
    assert.ok(!activityEndpoints.get('getFriendRecallActivity').parallel);
});

test('缺失身份、其他租户的别名、票据及请求体伪造账号都不会触发 worker', async () => {
    const { send, calls } = harness();
    for (const input of [
        { auth: null }, { headers: {} }, { headers: { 'x-account-id': '456' } },
        { headers: { 'x-account-id': 'b' } }, { headers: { 'x-account-id': 'unknown' } },
    ]) {
        for (const path of ['travel/card/gift', 'friend-recall/operate', 'invite-gifts/exchange', 'qingmei/brew/start', 'yishuhuanfu/tickets']) {
            const res = await send('post', path, { ...input, body: { accountId: 'a', action: 'claimRecallReward' } });
            assert.equal(res.statusCode, 400);
            assert.equal(res.body.ok, false);
        }
    }
    assert.equal(calls.length, 0);
    const admin = await send('get', 'activities', {
        auth: { user: { role: 'owner', id: 'owner' } }, headers: { 'x-account-id': '456' },
    });
    assert.equal(admin.body.data.accountId, 'b');
    for (const method of ['constructor', '__proto__', 'getBookProgress', 'getTravelAutomationState', 'getYishuTicketRevision', 'runFriendRecallAutomation']) {
        assert.throws(() => invokeActivityEndpoint(service, method), /Unknown activity method/);
    }
    assert.throws(() => invokeActivityEndpoint(Object.create(service), 'getTravelTrip'), /Unknown activity method/);
});

test('旅行集卡操作按业务签名透传，保留大整数 ID，忽略账号、方法及其他外部字段', async () => {
    const { send } = harness();
    const uid = '9007199254740993';
    const message = { uid, id: '5', cardId: '11' };
    const body = { uid, message, cardId: '11', ids: ['11'], target: 12, method: 'getBookProgress', accountId: 'b' };
    for (const [path, method, args] of [
        ['gift', 'giftTravelCard', [uid, '11']],
        ['request', 'requestTravelCard', [uid, '11']],
        ['claim', 'claimTravelCardGift', [message]],
        ['agree', 'agreeTravelCardRequest', [message]],
        ['decline', 'declineTravelCardRequest', [message]],
        ['mark-read', 'markTravelCardsRead', [['11']]],
        ['progress/claim', 'claimBookProgressReward', [12]],
    ]) {
        const response = await send('post', 'travel/card/' + path, { body });
        assert.deepEqual(response.body.data, { method, accountId: 'a', received: [undefined, ...args] });
    }
    const holders = await send('get', 'travel/card/holders', { query: { cardId: '11' }, body: { cardId: '22' } });
    assert.deepEqual(holders.body.data.received, ['11']);
    const place = await send('post', 'travel/place', { body: { ...body, companionUid: uid, companionTrip: 7 } });
    const [slot, item] = place.body.data.received;
    assert.equal(slot, undefined);
    assert.equal(item.companionUid, uid);
    assert.equal(item.companionTrip, 7);
    assert.equal(Object.hasOwn(item, 'accountId'), false);
});

test('复刻活动按用户选定的期次领取，非法动作、旧接口无效路径参数在分发前被拒绝', async () => {
    const { send, calls } = harness();
    const action = await send('post', 'friend-recall/operate', { body: { action: 'constructor' } });
    assert.equal(action.body.errorCode, 'FR_INVALID_ACTION');
    for (const path of ['solar-terms/:termId/claim', 'weather/research/:nodeId/advance']) {
        const invalid = await send('post', path, { params: { termId: '1.5', nodeId: '0' } });
        assert.equal(invalid.statusCode, 400);
    }
    assert.equal(calls.length, 0);
    const activityId = '2027111801';
    const query = await send('get', 'friend-recall', { query: { activityId } });
    assert.deepEqual(query.body.data.received, [activityId]);
    for (const name of ['claimRecallReward', 'claimReturnGift']) {
        const result = await send('post', 'friend-recall/operate', { body: { action: name, activityId } });
        assert.deepEqual(result.body.data.received, [name, activityId]);
    }
});

test('旧活动继续支持原有别名和参数默认值', async () => {
    const { send } = harness();
    const scan = await send('post', 'weather/friends/scan', { body: { friend_gids: ['15'] } });
    assert.deepEqual(scan.body.data.received, [['15']]);
    const gift = await send('post', 'qixi/gift', { body: { friendGid: '27' } });
    assert.deepEqual(gift.body.data.received, ['27', 15]);
    const shops = await send('get', 'yishuhuanfu/friends', { query: { force: '1' } });
    assert.deepEqual(shops.body.data.received, [{ limit: null, force: true }]);
});
