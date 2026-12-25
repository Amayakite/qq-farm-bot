const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

function harness() {
    const clock = { now: 1000000, day: '1', reads: 0, items: [], writes: [], enabled: true };
    const type = { create: row => row, encode: row => ({ finish: () => row }), decode: row => row };
    const dependencies = {
        '../utils/network': {
            sendMsgAsync: async (_service, method, body) => {
                if (method === 'Bag') {
                    clock.reads++;
                    if (clock.reads === clock.disableAfter) clock.enabled = false;
                    return { body: { items: clock.items } };
                }
                assert.equal(method, 'Use');
                clock.writes.push(body.item.uid);
                return { body: { items: [] } };
            },
        },
        '../utils/proto': { types: { BagRequest: type, BagReply: type, UseRequest: type, UseReply: type } },
        '../utils/utils': { toNum: Number, toLong: Number, log() {}, logWarn() {}, getSystemDateKey: () => clock.day },
    };
    const module = { exports: {} };
    const filename = require.resolve('../dist/services/warehouse');
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports,
        Date: class extends Date { static now() { return clock.now; } },
        require: key => dependencies[key] || {},
    }, { filename });
    clock.run = () => module.exports.openCompanionGiftPacksSilently(() => clock.enabled);
    return clock;
}

test('空背包检查有冷却，同气连枝礼包按账号和日期独立打开，跳过锁定物品', async () => {
    const a = harness();
    const b = harness();
    await a.run();
    await a.run();
    assert.equal(a.reads, 1);
    a.items = b.items = [
        { id: 101351, uid: 1, count: 2 },
        { id: 101351, uid: 2, count: 3, locked: true },
        { id: 300001, uid: 3, count: 1 },
    ];
    assert.equal(await b.run(), 2);
    assert.equal(await a.run(), 0);
    a.now += 300000;
    assert.equal(await a.run(), 2);
    assert.deepEqual(a.writes, [1]);
    a.now += 300000;
    assert.equal(await a.run(), 0);
    a.day = '2';
    assert.equal(await a.run(), 2);
});

test('开箱前关闭功能，不再写入', async () => {
    const clock = harness();
    clock.items = [{ id: 101351, uid: 1, count: 2 }];
    clock.disableAfter = 2;
    assert.equal(await clock.run(), 0);
    assert.equal(clock.reads, 2);
    assert.deepEqual(clock.writes, []);
});
