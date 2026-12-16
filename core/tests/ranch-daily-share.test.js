const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

function load(file, imports, env) {
    const module = { exports: {} };
    const path = join(__dirname, '../dist/services', file + '.js');
    vm.runInNewContext(readFileSync(path, 'utf8'), {
        module, exports: module.exports, process: { env },
        require(key) {
            if (key === 'node:crypto' || key === 'node:path') return require(key);
            assert.ok(Object.hasOwn(imports, key), key);
            return imports[key];
        },
    });
    return module.exports;
}

const farm = load('share', { '../utils/network': {}, '../utils/proto': {}, '../utils/utils': {} }, {});
const already = () => Object.assign(new Error('分享奖励已经领取'), { code: 1009001 });
function setup(onRequest, state = {}) {
    const env = { FARM_ACCOUNT_ID: 'tenant-a' };
    const files = new Map();
    const calls = [];
    const data = { gid: 23, claimed: false, shareCount: '1', dateKey: '2026-12-16', ...state };
    function start() {
        return load('ranch/daily-share', {
            '../../config/runtime-paths': { getDataDir: () => '/mock' },
            '../json-db': {
                readJsonFile: path => files.get(path),
                writeJsonFileAtomic: (path, value, _, mode) => {
                    assert.equal(mode, 0o600);
                    files.set(path, { ...value });
                },
            },
            '../share': farm,
            '../../utils/network': {
                getUserState: () => ({ gid: data.gid }),
                getDailyShareInfo(id) {
                    assert.equal(id, 102);
                    return { claimed: data.claimed, shareCount: data.shareCount, dateKey: data.dateKey };
                },
                applyShareInfos(infos) { if (infos?.[102]?.is_claimed) data.claimed = true; },
            },
            './transport': { async rpc(route, body) {
                calls.push(route);
                if (body) assert.equal(body.share_id, 102);
                return onRequest(route, data);
            } },
            './model': {
                itemDto: v => v,
                signature: rows => rows.map(r => String(r.id) + ':' + r.count).join(),
                error: (code, message) => Object.assign(new Error(message), { code }),
            },
        }, env);
    }
    return { start, calls, files, data, env };
}

test('牧场领取接口 1009001 是已领取，重启后读到旧的未领取快照也不再次上报', async () => {
    const h = setup(() => { throw already(); });
    const result = await h.start().claim();
    assert.equal(result.skipped, true);
    assert.equal(result.rewards.length, 0);
    assert.equal(h.files.size, 1);
    assert.deepEqual([...h.files.values()], [{ dateKey: '2026-12-16' }]);
    assert.doesNotMatch([...h.files.keys()][0], /tenant-a/);
    h.data.shareCount = '0';
    const resumed = h.start();
    assert.equal(resumed.getState().claimed, true);
    assert.equal((await resumed.prepare()).canClaim, false);
    assert.equal((await resumed.claim()).skipped, true);
    assert.deepEqual(h.calls, ['claimShare']);
});

test('当日状态按面板账号、游戏角色和日期隔离，支持错误信息中的完整错误码', async () => {
    const h = setup(() => { throw new Error('gamepb.sharepb.ShareService.ClaimShareReward 错误: code=1009001 分享奖励已经领取'); });
    const service = h.start();
    await service.claim();
    h.env.FARM_ACCOUNT_ID = 'tenant-b';
    assert.equal(service.getState().claimed, false);
    h.env.FARM_ACCOUNT_ID = 'tenant-a';
    h.data.gid = 88;
    assert.equal(service.getState().claimed, false);
    h.data.gid = 23;
    assert.equal(service.getState().claimed, true);
    h.data.dateKey = '2026-12-17';
    assert.equal(service.getState().claimed, false);
});

test('分享上报报错、其他错误码与超时不能当作领取完成', async () => {
    for (const err of [new Error('code=10090010'), new Error('timeout'), Object.assign(new Error('拒绝'), { code: 1009002 })]) {
        const h = setup(() => { throw err; });
        await assert.rejects(h.start().claim(), err);
        assert.equal(h.files.size, 0);
    }
    const h = setup(() => { throw already(); }, { shareCount: '0' });
    await assert.rejects(h.start().claim(), { code: 1009001 });
    assert.deepEqual(h.calls, ['reportShare']);
    assert.equal(h.files.size, 0);
});

test('牧场已确认奖励保留实际数量，迟到的已领回执不污染新角色', async () => {
    const h = setup(() => ({ share_infos: { 102: { is_claimed: true } }, rewards: [{ id: 80021, count: 5 }] }));
    const result = await h.start().claim();
    assert.equal(result.skipped, false);
    assert.equal(result.rewards[0].count, 5);
    h.data.claimed = false;
    assert.equal(h.start().getState().claimed, true);
    const late = setup((_route, data) => {
        data.gid = 888;
        throw already();
    });
    const service = late.start();
    await service.claim();
    assert.equal(service.getState().claimed, false);
});
