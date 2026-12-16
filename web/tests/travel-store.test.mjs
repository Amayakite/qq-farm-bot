import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { reactive } = require('vue')
const { createPinia } = require('pinia')

function loadStore(name, mocks) {
  const source = readFileSync(new URL('../src/stores/' + name + '.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  // eslint-disable-next-line no-new-func
  new Function('exports', 'require', outputText)(exports, id => mocks[id] || require(id))
  return exports
}

function fixture() {
  const accounts = reactive({ currentAccountId: 'A' })
  const user = reactive({ token: 'sample' })
  const calls = []
  const notices = []
  function request(path, options, body) {
    return new Promise((resolve) => {
      calls.push({
        path, id: options.headers['x-account-id'], body,
        respond: data => resolve({ data: { ok: true, data } }),
      })
    })
  }
  const mocks = {
    './account': { useAccountStore: () => accounts },
    './user': { useUserStore: () => user },
    './toast': { useToastStore: () => ({ success: msg => notices.push(msg), error: msg => notices.push(msg) }) },
    '@/api': { default: {
      get: (path, options) => request(path, options),
      post: (path, body, options) => request(path, options, body),
    } },
  }
  const pinia = createPinia()
  const store = loadStore('travel', mocks).useTravelStore(pinia)
  const collections = loadStore('collections', mocks).useCollectionsStore(pinia)
  async function init() {
    const response = store.load('A')
    assert.equal(calls[0].path, '/api/activity-center/travel/trip')
    calls[0].respond({
      dogs: [], trip: { status: 1 }, collection: { owned: 0 },
      invites: { sent: [{ uid: '12' }], received: [{ uid: '34' }] },
    })
    assert.equal(await response, true)
  }
  return { accounts, user, calls, notices, store, collections, init }
}

test('行程和纪念册即使乱序返回也分别更新，读取失败只保留失败侧的邀请名单', async () => {
  const { store, calls, init } = fixture()
  await init()
  const first = store.loadMemory('A')
  const second = store.load('A', true)
  calls[2].respond({
    trip: { status: 2 }, collection: { owned: 0 },
    invites: { degraded: true, sentFailed: true, receivedFailed: false, sent: [], received: [] },
  })
  await second
  calls[1].respond({ trip: { status: 0 }, collection: { owned: 5 }, cardInbox: [{ uid: '42' }] })
  await first
  assert.equal(store.activity.trip.status, 2)
  assert.equal(store.activity.collection.owned, 5)
  assert.deepEqual(store.activity.invites.sent, [{ uid: '12' }])
  assert.deepEqual(store.activity.invites.received, [])
  const reload = store.loadMemory('A')
  calls[3].respond({ collection: {}, cardInbox: [], cardInboxUnavailable: true, cardBookUnavailable: true })
  await reload
  assert.equal(store.activity.collection.owned, 5)
  assert.deepEqual(store.activity.cardInbox, [{ uid: '42' }])
  assert.equal(store.activity.cardInboxUnavailable, true)
})

test('切换账号再切回来，旧会话的赠卡、持卡、收件箱与藏品回包均不落盘或触发刷新', async () => {
  const { accounts, calls, notices, store, collections, init } = fixture()
  await init()
  const pending = [
    store.giftCard('A', '42', '1700001'),
    store.loadCardHolders('A', '1700001'),
    store.loadMemory('A'),
    collections.fetch('A'),
  ]
  assert.equal(await store.giftCard('B', '42', '1700001'), null)
  assert.equal(calls.length, 5)
  assert.deepEqual(calls[1].body, { uid: '42', cardId: '1700001' })
  assert.ok(calls.every(call => call.id === 'A'))
  accounts.currentAccountId = 'B'
  assert.equal(store.activity, null)
  assert.equal(store.memoryLoading, false)
  assert.deepEqual(store.pending, {})
  accounts.currentAccountId = 'A'
  calls[1].respond({ name: 'sample' })
  calls[2].respond([{ uid: '42' }])
  calls[3].respond({ cardInbox: [{ uid: '42' }] })
  calls[4].respond({ series: [{ id: 1 }] })
  await Promise.all(pending)
  assert.equal(calls.length, 5)
  assert.equal(store.activity, null)
  assert.equal(collections.data, null)
  assert.deepEqual(store.cardHolders, {})
  assert.deepEqual(notices, [])
})

test('同一账号同时查看不同卡牌时按卡片分别查询，退出后清空好友与藏品', async () => {
  const { user, calls, store, collections, init } = fixture()
  await init()
  const first = store.loadCardHolders('A', '1700001')
  const second = store.loadCardHolders('A', '1700002')
  const readCollections = collections.fetch('A')
  calls[2].respond([{ uid: '32' }])
  calls[1].respond([{ uid: '31' }])
  calls[3].respond({ series: [{ id: 1 }] })
  await Promise.all([first, second, readCollections])
  assert.deepEqual(store.cardHolders, { 1700001: [{ uid: '31' }], 1700002: [{ uid: '32' }] })
  assert.ok(collections.data)
  user.token = ''
  assert.equal(store.activity, null)
  assert.deepEqual(store.cardHolders, {})
  assert.equal(collections.data, null)
})
