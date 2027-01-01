const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const protobuf = require('protobufjs');
const { directoryWindowsFromList } = require('../dist/services/activity-gameplay-registry');
const { buildActivityDirectory } = require('../dist/services/activity-center');

const list = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/activitypb.proto'), { keepCase: true })
    .lookupType('gamepb.activitypb.ActivityListReply');
const now = Date.parse('2027-01-01T12:00:00+08:00') / 1000;
function fixture(id, type, payload = {}) {
    const activity = { activity_id: id, type: 1, field_20: 1 };
    const child = { activity: { activity_id: id + 1, type, group_id: id, field_20: 1,
        extra: Buffer.from(JSON.stringify(payload)) } };
    return { activity, children: [child] };
}
function directory(groups, time = now) {
    const windows = new Map([2026122900, 2026122901, 2026123100, 2026123101, 2027010100, 2027010101]
        .map(id => [String(id), { id: String(id), name: '仅公共时间表', beginTime: now - 1, endTime: now + 1 }]));
    const { activities } = list.decode(list.encode({ activities: groups }).finish());
    return buildActivityDirectory(directoryWindowsFromList(windows, activities, time))
        .filter(row => row.name === '仅公共时间表' || row.gameSummary);
}
test('年度报告仅对本账号可见且确有入口时展示，跨账号和截止后不沿用', () => {
    const annual = fixture(2027010100, 37, { uid: 'AnnualReportStartUI', open_id: 'secret' });
    const visible = directory([annual]);
    assert.equal(visible.length, 1);
    assert.equal(visible[0].name, '年度报告');
    assert.doesNotMatch(JSON.stringify(visible), /secret/);
    assert.deepEqual(directory([]), []);
    assert.deepEqual(directory([annual], Date.parse('2027-01-08T00:00:00+08:00') / 1000), []);
    annual.children[0].activity.field_20 = 0;
    assert.deepEqual(directory([annual]), []);
});
test('新手红包正确区分 0 进度和未下发进度，不下发任务描述或推断领取资格', () => {
    const packet = fixture(2026123100, 30);
    const task = { task_id: 1, progress: 0, target: 8, status: 2, desc: 'private' };
    packet.children[0].task = { tasks: [task] };
    const [row] = directory([packet]);
    assert.equal(row.gameSummary, '红包任务进度 0 / 8');
    assert.doesNotMatch(JSON.stringify(row), /private|可领取/);
    delete task.progress;
    assert.doesNotMatch(directory([packet])[0].gameSummary, /0 \/ 8/);
    packet.children[0].activity.group_id = 2026122900;
    assert.deepEqual(directory([packet]), []);
});
test('餐厅相聚分别提取当期规则，缺少单项不影响其他规则', () => {
    const reunion = fixture(2026122900, 34, { uid: 'RestaurantReunionUI', tips: { txt: [
        '共有3档相聚任务，每档任务可最多各完成10次。', '活跃玩家每日可获取相聚互动礼包10次，每日0点重置。', 'private',
    ] } });
    const [row] = directory([reunion]);
    assert.equal(row.gameSummary, '3 档相聚任务 · 每档最多 10 次');
    assert.match(row.rules.paragraphs[0], /10 次/);
    assert.doesNotMatch(JSON.stringify(row), /private/);
    assert.deepEqual(directory([reunion], Date.parse('2027-01-04T00:00:00+08:00') / 1000), []);
});
