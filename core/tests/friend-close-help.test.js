const assert = require('node:assert/strict');
const test = require('node:test');

test('密友等级和单独禁用权限决定候选名单，同一账号并发读取只发一次请求', async () => {
    const network = require('../dist/utils/network');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();
    let calls = 0;
    network.sendMsgAsync = async (_, method) => {
        assert.equal(method, 'GetCloseFriends');
        calls++;
        return { body: types.GetCloseFriendsReply.encode({ friends: [
            { gid: 11, relation_level: 3 },
            { gid: 12, relation_level: 4, privilege_setting: { disable_help_plant: true } },
            { gid: 13, relation_level: 5, privilege_setting: { disable_help_harvest: true } },
            { gid: 14, relation_level: 5, privilege_setting: { disable_help_harvest: true, disable_help_plant: true } },
        ] }).finish() };
    };
    const service = require('../dist/services/close-friend');
    const [view, allowed] = await Promise.all([service.ensureCloseFriendViewMap(), service.fetchHelpableCloseFriends()]);
    assert.equal(calls, 1);
    assert.equal(view.size, 4);
    assert.deepEqual([...allowed.keys()], [12, 13]);
    assert.equal(allowed.get(12).harvest, true);
    assert.equal(allowed.get(12).plant, false);
    assert.equal(allowed.get(13).harvest, false);
    assert.equal(allowed.get(13).plant, true);
});
