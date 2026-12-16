const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const source = readFileSync(require.resolve('../dist/services/mall.js'), 'utf8');

const reward = { id: 108, count: 5 };
function gift(id, props = {}) {
    return { goods_id: id, is_free: true, is_available: true, price: { count: 0 }, reward_items: [reward], ...props };
}
function setup(goods, issue) {
    let day = '2026-12-16';
    const calls = [];
    const codec = { create: v => v, encode: v => ({ finish: () => v }), decode: v => v };
    const imports = {
        'node:buffer': { Buffer },
        '../utils/proto': { types: new Proxy({}, { get: () => codec }) },
        '../utils/utils': { getSystemDateKey: () => day, log: () => {}, toNum: value => Number(value || 0) },
        '../utils/network': {
            async sendMsgAsync(_service, method, data) {
                if (method === 'GetMallListBySlotType') return { body: { goods_list: goods } };
                calls.push(data.goods_id);
                return { body: await issue(data.goods_id) };
            },
        },
    };
    const module = { exports: {} };
    vm.runInNewContext(source, { module, exports: module.exports, require: key => imports[key] });
    return { ...module.exports, calls, nextDay: () => { day = '2026-12-17'; } };
}

test('农场免费礼包按报价和奖励确认，忽略广告、分享、收费、已拥有、限购已满和重复商品', async () => {
    const h = setup([gift(1), gift(1), gift(2, { ad_only: true }), gift(3, { price: { count: 1 } }),
        gift(4, { share: { share_only: true } }), gift(5, { is_owned: true }), gift(6, { is_free: false }),
        gift(7, { purchase_limit: { bought_count: 1, limit_count: 1 } }), gift(8, { price: null })],
    () => ({ success: true, reward_items: [reward] }));
    assert.equal(await h.buyFreeGifts(true), 1);
    assert.equal(await h.buyFreeGifts(true), 0);
    assert.deepEqual(h.calls, [1]);
    assert.equal(h.getFreeGiftDailyState().doneToday, true);
    h.nextDay();
    assert.equal(await h.buyFreeGifts(), 1);
    assert.deepEqual(h.calls, [1, 1]);
});

test('成功、错商品、错奖励、空回包和超时混合时报告部分领取，禁止自动补购', async () => {
    const h = setup([1, 2, 3, 4, 5].map(id => gift(id)), id => {
        if (id === 1) return { success: true, goods_id: 1, purchase_limit: { bought_count: 1 } };
        if (id === 2) return { success: true, goods_id: 3, reward_items: [reward] };
        if (id === 3) return { success: true, goods_id: 3, reward_items: [{ id: 123, count: 1 }] };
        if (id === 4) return {};
        throw new Error('timeout');
    });
    assert.equal(await h.buyFreeGifts(), 1);
    assert.equal(await h.buyFreeGifts(true), 0);
    assert.deepEqual(h.calls, [1, 2, 3, 4, 5]);
    const state = h.getFreeGiftDailyState();
    assert.equal(state.doneToday, false);
    assert.equal(state.result, 'partial');
    assert.equal(state.nextCheckAt, 0);
    assert.match(state.lastError, /4 份/);
});

test('农场列表暂缺时只安排延后读取，不能报告今日已经完成', async () => {
    const h = setup([], () => { throw new Error('unexpected') });
    await h.buyFreeGifts();
    assert.deepEqual(h.calls, []);
    const state = h.getFreeGiftDailyState();
    assert.equal(state.doneToday, false);
    assert.equal(state.result, 'unavailable');
    assert.ok(state.nextCheckAt > Date.now());
});
