const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { createRequire } = require('node:module');
const { WxLoginService } = require('../dist/services/wx-login/service');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const { getChannel } = require('../dist/services/wx-login/channels/registry');
const { loginBufferValue, parseTokenResponse } = require('../dist/services/wx-login/channels/credentials');

const wx = new WxLoginService();
const json = value => Response.json(value);
const qrSession = () => ({ cookies: new Map(), uuid: 'test' });

test('微信二维码地址后附加的查询参数不会混入轮询 ID', async t => {
    const calls = [];
    t.mock.method(global, 'fetch', async url => {
        calls.push(String(url));
        if (calls.length === 1) return new Response('<img src="/connect/qrcode/sample-id?t=1&amp;size=256">');
        return new Response('fixture');
    });
    const { session } = await wx.createQrSession('gameassist');
    assert.equal(session.uuid, 'sample-id');
    assert.equal(new URL(calls[1]).pathname, '/connect/qrcode/sample-id');
    wx.destroy(session);
});

test('微信轮询兼容单双引号、字符串状态和 JSON，非确认状态不消费授权码', async t => {
    let reply;
    t.mock.method(global, 'fetch', async () => new Response(reply));
    for (const [body, expected] of [
        ['window.wx_errcode=408;', 'waiting'],
        ['window.wx_errcode = "404";', 'scanned'],
        ['{"wx_errcode":402}', 'expired'],
        ["window.wx_errcode='403';window.wx_code='ignore';", 'cancelled'],
        ["window.wx_errcode=405;window.wx_code='example';", 'authorized'],
        ['window.wx_errcode = 405; window.wx_code = "example";', 'authorized'],
        ['{"wx_errcode":"405","wx_code":"example"}', 'authorized'],
    ]) {
        const session = qrSession();
        reply = body;
        assert.equal(await wx.poll(session), expected);
        assert.equal(session.oauthCode, expected === 'authorized' ? 'example' : undefined);
    }
});

test('微信轮询拒绝伪前缀、不明状态、冲突状态和缺少有效授权码的确认', async t => {
    let reply;
    t.mock.method(global, 'fetch', async () => new Response(reply));
    for (const body of [
        "other_wx_errcode=405; wx_code='bad';", "wx_errcode=405error;wx_code='bad';",
        "wx_errcode=405;wx_errcode=403;wx_code='bad';", "wx_errcode=405;wx_code='  ';",
        '{"wx_errcode":"405","wx_code":{}}', 'wx_errcode=405;', 'wx_errcode=999;',
    ]) {
        reply = body;
        const session = qrSession();
        await assert.rejects(wx.poll(session));
        assert.equal(session.oauthCode, undefined);
    }
});

test('旧账号续期兼容字符串业务码、嵌套 JSON 与混用驼峰和下划线的票据', async t => {
    const saved = { openid: 'same', refreshToken: 'before', accessToken: 'old', loginBuffer: 'cached' };
    let persisted;
    t.mock.method(global, 'fetch', async url => {
        if (String(url).includes('refresh_token')) {
            return json({ code: '0', userInfo: JSON.stringify({ open_id: 'same', access_token: 'after', refreshToken: 'new' }) });
        }
        assert.equal(persisted.refreshToken, 'new');
        return json({ code: '0', extInfo: { list_s: { loginBuffer: { value: 'buffer' } } } });
    });
    const fresh = await wx.refreshCredentials(saved, value => { persisted = value; });
    assert.equal(fresh.accessToken, 'after');
    assert.equal(fresh.loginBuffer, 'buffer');
    assert.equal(parseTokenResponse({ code: '0', user_info: '{"openId":"same","accessToken":"after"}' }).openid, 'same');
});

test('空的旧字段不遮挡新票据，多个字段内容矛盾时不选取其中任何一个', () => {
    const data = {
        ext_info: { list_s: { login_buffer: { value: [] } } },
        extInfo: { listS: { loginBuffer: { value: ['fixture'] } } },
    };
    assert.equal(loginBufferValue(data), 'fixture');
    data.ext_info.list_s.login_buffer.value.push('other');
    assert.equal(loginBufferValue(data), '');
});

test('续期成功标志不能用空值或布尔值代替，身份不一致时不落库', async t => {
    let reply;
    t.mock.method(global, 'fetch', async () => json(reply));
    for (const code of [null, '', false, 'invalid', '1', '0.0']) {
        reply = { code, userInfo: { accessToken: 'test' } };
        await assert.rejects(wx.refreshCredentials({ openid: 'a', refreshToken: 'before' }, assert.fail));
    }
    reply = { code: '0', user_info: JSON.stringify({ openid: 'other', accessToken: 'new' }) };
    await assert.rejects(wx.refreshCredentials({ openid: 'a', refreshToken: 'before' }, assert.fail), /身份/);
});

test('两个可续期渠道均可解析同一回调中的 user_info 变体，并验证宿主', async t => {
    const host = getChannel('appstore').hostAppId;
    const buffer = Buffer.concat([Buffer.from([26, host.length]), Buffer.from(host)]).toString('base64');
    t.mock.method(global, 'fetch', async url => {
        if (String(url).includes('_oauth')) {
            return json({ code: '0', user_info: JSON.stringify({ open_id: 'same', accessToken: 'test', refresh_token: 'next' }) });
        }
        if (String(url).includes('user_info')) return json({});
        return json({ code: '0', ext_info: { listS: { login_buffer: { value: [buffer] } } } });
    });
    for (const channel of ['gameassist', 'appstore']) {
        const session = { ...qrSession(), channel, state: '123', jar: new CookieJar(), oauthCode: 'sample' };
        await wx.confirm(session);
        assert.equal(session.hostAppId, host);
        assert.equal(session.openid, 'same');
        assert.equal(session.refreshToken, 'next');
    }
});

test('回调凭证身份冲突或权限名称只是子串时不换票', async t => {
    let count = 0;
    let reply;
    t.mock.method(global, 'fetch', async () => { count++; return json(reply); });
    for (const payload of [{ user_info: { openid: 'other' } }, { scope: 'not_snsapi_runtime_pcsdk' }, { state: 'other' }, { code: '-1' }]) {
        reply = { openid: 'test', access_token: 'seed', ...payload };
        await assert.rejects(getChannel('gameassist').exchange('sample', { state: '123', jar: new CookieJar() }));
    }
    assert.equal(count, 4);
});

test('带引号的 Cookie 字段、单个票据字符串和已编码的权限列表可用', async t => {
    const channel = getChannel('gameassist');
    const host = channel.hostAppId;
    const value = Buffer.concat([Buffer.from([26, host.length]), Buffer.from(host)]).toString('base64');
    t.mock.method(global, 'fetch', async url => {
        if (String(url).includes('_oauth')) {
            const headers = new Headers();
            headers.append('set-cookie', 'openId="same"; Path=/');
            headers.append('set-cookie', 'accessToken="fixture"; Path=/');
            headers.append('set-cookie', 'scope="snsapi_login%2Csnsapi_runtime_pcsdk"; Path=/');
            return new Response('{"state":123}', { headers });
        }
        return json({ code: '0', extInfo: { listS: { loginBuffer: { value } } } });
    });
    const result = await channel.exchange('sample', { state: '123', jar: new CookieJar() });
    assert.equal(result.openid, 'same');
    assert.equal(result.loginBuffer, value);
});

function qqClient(post) {
    const file = require.resolve('../dist/services/qq-login/service');
    const module = { exports: {} };
    const localRequire = createRequire(file);
    const mocks = {
        axios: { default: { get: async () => ({ data: {} }), post } },
        '../../models/store': { getLoginSettings: () => ({ qqQrLogin: true, napCatEndpoint: 'https://example.test', napCatSignature: 'fixture' }) },
    };
    runInNewContext(readFileSync(file, 'utf8'), { module, exports: module.exports, require: name => mocks[name] || localRequire(name) });
    return module.exports.createQqLoginClient();
}

test('QQ 任务兼容状态书写与字段命名差异，授权必须明确成功且属于原任务', async () => {
    let reply;
    const client = qqClient(async () => ({ status: 200, data: reply }));
    reply = { ok: 1, task: { id: 123, qrImage: 'image' } };
    assert.equal((await client.open()).taskId, '123');
    for (const [raw, normalized] of [[' Waiting-Scan ', 'waiting_scan'], ['pending', 'waiting_scan'], ['SCANNED', 'scanned'], ['canceled', 'cancelled']]) {
        reply = { ok: 'true', task: { task_id: 'sample', status: raw, qr_image: 'image' } };
        const result = await client.status('sample');
        assert.equal(result.status, normalized);
        assert.equal(result.qrImage, 'image');
    }
    reply = { ok: false, code: 'TASK_EXPIRED' };
    assert.equal((await client.status('sample')).status, 'expired');
    for (const task of [{ id: 'other', status: 'confirmed' }, { id: 'sample', status: 'unknown' }, { id: 'sample' }]) {
        reply = { ok: true, task };
        await assert.rejects(client.status('sample'));
    }
    for (const ok of [false, 'false', 0, '0', null, 'yes']) {
        reply = { ok, code: 'bad' };
        await assert.rejects(client.authorize('sample'));
    }
    reply = { ok: true, code: { value: 'bad' } };
    await assert.rejects(client.authorize('sample'));
    reply = { ok: true, code: 'bad', taskId: 'other' };
    await assert.rejects(client.authorize('sample'));
    reply = { ok: true, code: 'bad', status: 'failed' };
    await assert.rejects(client.authorize('sample'));
});

test('QQ 只将已知的繁忙响应交给排队处理，非成功 HTTP 状态不得换取授权', async () => {
    let reply = { status: 409, data: { ok: false, code: ' workflow_busy ' } };
    const client = qqClient(async (_url, _body, options) => {
        if (!options.validateStatus(reply.status)) throw Object.assign(new Error('HTTP error'), { response: reply });
        return reply;
    });
    await assert.rejects(client.open(), { code: 'WORKFLOW_BUSY' });
    reply = { status: 403, data: { ok: true, code: 'bad' } };
    await assert.rejects(client.authorize('sample'));
});

test('credential errors retain numeric codes without echoing upstream text', () => {
    const reply = parseTokenResponse({ code: '-101', msg: 'private', message: 'private' });
    assert.equal(reply.code, -101);
    assert.doesNotMatch(reply.message, /private/);
});
