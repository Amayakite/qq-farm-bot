const test = require('node:test');
const assert = require('node:assert/strict');
const stats = require('../dist/services/stats');

test('balance snapshots ignore absent fields and disconnects, are bounded and reset on login', () => {
    stats.initStats(100, 0, 5);
    const read = (data, online = true) => stats.getStats({}, data, online, {}).balanceChanges;
    assert.deepEqual(read({ gold: 0 }, false), []);
    assert.equal(read({ gold: 70 })[0].delta, -30);
    assert.equal(read({ coupon: 7 })[0].delta, 2);
    for (let gold = 1; gold < 30; gold++) read({ gold });
    assert.equal(read({}).length, 20);
    stats.initStats(12, 0, 0);
    assert.deepEqual(read({ gold: 12 }), []);
});
