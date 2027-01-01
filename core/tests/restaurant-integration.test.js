const test = require('node:test');
const assert = require('node:assert/strict');
const { getRestaurantFile } = require('../dist/config/runtime-paths');

test('餐厅额度、招聘授权、待核对操作按租户、账号代次、角色分开保存', t => {
    const keys = ['FARM_OWNER_ID', 'FARM_ACCOUNT_ID', 'FARM_ACCOUNT_CREATED_AT'];
    const saved = keys.map(key => process.env[key]);
    t.after(() => keys.forEach((key, i) => {
        if (saved[i] === undefined) delete process.env[key];
        else process.env[key] = saved[i];
    }));
    const path = (owner, id, createdAt, gid, kind = 'auto') => {
        keys.forEach((key, i) => { process.env[key] = [owner, id, createdAt][i]; });
        return getRestaurantFile(kind, gid);
    };
    const base = path('a','11','1','33');
    assert.equal(base, path('a','11','1','33'));
    assert.equal(new Set([base, path('b','11','1','33'), path('a','12','1','33'),
        path('a','11','2','33'), path('a','11','1','34'),
        path('a','11','1','33','budget'), path('a','11','1','33','staff')]).size, 7);
    assert.throws(() => path('a','','1','33'), /账号/);
});

test('餐厅各动作的请求与响应均注册到当前项目的协议表', async () => {
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();
    const { ROUTES } = require('../dist/services/restaurant/transport');
    for (const [action, [, , request, response]] of Object.entries(ROUTES)) {
        assert.ok(types[request]?.encode, action + ' request ' + request);
        assert.ok(types[response]?.decode, action + ' response ' + response);
    }
});
