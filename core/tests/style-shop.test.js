const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');
const { createDataProvider } = require('../dist/runtime/data-provider');
const { mountCommerceRoutes } = require('../dist/controllers/admin/commerce-routes');

const root = new protobuf.Root().loadSync(['skinpb.proto', 'shoppb.proto'].map(f => path.resolve(__dirname, '../src/proto', f)), { keepCase: true });
const types = {};
for (const [pkg, methods] of [['skinpb', ['SkinsOwned', 'SkinsEquipped', 'Equip']], ['shoppb', ['ShopInfo', 'BuyGoods']]]) {
    for (const method of methods) {
        for (const suffix of ['Request', 'Reply']) {
            types[(method === 'Equip' ? 'EquipSkin' : method) + suffix] = root.lookupType('gamepb.' + pkg + '.' + method + suffix);
        }
    }
}

function offer(id, count, itemId, quantity = 1) {
    return { price: { id, count }, rewards: [{ id: itemId, count: quantity }] };
}

function harness(t) {
    const cached = new Map();
    function mock(name, exports) {
        const id = require.resolve('../dist/' + name);
        cached.set(id, require.cache[id]);
        if (!exports) delete require.cache[id];
        else require.cache[id] = { id, filename: id, loaded: true, exports };
    }
    t.after(() => {
        for (const [id, old] of cached) {
            if (old) require.cache[id] = old;
            else delete require.cache[id];
        }
    });
    const items = [
        { id: 11, name: '小屋', type: 18, rarity: 4, rarity_color: 'c0ffee', desc: '【春风】活动获得或在【商店】购买。' },
        { id: 12, name: '路灯', type: 18, desc: '【夜市】活动限定装扮，可在【装扮】功能中进行装备。' },
        { id: 13, name: '旧屋', type: 18, desc: '默认装扮' },
        { id: 14, name: '种子', type: 5 },
        { id: 15, name: '小犬', type: 8 },
        { id: 16, name: '旅行食物', type: 38 },
        { id: 17, name: '时装', type: 30, desc: '小犬【华美】时装：萌宠活动商城限时售卖。' },
    ];
    const config = items.map(({ id }) => ({
        id: id + 100, shop_id: id < 15 ? 4 : 3, item_id: id, item_count: 1, price_id: 1001, price_count: 20, one_buy_count: 3,
    }));
    const goods = [11, 14, 15, 16].map(id => ({ id: 100 + id, item_id: id, item_count: 1, unlocked: true, price: 20 }));
    const h = {
        config, goods, calls: [], writes: [],
        owned: [{ skin_id: 12, slot_type: 2 }, { skin_id: 13, slot_type: 1 }],
        equipped: [{ skin_id: 13, slot_type: 1 }],
        dogs: [], bag: [{ id: 1001, count: 120 }], now: 500,
    };

    // 仅使用合成商品，真实 protobuf 编解码；所有游戏网关请求都被下方替身接收。
    mock('utils/proto', { types });
    mock('utils/utils', { toNum: v => Number(v) || 0, toLong: Number, getServerTimeSec: () => h.now });
    mock('config/gameConfig', {
        getItemById: id => items.find(item => item.id === id),
        getItemImageById: id => '/item/' + id,
        getItemsByType: type => items.filter(item => item.type === type),
        getShopGoodsById: id => config.find(item => item.id === id),
    });
    mock('services/mall', {});
    mock('services/mystery-shop', {});
    mock('services/pets', { getPetInfo: async () => {
        if (h.petError) throw new Error('图鉴未返回');
        return { dogs: h.dogs };
    } });
    mock('services/warehouse', {
        getBag: async opts => {
            if (h.bagError) throw new Error('背包不可用');
            if (opts?.fresh && h.freshBag) return h.freshBag;
            return h.bag;
        },
        getBagItems: bag => bag,
        isItemLocked: item => !!item.locked,
    });
    mock('utils/network', { sendMsgAsync: async (service, method, bytes) => {
        const name = method === 'Equip' ? 'EquipSkin' : method;
        const request = types[name + 'Request'];
        const params = request.toObject(request.decode(bytes), { longs: Number });
        h.calls.push(method);
        if (h.fail === method) throw new Error('读取失败');
        let reply;
        if (service === 'gamepb.skinpb.SkinService') {
            if (method === 'SkinsOwned') reply = { skins: h.owned };
            if (method === 'SkinsEquipped') reply = { skins: h.equipped };
            if (method === 'Equip') {
                h.writes.push(params);
                if (!h.ignoreEquip) h.equipped = [params];
                return { body: Buffer.alloc(0) };
            }
        } else if (service === 'gamepb.shoppb.ShopService') {
            if (method === 'ShopInfo') {
                if (h.refreshFailureAfter && h.writes.length >= h.refreshFailureAfter) throw new Error('商品刷新失败');
                reply = { goods_list: goods.filter(g => config.find(c => c.id === g.id).shop_id === params.shop_id) };
            }
            if (method === 'BuyGoods') {
                h.writes.push(params);
                const entry = goods.find(g => g.id === params.goods_id);
                entry.bought_num = (entry.bought_num || 0) + params.num;
                reply = {
                    goods: entry,
                    get_items: h.emptyReward ? [] : [{ id: entry.item_id, count: params.num * (entry.item_count || 1) }],
                    cost_items: [{ id: h.costId || 1001, count: params.num * params.price }],
                };
            }
        }
        assert.ok(reply, service + '.' + method);
        const type = types[name + 'Reply'];
        return { body: type.encode(type.fromObject(reply)).finish() };
    } });
    for (const name of ['services/farm/api', 'services/style-shop', 'services/commerce']) mock(name);
    h.service = require('../dist/services/commerce');
    return h;
}

test('在售与活动来源分开，图鉴附带槽位、已装备状态，宠物时装品质不作为活动名', async t => {
    const h = harness(t);
    const scene = await h.service.getStyleShop('scene');
    assert.deepEqual(scene.goods.map(v => v.id), [111]);
    assert.equal(scene.goods[0].rarityColor, '#c0ffee');
    assert.equal(scene.goods[0].maxCount, 1);
    assert.deepEqual(scene.activity.map(v => [v.name, v.source, v.owned]), [['路灯', '夜市', true]]);
    assert.deepEqual(scene.owned.map(v => [v.skinId, v.slotType, v.equipped]), [[12, 2, false], [13, 1, true]]);
    h.dogs = [{ id: 15, owned: true, active: true }];
    h.goods[3].bought_num = 1;
    const pet = await h.service.getStyleShop('pet');
    assert.deepEqual(pet.activity.map(v => [v.itemId, v.source]), [[17, '萌宠活动']]);
    assert.equal(pet.goods[0].purchaseStatus, 'owned');
    assert.equal(pet.goods[1].maxCount, 3);
    assert.equal(pet.goods[1].owned, false);
    assert.deepEqual(h.writes, []);
});

test('商店读失败时保留自有装扮和活动来源；写前商品或余额不能复核则禁止购买', async t => {
    const h = harness(t);
    const buy = () => h.service.purchaseStyleGoods('scene', 111, 1, offer(1001, 20, 11));
    h.fail = 'ShopInfo';
    const partial = await h.service.getStyleShop('scene');
    assert.match(partial.warning, /在售/);
    assert.deepEqual(partial.goods, []);
    assert.deepEqual(partial.currencies, []);
    assert.deepEqual(partial.owned.map(v => v.skinId), [12, 13]);
    assert.ok(partial.activity.some(item => item.source === '夜市'));
    await assert.rejects(buy(), /读取失败/);
    h.fail = null;
    h.bagError = true;
    const noBalance = await h.service.getStyleShop('scene');
    assert.equal(noBalance.goods[0].purchasable, false);
    assert.equal(noBalance.goods[0].price.balance, null);
    await assert.rejects(buy(), /余额/);
    assert.deepEqual(h.writes, []);
});

test('换装验证自有槽位，空回包以实际装备为准，已装备不重复写入', async t => {
    const h = harness(t);
    await assert.rejects(h.service.equipStyleSkin(11, 1), /尚未拥有/);
    await assert.rejects(h.service.equipStyleSkin(12, 1), /槽位/);
    assert.equal((await h.service.equipStyleSkin(13, 1)).skipped, true);
    assert.equal(h.writes.length, 0);
    assert.deepEqual(await h.service.equipStyleSkin(12, 2), { equipped: [{ skinId: 12, slotType: 2 }] });
    h.ignoreEquip = true;
    await assert.rejects(h.service.equipStyleSkin(13, 1), /未确认/);
    assert.deepEqual(h.writes, [{ skin_id: 12, slot_type: 2 }, { skin_id: 13, slot_type: 1 }]);
});

test('两个购买入口均保护已有装扮，宠物图鉴缺失不影响购买食物', async t => {
    const h = harness(t);
    h.owned.push({ skin_id: 11, slot_type: 1 });
    await assert.rejects(h.service.purchaseProps(111, 1, offer(1001, 20, 11)), /已拥有/);
    await assert.rejects(h.service.purchaseStyleGoods('scene', 111, 1, offer(1001, 20, 11)), /已拥有/);
    h.dogs = [{ id: 15, activatable: true }];
    await assert.rejects(h.service.purchaseStyleGoods('pet', 115, 1, offer(1001, 20, 15)), /宠物卡/);
    h.petError = true;
    const pet = await h.service.getStyleShop('pet');
    assert.ok(pet.warning);
    assert.deepEqual(pet.goods.map(v => v.purchasable), [false, true]);
    h.fail = 'SkinsOwned';
    assert.equal((await h.service.getStyleShop('scene')).goods[0].purchasable, false);
    assert.deepEqual(h.writes, []);
});

test('不同商店、过期、报价不匹配、未解锁、限量或可用余额不足均不发起购买', async t => {
    const h = harness(t);
    const buy = (count, expected = offer(1001, 20, 16)) => h.service.purchaseStyleGoods('pet', 116, count, expected);
    await assert.rejects(h.service.purchaseStyleGoods('bad', 116, 1, offer(1001, 20, 16)), { code: 'INVALID_STYLE_KIND' });
    await assert.rejects(h.service.purchaseStyleGoods('scene', 114, 1, offer(1001, 20, 14)), { code: 'GOODS_UNAVAILABLE' });
    await assert.rejects(h.service.purchaseStyleGoods('scene', 115, 1, offer(1001, 20, 15)), { code: 'GOODS_UNAVAILABLE' });
    await assert.rejects(h.service.purchaseStyleGoods('scene', 111, 2, offer(1001, 20, 11)), { code: 'PURCHASE_LIMIT_EXCEEDED' });
    for (const invalid of [null, [1], 1.5, 0, -1]) await assert.rejects(buy(invalid), { code: 'INVALID_PURCHASE_COUNT' });
    for (const stale of [null, offer(1001, 19, 16), offer(1002, 20, 16), offer(1001, 20, 15), offer(1001, 20, 16, 2)]) {
        await assert.rejects(buy(1, stale), { code: 'SHOP_OFFER_CHANGED' });
    }
    await assert.rejects(buy(4), { code: 'PURCHASE_LIMIT_EXCEEDED' });
    const food = h.goods[3];
    food.end_time = h.now;
    await assert.rejects(buy(1), { code: 'GOODS_UNAVAILABLE' });
    food.end_time = 0;
    food.unlocked = false;
    await assert.rejects(buy(1), { code: 'GOODS_UNAVAILABLE' });
    Object.assign(food, { unlocked: true, limit_count: 2, bought_num: 1 });
    await assert.rejects(buy(2), { code: 'PURCHASE_LIMIT_EXCEEDED' });
    h.freshBag = [{ id: 1001, count: 19 }, { id: 1001, count: 100, locked: true }];
    await assert.rejects(buy(1), { code: 'INSUFFICIENT_BALANCE' });
    food.item_id = 15;
    await assert.rejects(buy(1), { code: 'GOODS_UNAVAILABLE' });
    assert.deepEqual(h.writes, []);
});

test('宠物购买启用 auto_add，仅按确认数量购买；旧道具与场景不改变购买协议', async t => {
    const h = harness(t);
    h.emptyReward = true;
    const result = await h.service.purchaseStyleGoods('pet', 116, 2, offer(1001, 20, 16));
    assert.equal(result.catalog.kind, 'pet');
    assert.equal(result.purchase.rewards[0].count, 2);
    h.emptyReward = false;
    const scene = h.goods[0];
    delete scene.item_count;
    Object.assign(scene, { discount_start_time: 490, discount_end_time: 510 });
    const current = await h.service.purchaseStyleGoods('scene', 111, 1, offer(1001, 0, 11));
    assert.equal(current.catalog.goods[0].purchaseStatus, 'owned');
    const old = await h.service.purchaseProps(114, 1, offer(1001, 20, 14));
    assert.deepEqual(old.catalog.goods.map(g => g.id), [111, 114]);
    assert.deepEqual(h.writes, [
        { goods_id: 116, num: 2, price: 20, auto_add: true },
        { goods_id: 111, num: 1, price: 0 },
        { goods_id: 114, num: 1, price: 20 },
    ]);
});

test('单账号串行复核，重复购买唯一商品只执行一次，回执和回读失败不重发', async t => {
    const h = harness(t);
    const buy = () => h.service.purchaseStyleGoods('pet', 115, 1, offer(1001, 20, 15));
    const results = await Promise.allSettled([buy(), buy()]);
    assert.deepEqual(results.map(v => v.status), ['fulfilled', 'rejected']);
    assert.equal(h.writes.length, 1);
    h.costId = 1002;
    await assert.rejects(h.service.purchaseStyleGoods('pet', 116, 1, offer(1001, 20, 16)), { code: 'SHOP_RESULT_UNCONFIRMED' });
    h.costId = 1001;
    h.refreshFailureAfter = h.writes.length + 1;
    const result = await h.service.purchaseStyleGoods('pet', 116, 1, offer(1001, 20, 16));
    assert.equal(result.refreshRequired, true);
    assert.equal(result.catalog, null);
    assert.equal(h.writes.length, 3);
});

test('租户的商城查询、购买和换装只发往当前自有账号，忽略请求体中的账号覆盖', async () => {
    const calls = [];
    const routes = new Map();
    const provider = createDataProvider({
        store: {}, workers: {},
        getAccounts: () => ({ accounts: [{ id: 'a', ownerId: 'alice' }, { id: 'b', ownerId: 'bob' }] }),
        callWorkerApi: async (...args) => { calls.push(args); },
    });
    const on = (url, handler) => routes.set(url, handler);
    mountCommerceRoutes({ get: on, post: on }, { provider });
    const expectedOffer = offer(1001, 20, 16);
    const body = { kind: 'pet', goodsId: 116, count: 2, expectedOffer, skinId: 12, slotType: 2, accountId: 'b' };
    for (const path of ['', '/purchase', '/equip']) {
        const handler = routes.get('/api/style-shop' + path);
        for (const id of ['b', '', 'a']) {
            const req = { auth: { user: { id: 'alice', role: 'tenant' } }, headers: { 'x-account-id': id }, body, query: { kind: 'scene' } };
            const res = { status() { return this; }, json(data) { this.body = data; } };
            await handler(req, res);
            assert.equal(res.body.ok, id === 'a');
        }
    }
    assert.deepEqual(calls, [
        ['a', 'getStyleShop', 'scene'],
        ['a', 'purchaseStyleGoods', 'pet', 116, 2, expectedOffer],
        ['a', 'equipStyleSkin', 12, 2],
    ]);
});
