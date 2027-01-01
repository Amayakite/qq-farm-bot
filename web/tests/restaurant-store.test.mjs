import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { createPinia, disposePinia } from 'pinia'
import { loadSource } from './helpers/source.mjs'

function setup(t) {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const selected = { currentAccountId: 'one' }
  const requests = []
  const request = (url, options) => new Promise(resolve => requests.push({
    url, accountId: options.headers['x-account-id'], respond: data => resolve({ data: { ok: true, data } }),
  }))
  const api = { get: request, post: (url, _, options) => request(url, options) }
  const { useRestaurantStore } = loadSource('stores/restaurant', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: error => error.message },
    '@/stores/account': { useAccountStore: () => selected },
  })
  return { store: useRestaurantStore(pinia), requests, selected }
}

test('餐厅切换账号后丢弃旧快照，旧报价不能对新账号操作', async (t) => {
  const { store, requests, selected } = setup(t)
  const old = store.load('one', 'all')
  selected.currentAccountId = 'two'
  const latest = store.load('two', 'all')
  requests[1].respond({ name: 'current' })
  await latest
  requests[0].respond({ name: 'previous' })
  await old
  assert.equal(store.state.name, 'current')
  assert.equal(await store.operate('one', 'buyMallGoods'), null)
  assert.deepEqual(requests.map(r => r.accountId), ['one', 'two'])
})

test('餐厅领取中不能重复提交，退出后迟到的操作响应不会恢复账号信息', async (t) => {
  const { store, requests } = setup(t)
  const first = store.load('one')
  requests[0].respond({ name: 'old' })
  await first
  const claim = store.operate('one', 'claimOpeningAll')
  assert.equal(await store.operate('one', 'claimOpeningAll'), null)
  assert.equal(requests.length, 2)
  assert.equal(requests[1].accountId, 'one')
  store.reset()
  requests[1].respond({ snapshot: { name: 'late' }, notice: 'late', visit: { name: 'friend' } })
  assert.equal(await claim, null)
  assert.equal(store.state, null)
  assert.equal(store.visit, null)
  assert.equal(store.notice, '')
  assert.equal(store.receivedAt, 0)
})

const { resolveRestaurantCurrencyCounts, RESTAURANT_DIAMOND_ITEM_ID } = loadSource('utils/restaurant-currency')
const DEFS = [
  { id: 1034, name: '美食金币' },
  { id: 1004, name: '钻石' },
  { id: 1035, name: '时钟' },
]
const countsOf = tiles => Object.fromEntries(tiles.map(tile => [tile.id, tile.count]))

test('餐厅货币：钻石不在餐厅背包里，数量取钻石余额，未读到时为 null', () => {
  const bag = { virtualItems: [{ itemId: 1034, count: 120 }, { itemId: 1035, count: 3600 }] }
  assert.equal(RESTAURANT_DIAMOND_ITEM_ID, 1004)
  assert.deepEqual(countsOf(resolveRestaurantCurrencyCounts(DEFS, bag, 88)), { 1034: 120, 1004: 88, 1035: 3600 })
  assert.deepEqual(countsOf(resolveRestaurantCurrencyCounts(DEFS, bag, null)), { 1034: 120, 1004: null, 1035: 3600 }, '钻石未读到不显示成 0')
  assert.equal(countsOf(resolveRestaurantCurrencyCounts(DEFS, bag, 0))[1004], 0, '0 是有效余额')
})

test('餐厅货币：背包没读到时背包货币为 null，读到但没有该货币时为 0', () => {
  assert.deepEqual(countsOf(resolveRestaurantCurrencyCounts(DEFS, null, 5)), { 1034: null, 1004: 5, 1035: null })
  assert.deepEqual(countsOf(resolveRestaurantCurrencyCounts(DEFS, { items: [] }, 5)), { 1034: 0, 1004: 5, 1035: 0 })
  const legacy = { allItems: [{ id: 1034, count: 7 }] }
  assert.equal(countsOf(resolveRestaurantCurrencyCounts(DEFS, legacy, 5))[1034], 7, '兼容 allItems 与 id 字段')
})
