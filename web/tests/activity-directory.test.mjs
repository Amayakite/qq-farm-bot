import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { loadSource } from './helpers/source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia, setActivePinia } = require('pinia')
const registry = loadSource('components/activity/gameplays/index')
const { activityGroup, activityPeriod, directoryAction, groupActivities } = loadSource('components/activity/gameplays/directory')
const api = {}
const { normalizeActivityDirectory, useActivityCenterStore } = loadSource('stores/activity-center', {
  '@/api': { __esModule: true, default: api },
  '@/components/activity/gameplays': registry,
})

function createStore(t) {
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))
  return useActivityCenterStore(pinia)
}

function response(data) {
  return { data: { ok: true, data } }
}

test('服务端登记的活动可按具体期次进入，拒绝以未知玩法、原型或旧标题冒用已知页面', () => {
  const [recall, unknown, prototype, old, stellar] = normalizeActivityDirectory([
    { id: 11, activity_ids: ['11', '12'], instance_id: '12', gameplay_key: 'friend-recall' },
    { id: 22, gameplayKey: 'other', detailTarget: 'qixi', name: '鹊桥寄情' },
    { id: 33, gameplayKey: 'constructor', gameplayTargets: ['__proto__', 'toString'] },
    { id: '2026122501' },
    { id: '2026072701', detailTarget: 'solar' },
  ])
  assert.deepEqual(registry.activityPages[recall.gameplayKey].props(recall), { activityId: '12' })
  assert.equal(unknown.gameplayKey, null)
  assert.equal(prototype.gameplayKey, null)
  assert.deepEqual(prototype.gameplayTargets, [])
  assert.equal(old.gameplayKey, 'chuanshu')
  assert.deepEqual(registry.activityPages[stellar.gameplayKey].props(stellar), { entryTab: 'solar' })
})

test('活动秒与毫秒统一，零或缺失截止时间不会误入往期，过期和未开放不显示操作入口', () => {
  const now = 1796954400000
  const [current, missing, later, ended, standing] = normalizeActivityDirectory([
    { id: 1, gameplayKey: 'chuanshu', begin_time: '1796954400', end_time: now + 300000 },
    { id: 2, gameplayKey: 'friend-recall', endTime: 0 },
    { id: 3, gameplayKey: 'qixi', startTime: now + 1 },
    { id: 4, gameplayKey: 'charity', endTime: now },
    { id: '2026092200' },
  ])
  assert.equal(current.startTime, now)
  assert.equal(activityGroup(current, now), 'available')
  assert.equal(activityPeriod(current, now), '还剩 5 分钟')
  assert.equal(activityPeriod(missing, now), '活动时间待定')
  assert.equal(activityGroup(missing, now), 'available')
  assert.equal(activityGroup(later, now), 'upcoming')
  assert.equal(activityGroup(ended, now), 'past')
  assert.equal(activityGroup(standing, now), 'standing')
})

test('进行中的同名复刻各有入口，往期合并同名同期间的子项，按子编号可搜索整组', () => {
  const now = 1796954400000
  const rows = normalizeActivityDirectory(Array.from({ length: 4 }, (_, index) => ({
    id: String(index + 1),
    name: '故友重逢',
    gameplayKey: 'friend-recall',
    endTime: index < 2 ? now + 1 : now,
  })))
  const directory = groupActivities(rows, now)
  assert.equal(directory.sections[0].rows.length, 2)
  assert.equal(directory.pastCount, 1)
  assert.equal(directory.editions.get('故友重逢').size, 2)
  const filtered = groupActivities(rows, now, ' 4 ')
  assert.equal(filtered.sections.length, 0)
  assert.deepEqual([...filtered.months.values()][0][0].activityIds, ['3', '4'])
})

test('同账号并发刷新合并，A → B → A 重入重新请求，晚到的其他账号响应不能覆盖当前目录', async (t) => {
  const store = createStore(t)
  const calls = []
  api.get = (path, options) => new Promise(resolve => calls.push({ path, id: options.headers['x-account-id'], resolve }))
  const a = store.refresh('a')
  const duplicate = store.refresh('a')
  const b = store.refresh('b')
  const current = store.refresh('a')
  assert.deepEqual(calls.map(row => row.id), ['a', 'b', 'a'])
  calls[2].resolve(response({ activities: [{ id: 3 }] }))
  assert.equal(await current, true)
  calls[1].resolve(response({ activities: [{ id: 2 }] }))
  calls[0].resolve(response({ activities: [{ id: 1 }] }))
  assert.deepEqual(await Promise.all([a, duplicate, b]), [false, false, false])
  assert.equal(store.loadedAccountId, 'a')
  assert.equal(store.activities[0].id, '3')
  assert.equal(store.loading, false)
})

test('切换账号后旧请求完成不会清掉新账号同类写操作，也不会显示旧账号领奖提示', async (t) => {
  const store = createStore(t)
  const requests = []
  api.get = async () => response({ activities: [{ id: 7 }] })
  api.post = () => new Promise(resolve => requests.push(resolve))
  await store.refresh('a')
  const previous = store.claimPass('a')
  await store.refresh('b')
  assert.equal(await store.claimPass('a'), false)
  const current = store.claimPass('b')
  requests[0](response({ message: '账号 A' }))
  assert.equal(await previous, false)
  assert.equal(store.pendingActions.claimPass, true)
  assert.equal(store.notice, '')
  requests[1](response({ message: '账号 B' }))
  await current
  assert.equal(store.notice, '账号 B')
  assert.equal(store.pendingActions.claimPass, false)
})

test('只读目录时不载入详情，按页面配置加载旧活动快照后仍保留当前目录', async (t) => {
  const store = createStore(t)
  const paths = []
  api.get = async (path) => {
    paths.push(path)
    return response({ activities: [{ id: path.endsWith('/activities') ? 1 : 2 }] })
  }
  await store.refresh('a')
  assert.equal(await store.loadDetails('a', 'friend-recall'), false)
  assert.equal(await store.loadDetails('a', 'stellar'), true)
  assert.deepEqual(paths, ['/api/activity-center/activities', '/api/activity-center/stellar'])
  assert.equal(store.activities[0].id, '1')
})

test('北京时间零点截止的活动展示最后可参与的日期，截止时转入往期', () => {
  const [entry] = normalizeActivityDirectory([{
    id: '2026121700', gameplayKey: 'qingmei', startTime: 1797573600, endTime: 1798214400,
  }])
  const label = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Shanghai' })
  const lastDay = label.format(new Date('2026-12-25T12:00:00+08:00'))
  assert.equal(activityPeriod(entry, 1797660000000).split(' – ').at(-1), lastDay)
  assert.equal(activityGroup(entry, 1798214400000), 'past')
})

test('琼酿和邀友各有独立入口，领种后只更新当前账号的酿造详情', async (t) => {
  const store = createStore(t)
  const activities = [
    { id: '2026121700', gameplayKey: 'qingmei' },
    { id: '2026121600', gameplayKey: 'invite-gifts' },
  ]
  const detail = {
    name: '琼酿换万金',
    activityId: '2026121702',
    beanBalance: '1350',
    ingredients: [{ uid: '9007199254740999', count: 10, unitBeans: 2 }],
    dailySeed: { claimed: false, reward: { id: 20017, count: 24 } },
    actions: { claimSeed: { enabled: true } },
  }
  const calls = []
  api.get = async (path) => {
    calls.push(path)
    return response(path.endsWith('/activities') ? { activities } : detail)
  }
  api.post = async (path, _payload, options) => {
    assert.equal(options.headers['x-account-id'], 'a')
    assert.equal(path, '/api/activity-center/qingmei/daily-seed/claim')
    return response({ qingMei: { ...detail, dailySeed: { claimed: true } }, message: '今日已领' })
  }
  await store.refresh('a')
  assert.equal(store.activities[1].gameplayKey, 'invite-gifts')
  assert.equal(await store.loadDetails('a', 'invite-gifts'), false)
  assert.equal(await store.loadDetails('a', 'qingmei'), true)
  assert.equal(store.qingMei.beanBalance, '1350')
  assert.equal(store.qingMei.ingredients[0].unitBeans, 2)
  assert.equal(store.qingMei.ingredients[0].uid, '9007199254740999')
  assert.equal(store.qingMei.actions.claimSeed.enabled, true)
  await store.claimQingMeiDailySeed('a')
  assert.equal(store.qingMei.dailySeed.claimed, true)
  assert.equal(store.activities.length, 2)
  assert.deepEqual(calls, ['/api/activity-center/activities', '/api/activity-center/qingmei'])
  await store.refresh('b')
  assert.equal(store.qingMei, null)
  assert.equal(store.notice, '')
})

test('未接入玩法只能展开说明，即使与已有玩法重名也不触发详情或操作', () => {
  const now = 1796954400000
  const rules = { title: '活动说明', paragraphs: ['参与方式由游戏内公布'] }
  const entries = normalizeActivityDirectory([
    { id: '100', name: '鹊桥寄情', gameplayKey: null, rules, type: 61, rulesSource: 'group' },
    { id: '101', name: '千星游记', gameplayKey: 'next', detailTarget: 'solar', rules },
    { id: '102', gameplayKey: 'friend-recall', endTime: now, rules },
    { id: '103', gameplayKey: 'friend-recall', rules },
    { id: '104', gameplayKey: null },
  ])
  for (const rows of [entries, normalizeActivityDirectory(entries)]) {
    assert.deepEqual(rows.map(row => directoryAction(row, now)), ['rules', 'rules', 'rules', 'open', 'none'])
    assert.equal(rows[0].type, '61')
    assert.equal(rows[0].rulesSource, 'group')
    assert.deepEqual(rows[0].rules, rules)
  }
})

test('补充说明的来源与游戏规则可区分，未登记玩法仅展示说明', () => {
  const [manual, native] = normalizeActivityDirectory([
    { id: '620', rulesSource: 'supplement', rules: { title: '玩法', paragraphs: ['活动期间可以查看'] } },
    { id: '621', rulesSource: 'child', rules: { paragraphs: ['游戏内参与'] } },
  ])
  assert.equal(manual.rulesSource, 'supplement')
  assert.equal(manual.gameplayKey, null)
  assert.equal(directoryAction(manual, Date.now()), 'rules')
  assert.equal(native.rulesSource, 'child')
})

test('新年游戏内活动只显示摘要和规则，不生成领奖入口', () => {
  const [row] = normalizeActivityDirectory([{
    id: '2026123101', name: '新手红包', gameSummary: '红包任务进度 0 / 8',
    rules: { title: '新手红包', paragraphs: ['领取结果以小游戏为准。'] }, rulesSource: 'supplement',
    endTime: 1798980000,
  }])
  assert.equal(row.gameSummary, '红包任务进度 0 / 8')
  assert.equal(activityGroup(row, 1798900000000), 'game')
  assert.equal(directoryAction(row, 1798900000000), 'rules')
  assert.equal(activityGroup(row, 1798980000000), 'past')
})
