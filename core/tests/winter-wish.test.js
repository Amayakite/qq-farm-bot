const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');
const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/activitypb.proto'), { keepCase: true });
const type = name => root.lookupType('gamepb.activitypb.' + name);
const encode = (name, value) => type(name).encode(type(name).fromObject(value)).finish();
const mock = (name, exports) => {
    const id = require.resolve('../dist/' + name);
    require.cache[id] = { id, filename: id, loaded: true, exports };
};

test('winter wish uses current account balances and refuses changed prices before writes', async () => {
    mock('utils/proto', { types: { GetGroupRequest: type('GetGroupRequest'), GetGroupReply: type('GetGroupReply'), AutumnOperateRequest: type('AutumnOperateRequest'), ActivityOperateReply: type('ActivityOperateReply') } });
    mock('utils/utils', { getServerTimeSec: () => 1000 });
    mock('config/gameConfig', { getItemById: () => null, getItemImageById: () => '' });
    mock('config/runtime-paths', { getResourcePath: (...parts) => path.join(__dirname, '../src', ...parts) });
    let tickets = 9;
    mock('services/warehouse', { getBag: async () => [{ id: 1056, count: tickets }, { id: 1055, count: 200 }], getBagItems: rows => rows });
    const writes = [];
    mock('utils/network', { sendMsgAsync: async (_, method, body) => {
        if (method === 'GetGroup') {
            return { body: encode('WinterWishGroupReply', { group: { activity: { activity_id: 2026122200 }, children: [
                { activity: { activity_id: 2026122201 }, wish: { daily_wish_count: 3 } },
                { activity: { activity_id: 2026122202 }, catalog: { goods: [{ goods_id: 1, item: [{ item_id: 10, count: 1 }], cost: [{ item_id: 1055, count: 20 }] }] } },
            ] } }) };
        }
        writes.push(type('AutumnOperateRequest').decode(body));
        return { body: encode('ActivityOperateReply', { activity_id: 2026122201, operate_type: 106, wish_do: { daily_wish_count: 4 } }) };
    } });
    const service = require('../dist/services/activity-center/winter-wish').createWinterWishActivityService();
    await assert.rejects(service.drawWinterWish(1), /祈愿券不足/);
    await assert.rejects(service.exchangeWinterWishGoods('1', 1, [[['1055', 10]], [['10', 1]]]), /价格已变化/);
    assert.equal(writes.length, 0);
    tickets = 10;
    await service.drawWinterWish(1);
    assert.equal(writes.length, 1);
    assert.equal(String(writes[0].wish_do.count), '1');
});
