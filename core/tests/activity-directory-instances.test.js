const test = require('node:test');
const assert = require('node:assert/strict');
const { buildActivityDirectory } = require('../dist/services/activity-center');

test('milk tea and identically named share reward instances keep independent directory entries', () => {
    const windows = ['2026110100', '2026110101', '2026110102', '2026110103', '2026110104']
        .map(id => ({ id, name: '奶茶热销中', beginTime: 100, endTime: 200 }));
    windows.push({ id: '2026092501', name: '快乐不独享', beginTime: 100, endTime: 200 });
    const directory = buildActivityDirectory(windows, null, null, null, null);
    const milk = directory.find(entry => entry.gameplayKey === 'milk');
    assert.deepEqual(milk.activityIds, ['2026110100', '2026110101', '2026110102', '2026110103']);
    const share = directory.filter(entry => entry.gameplayKey === 'happy');
    assert.equal(share.length, 2);
    for (const id of ['2026110104', '2026092501']) {
        const instance = share.find(entry => entry.instanceId === id);
        assert.equal(instance.name, '快乐不独享');
        assert.deepEqual(instance.activityIds, [id]);
        assert.equal(instance.detailTarget, 'happy');
    }
});

const { directoryWindowsFromList, TRAVEL_PASS } = require('../dist/services/activity-gameplay-registry');

function windowMap(...ids) {
    return new Map(ids.map(id => [id, { id, name: '故友重逢', beginTime: 10, endTime: 100 }]));
}

test('已登记的活动实例和活动组仅显示一个入口，无论顺序都按子活动的时间展示', () => {
    for (const ids of [['2026111800', '2026111801'], ['2026111801', '2026111800']]) {
        const windows = windowMap(...ids);
        windows.get('2026111801').endTime = 80;
        const rows = directoryWindowsFromList(windows, [], 50);
        const entries = buildActivityDirectory(rows);
        assert.equal(entries.length, 1);
        assert.equal(entries[0].instanceId, '2026111801');
        assert.equal(entries[0].gameplayKey, 'friend-recall');
        assert.equal(entries[0].endTime, 80);
        assert.deepEqual(entries[0].activityIds, ids);
        assert.equal(windows.get('2026111800').instanceId, undefined);
    }
});

test('只按专属业务字段识别复刻，重名、排序相同的未知活动不开放操作，不缓存个人数据', () => {
    const windows = windowMap('2026111801', '4020010100', '4020010200');
    const groups = [
        { activity: { activity_id: '4020010100' }, children: [{
            activity: { activity_id: '4020010101', begin_time: 20, end_time: 90 },
            friend_recall: { secret: 'do-not-cache' },
        }] },
        { activity: { activity_id: '4020010200', sort_order: 61 } },
    ];
    const rows = directoryWindowsFromList(windows, groups, 30);
    assert.equal(JSON.stringify(rows).includes('do-not-cache'), false);
    assert.equal(windows.has('4020010101'), false);
    const entries = buildActivityDirectory(rows);
    assert.equal(entries.length, 3);
    const known = entries.filter(row => row.gameplayKey === 'friend-recall');
    assert.deepEqual(known.map(row => row.instanceId), ['2026111801', '4020010101']);
    assert.equal(known[1].startTime, 20);
    assert.equal(known[1].endTime, 90);
    assert.equal(entries.find(row => row.id === '4020010200').gameplayKey, null);
});

test('仅有实际业务回包也能打开故友重逢，缺少结构和时间的未知条目不会变成活动', () => {
    const rows = directoryWindowsFromList(new Map(), [
        null, { children: [null, {}] }, { activity: { activity_id: 61, sort_order: 61 } },
        { activity: { activity_id: '5001', name: '故友重逢' }, friend_recall: {} },
    ], 300);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].instanceId, '5001');
    assert.equal(buildActivityDirectory(rows)[0].gameplayKey, 'friend-recall');
});

test('川蜀纪行仅在登记期内补入口，已有下发时间优先，目录兜底不改变卖出条件', () => {
    const source = windowMap('7');
    const { beginTime, endTime, id } = TRAVEL_PASS;
    assert.equal(directoryWindowsFromList(source, [], beginTime - 1).length, 1);
    assert.equal(directoryWindowsFromList(source, [], endTime).length, 1);
    assert.equal(directoryWindowsFromList(new Map(), [], beginTime).length, 0);
    const rows = directoryWindowsFromList(source, [], beginTime);
    assert.equal(rows.length, 2);
    assert.equal(source.size, 1);
    assert.equal(buildActivityDirectory(rows).find(row => row.id === id).gameplayKey, 'chuanshu');
    source.set(id, { id, name: '川蜀纪行', beginTime, endTime: beginTime + 60 });
    const known = directoryWindowsFromList(source, [], beginTime + 100);
    assert.equal(known.length, 2);
    assert.equal(known.find(row => row.id === id).endTime, beginTime + 60);
});

test('未接入的活动只提供编号、类型与干净的说明文字，未知配置和原始数据不下发', () => {
    const extra = Buffer.from(JSON.stringify({
        tips: {
            title: '<b>活动玩法</b>',
            txt: ['每天收获一次<br>可在游戏内领奖', '每天收获一次', '<script>敏感文本</script>', '打开 https://example.test/', 1],
        },
        account: { name: '敏感文本' },
        secret: '敏感文本',
    }));
    const rows = directoryWindowsFromList(windowMap('801'), [
        { activity: { activity_id: 801, type: 61, extra }, other: { token: '敏感文本' } },
    ], 30);
    const [entry] = buildActivityDirectory(rows);
    assert.equal(entry.gameplayKey, null);
    assert.equal(entry.type, '61');
    assert.equal(entry.rulesSource, 'activity');
    assert.deepEqual(entry.rules, { title: '活动玩法', paragraphs: ['每天收获一次', '可在游戏内领奖'] });
    assert.doesNotMatch(JSON.stringify(rows), /敏感文本|<|>|secret|https|token|extra/);
});

test('目录的说明优先使用当前活动，缺省时可继承本组或唯一子活动，多个子活动不互相借用', () => {
    const group = {
        activity: { activity_id: 803, extra: '活动组奖励规则' },
        children: [
            { activity: { activity_id: 804, extra: '子活动自有说明' } },
            { activity: { activity_id: 805 } },
        ],
    };
    const rows = directoryWindowsFromList(windowMap('804', '805'), [group], 30);
    assert.equal(rows[0].rulesSource, 'activity');
    assert.deepEqual(rows[0].rules.paragraphs, ['子活动自有说明']);
    assert.equal(rows[1].rulesSource, 'group');
    assert.deepEqual(rows[1].rules.paragraphs, ['活动组奖励规则']);
    delete group.activity.extra;
    const many = directoryWindowsFromList(windowMap('803'), [group], 30);
    assert.equal(many[0].rules, undefined);
    group.children.pop();
    const one = directoryWindowsFromList(windowMap('803'), [group], 30);
    assert.equal(one[0].rulesSource, 'child');
    assert.deepEqual(one[0].rules.paragraphs, ['子活动自有说明']);
});

test('说明解析限制大小和段落数，损坏的数据和未知字段不做原文回显', () => {
    const { activityRules } = require('../dist/services/activity-center/rules');
    for (const input of [
        Buffer.from([0, 18, 240, 96]), '随机文本'.repeat(22000), '{"用户":', 'token=用户私密数据',
        JSON.stringify({ hidden: '用户私密数据' }), JSON.stringify({ tips: { txt: [{ token: '用户私密数据' }] } }),
    ]) assert.equal(activityRules(input), undefined);
    const lines = Array.from({ length: 30 }, (_, index) => index + '每天'.repeat(250));
    const parsed = activityRules(JSON.stringify({ tips: { title: '标题'.repeat(50), txt: lines } }));
    assert.equal(parsed.title.length, 40);
    assert.equal(parsed.paragraphs.length, 8);
    assert.ok(parsed.paragraphs.every(line => line.length <= 200));
});

test('同一目录中秒和毫秒时间统一为秒，避免活动误判为未开始', () => {
    const rows = directoryWindowsFromList(new Map(), [{
        activity: { activity_id: '2026111801', begin_time: 1796954400000, end_time: 1799000000 },
        friend_recall: {},
    }], 1797000000);
    assert.equal(rows[0].beginTime, 1796954400);
    assert.equal(rows[0].endTime, 1799000000);
});

test('仅有场景列表的新活动也能展示时间和说明，但不按重名激活玩法、不注入卖出条件', () => {
    const windows = windowMap('2026111801', '820');
    const entries = [
        { activity: { activity_id: 810, name: '故友重逢', begin_time: 10, end_time: 50, extra: '本期活动说明' }, secret: '私有信息' },
        { activity: { activity_id: 811, name: '缺少时间' } },
        { activity: { activity_id: 812, name: '无效时间', begin_time: 30, end_time: 20 } },
        { activity: { activity_id: 813, name: '没有时间的分组' }, children: [{ activity: { activity_id: 814, name: '单独子项', begin_time: 1 } }] },
        { activity: { activity_id: 819, name: '已有子项', begin_time: 3 }, children: [{ activity: { activity_id: 820, name: '已有入口', begin_time: 3 } }] },
    ];
    const rows = directoryWindowsFromList(windows, entries, 30);
    assert.deepEqual(rows.map(row => row.id), ['2026111801', '820', '810', '814']);
    assert.deepEqual([...windows.keys()], ['2026111801', '820']);
    const directory = buildActivityDirectory(rows);
    const added = directory.find(row => row.id === '810');
    assert.equal(added.gameplayKey, null);
    assert.equal(added.startTime, 10);
    assert.equal(added.endTime, 50);
    assert.equal(added.rules.paragraphs[0], '本期活动说明');
    assert.doesNotMatch(JSON.stringify(directory), /私有信息/);
});
