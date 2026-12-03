const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');

test('gift-code batch checks every account before making any game request', async () => {
    const filename = require.resolve('../dist/controllers/admin/giftcode-routes');
    const module = { exports: {} };
    const calls = [];
    const middleware = {
        createAuthRequired: () => (_req, _res, next) => next(),
        getAccId: () => '1',
        resolveAccId: (_ctx, id, auth) => auth.user.id === 'tenant-a' && id === '1' ? '1' : '',
        handleApiError: (_res, error) => { throw error; },
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, require: name => name === './middleware' ? middleware : require(name),
        setTimeout,
    }, { filename });
    let handler;
    module.exports.mountGiftCodeRoutes({ post(_path, _auth, fn) { handler = fn; } }, {
        provider: { async redeemGiftCode(id) { calls.push(id); return { code: 'example' }; } },
    });
    async function request(ids) {
        const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
        await handler({ body: { code: 'example', accountIds: ids }, headers: {}, auth: { user: { id: 'tenant-a' } } }, response);
        return response;
    }
    assert.equal((await request(['1', '2'])).statusCode, 404);
    assert.deepEqual(calls, []);
    assert.equal((await request(['1'])).statusCode, 200);
    assert.deepEqual(calls, ['1']);
});
