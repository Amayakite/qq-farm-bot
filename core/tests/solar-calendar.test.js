const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');
const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/solartermspb.proto'), { keepCase: true });
const types = {};
for (const method of ['GetSolarTermsV2', 'ClaimSolarTermsV2', 'AnswerSolarTerms', 'ClaimSolarSeason']) {
    for (const suffix of ['Request', 'Reply']) types[method + suffix] = root.lookupType(`gamepb.solartermspb.${  method  }${suffix}`);
}
function harness() {
    const writes = [];
    const now = 1792252900;
    const event = { id: 401, window_status: 2, open_start_time: now - 100, open_end_time: now + 86400, rewards: [{ id: 1002, count: 200 }], question_rewards: [{ id: 1002, count: 100 }] };
    const season = { id: 4, event_ids: [401], reward_claimable: true, rewards: [{ id: 1002, count: 10 }] };
    let failRefresh = false;
    const mock = (name, exports) => { const id = require.resolve(`../dist/${  name}`); require.cache[id] = { id, filename: id, loaded: true, exports }; };
    mock('utils/proto', { types });
    mock('utils/utils', { toNum: v => Number(v) || 0 });
    mock('config/gameConfig', { getItemById: () => ({ name: '点券' }), getItemImageById: () => '' });
    mock('utils/network', { sendMsgAsync: async (service, method, body) => {
        assert.equal(service, 'gamepb.solartermspb.SolarTermsV2Service');
        const request = types[`${method  }Request`].toObject(types[`${method  }Request`].decode(body), { longs: Number });
        let reply;
        if (method === 'GetSolarTermsV2') {
            if (failRefresh && writes.length) throw new Error('offline');
            reply = { server_time: now, default_event_id: 401, events: [event], seasons: [season] };
        } else {
            writes.push({ method, request });
            if (method === 'ClaimSolarTermsV2') { event.direct_claimed = true; reply = { updated_event: event, rewards: event.rewards }; }
            if (method === 'AnswerSolarTerms') {
                const correct = request.option_index === 0;
                event.quiz_claimed = correct;
                event.quiz_wrong_today = !correct;
                reply = { correct, updated_event: event, rewards: correct ? event.question_rewards : [] };
            }
            if (method === 'ClaimSolarSeason') { season.reward_claimed = true; reply = { updated_season: season, rewards: season.rewards }; }
        }
        return { body: types[`${method  }Reply`].encode(types[`${method  }Reply`].fromObject(reply)).finish() };
    } });
    const id = require.resolve('../dist/services/solar-calendar'); delete require.cache[id];
    return { service: require(id), event, season, writes, failRefresh: () => { failRefresh = true; } };
}
test('calendar uses server status and the official answer index', async () => {
    const h = harness();
    const state = await h.service.getSolarCalendar();
    assert.equal(state.events[0].name, '重阳');
    assert.match(state.events[0].description, /农历 九月初九/);
    assert.deepEqual(state.events[0].options, ['A.敬老节', 'B.儿童节', 'C.母亲节', 'D.教师节']);
    assert.equal(state.events[0].canClaim, true);
    assert.equal(state.events[0].canAnswer, true);
    assert.equal(state.events[0].answerIndex, 0);
    h.event.id = 402;
    const frost = (await h.service.getSolarCalendar()).events[0];
    assert.equal(frost.answerIndex, 2);
    assert.equal(frost.options[frost.answerIndex], 'C.最后一个');
    h.event.id = 101;
    assert.equal((await h.service.getSolarCalendar()).events[0].answerIndex, null);
    h.event.id = 999;
    assert.equal((await h.service.getSolarCalendar()).events[0].answerIndex, null);
    h.event.id = 401;
    for (const status of [0, 1, 3]) {
        h.event.window_status = status;
        await assert.rejects(h.service.operateSolarCalendar('claim', { id: 401 }));
    }
    h.event.window_status = 2;
    h.event.open_end_time = 1;
    await assert.rejects(h.service.operateSolarCalendar('answer', { id: 401, optionIndex: 0 }));
    assert.equal(h.writes.length, 0);
});

test('calendar omits answer hints when the configured index is missing or invalid', async () => {
    const config = require('../dist/activity-data/solar-calendar.json');
    const entry = config.events.find(v => v.id === 401);
    const original = entry.answer_index;
    try {
        const h = harness();
        for (const value of [undefined, null, -1, 4, 0.5, '0']) {
            entry.answer_index = value;
            const event = (await h.service.getSolarCalendar()).events[0];
            assert.equal(event.answerIndex, null);
            assert.equal(event.canAnswer, true);
        }
    } finally {
        entry.answer_index = original;
    }
});
test('calendar serializes claims and retains the actual reward if refresh fails', async () => {
    const h = harness(); h.failRefresh();
    const reply = await h.service.operateSolarCalendar('claim', { id: 401 });
    assert.equal(reply.rewards[0].count, 200);
    assert.equal(reply.refreshRequired, true);
    assert.deepEqual(h.writes, [{ method: 'ClaimSolarTermsV2', request: { id: 401 } }]);
    const next = harness();
    const results = await Promise.allSettled([next.service.operateSolarCalendar('claim', { id: 401 }), next.service.operateSolarCalendar('claim', { id: 401 })]);
    assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected']);
    assert.equal(next.writes.length, 1);
});
test('calendar verifies current question, option index and daily quiz restrictions', async () => {
    const h = harness();
    const input = { id: 401, expectedQuestion: '重阳节又被称为什么节？', optionIndex: 0 };
    await assert.rejects(h.service.operateSolarCalendar('answer', { ...input, expectedQuestion: 'stale' }), /题目已变化/);
    await assert.rejects(h.service.operateSolarCalendar('answer', { ...input, optionIndex: 4 }), /有效答案/);
    for (const optionIndex of [null, false, '0', 0.5]) {
        await assert.rejects(h.service.operateSolarCalendar('answer', { ...input, optionIndex }), /有效答案/);
    }
    const result = await h.service.operateSolarCalendar('answer', input);
    assert.equal(result.correct, true);
    assert.deepEqual(h.writes[0].request, { id: 401, option_index: 0 });
    await assert.rejects(h.service.operateSolarCalendar('answer', input));
    const other = harness();
    assert.equal((await other.service.operateSolarCalendar('answer', { ...input, optionIndex: 1 })).correct, false);
    await assert.rejects(other.service.operateSolarCalendar('answer', input));
    assert.equal(other.writes.length, 1);
});

test('expired calendar entries keep descriptions and rewards without allowing claims', async () => {
    const h = harness();
    h.event.window_status = 3;
    h.event.open_end_time = 1;
    h.event.direct_claimed = true;
    const state = await h.service.getSolarCalendar();
    assert.equal(state.events.length, 1);
    assert.match(state.events[0].description, /九月初九/);
    assert.equal(state.events[0].rewards[0].count, 200);
    assert.equal(state.events[0].directClaimed, true);
    assert.equal(state.events[0].canClaim, false);
    assert.equal(state.events[0].canAnswer, false);
    await assert.rejects(h.service.operateSolarCalendar('claim', { id: 401 }));
    assert.equal(h.writes.length, 0);
});
test('calendar only claims configured, unclaimed season rewards', async () => {
    const h = harness();
    h.season.rewards = [];
    await assert.rejects(h.service.operateSolarCalendar('season', { id: 4 }));
    h.season.rewards = [{ id: 1002, count: 10 }];
    assert.equal((await h.service.operateSolarCalendar('season', { id: 4 })).rewards[0].count, 10);
    await assert.rejects(h.service.operateSolarCalendar('season', { id: 4 }));
    await assert.rejects(h.service.operateSolarCalendar('unknown', { id: 4 }));
});

function supplementFiles(t) {
    const fs = require('node:fs');
    const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'calendar-test-'));
    const previous = process.env.FARM_DATA_DIR;
    process.env.FARM_DATA_DIR = root;
    t.after(() => {
        if (previous === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = previous;
        fs.rmSync(root, { recursive: true, force: true });
    });
    fs.mkdirSync(path.join(root, 'activity-data'));
    const file = path.join(root, 'activity-data', 'supplement.json');
    return {
        put(data) {
            fs.writeFileSync(file + '.tmp', typeof data === 'string' ? data : JSON.stringify(data));
            fs.renameSync(file + '.tmp', file);
        },
        remove: () => fs.unlinkSync(file),
        file, root,
    };
}

test('增量题库改动即时生效，只使用当前账号下发的节令、季度和开放状态', async (t) => {
    const files = supplementFiles(t);
    const h = harness();
    const read = async () => h.service.getSolarCalendar();
    assert.equal((await read()).events[0].name, '重阳');
    h.event.id = 701;
    files.put({
        events: [
            { id: '701', name: '新节令', question: '当季是哪种水果？', answer: 'A.甲;B.乙', answer_index: 1, help: '活动期间每日可答题', cookie: '私有信息' },
            { id: 702, name: '本账号未开放', canClaim: true },
        ],
        seasons: [{ id: 4, name: '新季度', year: '2027', event_ids: [702] }],
    });
    const state = await read();
    assert.deepEqual(state.events.map(row => row.name), ['新节令']);
    assert.deepEqual(state.events[0].rules, ['活动期间每日可答题']);
    assert.equal(state.events[0].answerIndex, 1);
    assert.equal(state.seasons[0].name, '新季度');
    assert.deepEqual(state.seasons[0].eventIds, [401]);
    assert.doesNotMatch(JSON.stringify(state), /私有信息|cookie|本账号未开放/);
    h.event.window_status = 1;
    const locked = await read();
    assert.equal(locked.events[0].canAnswer, false);
    assert.equal(locked.events[0].canClaim, false);
    assert.equal(h.writes.length, 0);
    files.remove();
    assert.equal((await read()).events[0].question, '');
});

test('同题换序、内置题替换与撤回时旧选择失效，刷新后仅提交新的选项编号', async (t) => {
    const files = supplementFiles(t);
    const h = harness();
    const read = async () => (await h.service.getSolarCalendar()).events[0];
    const input = event => ({ id: event.id, optionIndex: 0, expectedQuestion: event.question, expectedQuizVersion: event.quizVersion });
    const builtin = await read();
    const base = { id: 401, name: '重阳', question: builtin.question };
    files.put({ events: [{ ...base, answer: 'A.甲;B.乙', answer_index: 0 }] });
    const before = await read();
    assert.ok(before.quizVersion);
    await assert.rejects(h.service.operateSolarCalendar('answer', input(builtin)), /题目已变化/);
    files.put({ events: [{ ...base, answer: 'A.乙;B.甲', answer_index: 1 }] });
    const after = await read();
    assert.notEqual(before.quizVersion, after.quizVersion);
    await assert.rejects(h.service.operateSolarCalendar('answer', input(before)), /题目已变化/);
    files.remove();
    await assert.rejects(h.service.operateSolarCalendar('answer', input(after)), /题目已变化/);
    assert.equal(h.writes.length, 0);
    files.put({ events: [{ ...base, answer: 'A.乙;B.甲', answer_index: 0 }] });
    await h.service.operateSolarCalendar('answer', input(await read()));
    assert.deepEqual(h.writes, [{ method: 'AnswerSolarTerms', request: { id: 401, option_index: 0 } }]);
});

test('损坏、超限、重复编号与软链接不覆盖有效资料，错误答案索引仅允许手选', async (t) => {
    const files = supplementFiles(t);
    const h = harness();
    const read = async () => (await h.service.getSolarCalendar()).events[0];
    const row = { id: 401, name: '有效资料', question: '应选哪一项？', answer: 'A.甲;B.乙', answer_index: 4 };
    files.put({ events: [row] });
    assert.equal((await read()).answerIndex, null);
    assert.equal((await read()).canAnswer, true);
    const warns = [];
    t.mock.method(console, 'warn', value => warns.push(value));
    for (const invalid of ['{损坏资料', 'x'.repeat(256 * 1024 + 1), { events: [row, row] }, { events: [{ id: 401, name: '已损坏', question: '没有选项' }] }]) {
        files.put(invalid);
        assert.equal((await read()).name, row.name);
        assert.equal((await read()).name, row.name);
    }
    assert.equal(warns.length, 4);
    assert.doesNotMatch(JSON.stringify(warns), /损坏资料|已损坏/);
    files.remove();
    const fs = require('node:fs');
    fs.writeFileSync(path.join(files.root, 'outside.json'), JSON.stringify({ events: [{ id: 401, name: '无效资料' }] }));
    fs.symlinkSync(path.join(files.root, 'outside.json'), files.file);
    assert.equal((await read()).name, row.name);
    files.remove();
    assert.equal((await read()).name, '重阳');
});

test('按农牧场分别补充缺失说明，不能覆盖官方内容或添加入口与操作', t => {
    const files = supplementFiles(t);
    const { withSupplementalRules } = require('../dist/services/activity-center/supplement');
    const current = [{ id: '321', gameplayKey: null, endTime: 20 }];
    files.put({
        farm: [
            { id: '321', title: '说明', paragraphs: ['农场说明', '秘密 token=私有信息'], gameplayKey: 'friend-recall', endTime: 888, secret: '私有信息' },
            { id: 777, paragraphs: ['其他账号的活动'] },
        ],
        ranch: [{ id: 321, paragraphs: ['牧场说明'] }],
    });
    const farm = withSupplementalRules(current, 'farm');
    assert.equal(farm.length, 1);
    assert.equal(farm[0].gameplayKey, null);
    assert.equal(farm[0].endTime, 20);
    assert.equal(farm[0].rulesSource, 'supplement');
    assert.deepEqual(farm[0].rules.paragraphs, ['农场说明']);
    assert.deepEqual(withSupplementalRules(current, 'ranch')[0].rules.paragraphs, ['牧场说明']);
    assert.doesNotMatch(JSON.stringify(farm), /私有信息|其他账号/);
    farm[0].rules.paragraphs[0] = '临时文案';
    assert.equal(withSupplementalRules(current, 'farm')[0].rules.paragraphs[0], '农场说明');
    assert.equal(current[0].rules, undefined);
    const original = [{ id: '321', rules: { paragraphs: ['游戏说明'] }, rulesSource: 'activity' }];
    assert.deepEqual(withSupplementalRules(original, 'farm'), original);
    files.remove();
    assert.deepEqual(withSupplementalRules(current, 'farm'), current);
});
