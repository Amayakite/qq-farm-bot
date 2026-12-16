const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function sandbox(file, deps) {
    const module = { exports: {} };
    vm.runInNewContext(readFileSync(join(__dirname, '../dist/services/ranch', file + '.js'), 'utf8'), {
        module, exports: module.exports,
        require(key) {
            assert.ok(Object.hasOwn(deps, key), key);
            return deps[key];
        },
    });
    return module.exports;
}

const limit = (bought_count, limit_count = 1) => ({ limit_type: 1, bought_count, limit_count });
const gift = (goods_id = 2013, props = {}) => ({
    goods_id, is_available: true, is_free: true, price: { count: 0 },
    reward_items: [{ id: 80021, count: goods_id === 2001 ? 1 : 5 }], purchase_limit: limit(0), ...props,
});

function setup(pages, delivery) {
    const purchases = [];
    const logs = [];
    let queries = 0;
    const transport = {
        inScene: fn => fn(), isUnlocked: () => true,
        async rpc(route, body, write) {
            if (route === 'canShop') {
                assert.equal(body.slot_type, 6);
                assert.equal(body.global_scene_id, 2);
                return { goods_list: pages[Math.min(queries++, pages.length - 1)] };
            }
            assert.equal(route, 'buyCan');
            assert.equal(write, true);
            assert.equal(body.count, 1);
            purchases.push(body.goods_id);
            return delivery;
        },
    };
    const common = { './transport': transport, './daily-share': { getState: () => ({ dateKey: '2026-12-16' }) } };
    const service = sandbox('daily-benefit', {
        ...common,
        './model': {
            quantity: n => String(n ?? 0), itemDto: item => ({ ...item, name: '罐头' }),
            signature: items => items.map(row => row.id + '/' + row.count).join(),
            error: (code, message) => Object.assign(new Error(message), { code }),
        },
        './operation-state': { forCurrentAccount: () => ({ withLock: fn => fn(), spend: (plan, fn) => {
            assert.equal(plan.costs.length, 0);
            return fn();
        } }) },
    });
    const daily = sandbox('daily', {
        ...common, './daily-benefit': service, './actions': {}, '../../models/store': {},
        '../../utils/utils': { log: (_label, _message, info) => logs.push(info.result) },
    });
    return { service, purchases, daily, logs, queries: () => queries, view: () => daily.getOverview(true).gifts[0] };
}

for (const id of [2001, 2013, 2099]) {
    test('牧场每日福利只提交本次可领的商品 ' + id, async () => {
        const current = gift(id);
        const h = setup([[gift(2020, { is_available: false }), gift(2021, { purchase_limit: limit(1) }), current]], {
            ...current, success: true, purchase_limit: limit(1),
        });
        await h.daily.claimBenefit();
        assert.deepEqual(h.purchases, [String(id)]);
        assert.equal(h.queries(), 1);
        assert.equal(h.service.getCachedState().rewards[0].count, id === 2001 ? 1 : 5);
        assert.equal(h.view().doneToday, true);
        assert.deepEqual(h.logs, ['ok']);
    });
}

test('非免费、付费、广告、分享专属、周限购、奖励空、异常价格和已拥有不购买，不假报完成', async () => {
    const h = setup([[{ is_free: false }, { price: { count: 5 } }, { ad_only: true }, { share: { share_only: true } },
        { purchase_limit: { ...limit(0), limit_type: 2 } }, { reward_items: [] }, { price: { count: 'unknown' } },
        { is_owned: true }, { goods_id: null }, { price: null }].map((props, index) => gift(index + 1, props))]);
    await h.daily.claimBenefit();
    assert.deepEqual(h.purchases, []);
    assert.equal(h.view().doneToday, false);
    assert.equal(h.view().result, 'unavailable');
    assert.ok(h.daily.getBenefitRoutineState().nextCheckAt > Date.now());
});

test('未下发时保留复查，无变更只记录一次，已购满无奖励时可核对', async () => {
    const h = setup([[], [], [gift(2013, { purchase_limit: limit('2', '2'), is_owned: true, reward_items: [] })]]);
    await h.daily.claimBenefit();
    await h.daily.claimBenefit();
    assert.deepEqual(h.logs, ['skipped']);
    assert.equal(h.view().doneToday, false);
    await h.daily.claimBenefit();
    assert.equal(h.view().doneToday, true);
    assert.equal(h.view().lastError, '');
    assert.deepEqual(h.purchases, []);
});

test('部分回执只查询同一商品的实际计数，剩余福利另行复查，不重放', async () => {
    const h = setup([[gift(2013, { purchase_limit: limit(1, 3) })], [gift(2001), gift(2013, { purchase_limit: limit(2, 3) })]],
        { success: true, goods_id: 2013 });
    await h.daily.claimBenefit();
    assert.equal(h.queries(), 2);
    assert.deepEqual(h.purchases, ['2013']);
    assert.deepEqual(h.logs, ['ok']);
    assert.equal(h.view().doneToday, false);
    assert.ok(h.daily.getBenefitRoutineState().nextCheckAt > Date.now());
    assert.equal(h.service.getCachedState().boughtCount, '2');
});

test('另一个商品已领、计数未增加或回执冲突不能算作领取成功，当天不再自动发起', async () => {
    for (const reply of [{}, { goods_id: 2001, success: true }, { goods_id: 2013, reward_items: [{ id: 8, count: 9 }] }]) {
        const h = setup([[gift()], [gift(2001, { purchase_limit: limit(1) }), gift()]], reply);
        await h.daily.claimBenefit();
        assert.deepEqual(h.purchases, ['2013']);
        assert.equal(h.view().doneToday, false);
        assert.equal(h.view().result, 'error');
        assert.equal(h.daily.getBenefitRoutineState().doneToday, true);
    }
});
