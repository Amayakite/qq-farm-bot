const assert = require('node:assert/strict');
const test = require('node:test');
const { createPanelReads } = require('../dist/services/panel-reads');

test('panel reads coalesce in one worker and never reuse data across workers or after completion', async () => {
    const one = createPanelReads(1);
    const two = createPanelReads(1);
    let finish;
    const pending = one('bag', () => new Promise(resolve => { finish = resolve; }));
    assert.equal(one('bag', assert.fail), pending);
    assert.equal(await two('bag', async () => 2), 2);
    finish(1);
    assert.equal(await pending, 1);
    assert.equal(await one('bag', async () => 3), 3);
});

test('panel reads bound the queue, skip expired requests and release capacity on errors', async () => {
    const read = createPanelReads(1, 1, 20);
    let fail;
    const active = read('a', () => new Promise((_, reject) => { fail = reject; }));
    const queued = read('b', assert.fail);
    await assert.rejects(read('c', assert.fail), /队列已满/);
    await assert.rejects(queued, /超时/);
    const next = read('b', async () => 'ready');
    fail(new Error('offline'));
    await assert.rejects(active, /offline/);
    assert.equal(await next, 'ready');
});
