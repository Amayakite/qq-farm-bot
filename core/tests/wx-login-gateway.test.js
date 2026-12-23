const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

// Replace only the network boundary in this test process. Exercise the actual
// registration, timeout, retry, OAuth state and cancellation code together.
const sockets = [];
class FakeSocket extends EventEmitter {
    constructor(url) {
        super();
        assert.equal(new URL(url).protocol, 'wss:');
        this.terminations = 0;
        sockets.push(this);
    }
    ping(data, mask, callback) {
        assert.equal(mask, true);
        this.payload = data;
        callback();
    }
    terminate() {
        this.terminations++;
        this.emit('close');
    }
}

const wsPath = require.resolve('ws');
const real = require('ws');
try {
    require.cache[wsPath].exports = FakeSocket;
    require('../dist/services/wx-login/channels/ws');
} finally {
    require.cache[wsPath].exports = real;
}
const { appstoreChannel, registerAppStoreGuid } = require('../dist/services/wx-login/channels/appstore');
const { WxLoginService, channelFailureType } = require('../dist/services/wx-login/service');
const gatewayPong = Buffer.from('this is a pong from me');

test('应用宝固定 PONG 可出码，并发请求使用各自的连接、GUID 和二维码', async t => {
    const service = new WxLoginService();
    const states = [];
    t.mock.method(global, 'fetch', async url => {
        const parsed = new URL(url);
        if (parsed.pathname === '/connect/qrconnect') {
            const state = parsed.searchParams.get('state');
            states.push(state);
            return new Response('<img src="/connect/qrcode/' + state + '">');
        }
        return new Response(parsed.pathname.split('/').at(-1));
    });
    const first = service.createQrSession('appstore');
    const a = sockets.at(-1);
    const second = service.createQrSession('appstore');
    const b = sockets.at(-1);
    a.emit('pong', gatewayPong); // A frame before we have sent a ping is not an acknowledgement.
    a.emit('open');
    b.emit('open');
    const aGuid = JSON.parse(a.payload).guid;
    const bGuid = JSON.parse(b.payload).guid;
    assert.notEqual(aGuid, bGuid);
    b.emit('pong', gatewayPong);
    assert.equal((await second).qr.toString(), bGuid);
    assert.deepEqual(states, [bGuid]);
    assert.equal(a.terminations, 0);
    a.emit('pong', a.payload);
    assert.equal((await first).qr.toString(), aGuid);
    assert.deepEqual(states, [bGuid, aGuid]);
    assert.equal(a.terminations, 0);
    assert.equal(b.terminations, 0);
    service.destroy((await first).session);
    assert.equal(b.terminations, 0);
    service.destroy((await second).session);
    assert.equal(a.terminations, 1);
    assert.equal(b.terminations, 1);
});

test('已知网关应答忽略前后空白和大小写', async () => {
    const pending = registerAppStoreGuid('test');
    const socket = sockets.at(-1);
    socket.emit('open');
    socket.emit('pong', Buffer.from(' This is a PONG from me\r\n'));
    await pending;
    assert.equal(socket.terminations, 1);
});

test('拒绝未知应答，普通消息不能当作 PONG，失败后不复用连接', async () => {
    const pending = appstoreChannel.buildOAuth();
    const socket = sockets.at(-1);
    socket.emit('open');
    socket.emit('message', gatewayPong);
    socket.emit('pong', Buffer.from('unrecognized'));
    await assert.rejects(pending, error => channelFailureType(error, 'qr') === 'wx_guid_unexpected_pong');
    assert.equal(socket.terminations, 1);
    assert.equal(sockets.at(-1), socket);
});

test('网络中断只重试一次，旧连接的迟到应答不能完成新请求', async () => {
    const count = sockets.length;
    const pending = appstoreChannel.buildOAuth();
    const first = sockets.at(-1);
    first.emit('open');
    first.emit('close');
    await new Promise(resolve => setImmediate(resolve));
    const next = sockets.at(-1);
    next.emit('open');
    assert.notEqual(JSON.parse(first.payload).guid, JSON.parse(next.payload).guid);
    first.emit('pong', gatewayPong);
    next.emit('error', new Error('private diagnostics'));
    await assert.rejects(pending, error => !error.message.includes('private') && error.reason === 'connection');
    assert.equal(sockets.length, count + 2);
    assert.equal(next.terminations, 1);
});

test('握手超时或等待 PONG 时取消会立即释放连接', async () => {
    const pending = registerAppStoreGuid('example', 20);
    const waiting = sockets.at(-1);
    await assert.rejects(pending, { reason: 'timeout' });
    assert.equal(waiting.terminations, 1);
    const controller = new AbortController();
    const cancelled = appstoreChannel.buildOAuth(controller.signal);
    const opened = sockets.at(-1);
    opened.emit('open');
    controller.abort();
    await assert.rejects(cancelled, { reason: 'cancelled' });
    assert.equal(opened.terminations, 1);
    assert.equal(sockets.at(-1), opened);
});
