import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { loadSource } from './helpers/source.mjs'
const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')
const registry = loadSource('components/activity/gameplays/index')
function store(t, name, api, account = 'a') {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  let current = account
  const stores = loadSource(`stores/${name}`, {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: value => value?.message || 'error' },
    '@/components/activity/gameplays': registry,
  }, { getItem: () => current })
  return { value: stores[name === 'commerce' ? 'useCommerceStore' : 'useActivityCenterStore'](pinia), select: id => current = id }
}
test('new activity directory bindings survive normalization as independent pages', async (t) => {
  const { value } = store(t, 'activity-center', { get: async () => ({ data: { ok: true, data: { activities: ['wish', 'happy'].map((key, i) => ({ id: String(2026092400 + i * 100), name: key, gameplayKey: key, detailTarget: key, gameplayTargets: [key] })) } } }) })
  await value.refresh('a')
  assert.deepEqual(value.activities.map(a => a.gameplayKey), ['wish', 'happy'])
  assert.deepEqual(value.activities.map(a => a.detailTarget), ['wish', 'happy'])
})
test('switching mall tabs or accounts clears stale catalog and ignores delayed replies', async (t) => {
  const requests = []
  const { value, select } = store(t, 'commerce', { get: (_url, options) => new Promise(resolve => requests.push({ options, resolve })) })
  const reply = (index, slot, marker) => requests[index].resolve({ data: { ok: true, data: { slotType: slot, currencies: [], goods: [], marker } } })
  const initial = value.fetchMall('a', 1); reply(0, 1, 'normal'); await initial
  const svip = value.fetchMall('a', 4)
  assert.equal(value.mall, null)
  const normal = value.fetchMall('a', 1); reply(2, 1, 'new'); await normal
  reply(1, 4, 'old'); await svip
  assert.equal(value.mall.marker, 'new')
  select('b'); const other = value.fetchMall('b', 1)
  assert.equal(value.mall, null)
  reply(3, 1, 'b'); await other
  assert.equal(value.mall.marker, 'b')
})

test('switching between merchant and mall ignores delayed replies and clears inactive loading', async (t) => {
  const requests = []
  const { value } = store(t, 'commerce', { get: url => new Promise(resolve => requests.push({ url, resolve })) })
  const merchant = value.fetchMystery('a')
  const mall = value.fetchMall('a', 1)
  assert.equal(value.mysteryLoading, false)
  requests[1].resolve({ data: { ok: true, data: { slotType: 1, currencies: [], goods: [] } } })
  await mall
  requests[0].resolve({ data: { ok: true, data: { active: true, npc: { id: 1 } } } })
  await merchant
  assert.equal(value.mystery, null)
  assert.equal(value.mallLoading, false)

  const oldMall = value.fetchMall('a', 4)
  const currentMerchant = value.fetchMystery('a')
  assert.equal(value.mallLoading, false)
  requests[3].resolve({ data: { ok: true, data: { active: true, npc: { id: 2 } } } })
  await currentMerchant
  requests[2].resolve({ data: { ok: false, error: 'stale mall error' } })
  await oldMall
  assert.equal(value.mystery.npc.id, 2)
  assert.equal(value.error, '')
  assert.equal(value.mysteryLoading, false)
})

test('merchant clears previous account goods and invalidates pending loads on reset', async (t) => {
  const requests = []
  const { value, select } = store(t, 'commerce', { get: () => new Promise(resolve => requests.push(resolve)) })
  const initial = value.fetchMystery('a')
  requests[0]({ data: { ok: true, data: { active: true, npc: { id: 1 } } } })
  await initial
  select('b')
  const next = value.fetchMystery('b')
  assert.equal(value.mystery, null)
  value.reset()
  assert.equal(value.mysteryLoading, false)
  requests[1]({ data: { ok: true, data: { active: true, npc: { id: 2 } } } })
  await next
  assert.equal(value.mystery, null)
})

function purchaseAction() {
  return loadSource('utils/mall-purchase').getMallPurchaseAction
}

test('mall actions distinguish stock, entitlement and current currency balances', () => {
  const action = purchaseAction()
  const goods = { purchasable: true, purchaseStatus: 'available', isFree: false, price: { id: 1004, name: '钻石', count: 5, balance: 87 }, limit: null }
  assert.equal(action(goods).label, '购买')
  assert.equal(action(goods).enabled, true)
  assert.equal(action({ ...goods, price: { id: 1002, name: '点券', count: 42, balance: 13756 } }).enabled, true)
  assert.equal(action({ ...goods, price: { ...goods.price, balance: 4 } }).label, '余额不足')
  assert.equal(action({ ...goods, price: { ...goods.price, balance: null } }).label, '余额未确认')
  for (const [purchaseStatus, label] of [['sold_out', '售罄'], ['svip_required', 'SVIP 限定'], ['owned', '已拥有'], ['ad_required', '广告领取'], ['share_required', '需先分享'], ['unavailable', '暂不可购买']]) {
    const result = action({ ...goods, purchaseStatus, purchasable: false })
    assert.equal(result.label, label)
    assert.equal(result.enabled, false)
  }
  assert.equal(action({ ...goods, isFree: true, purchaseStatus: 'sold_out', purchasable: false }).label, '已领取')
  assert.equal(action({ ...goods, purchaseStatus: undefined, limit: { remaining: 0 } }).label, '售罄')
  assert.equal(action(goods, { isSvip: false, remainingDays: 0 }).enabled, false)
})

test('delayed diamond balance cannot leak across accounts or an account round trip', async (t) => {
  const requests = []
  const { value, select } = store(t, 'commerce', { get: (url, options) => new Promise(resolve => requests.push({ url, options, resolve })) })
  const catalog = () => ({ slotType: 1, currencies: [{ id: 1004, count: 0, balanceKnown: false }], goods: [{ id: 1007, purchasable: true, price: { id: 1004, count: 5, balance: null } }] })
  const reply = (index, data) => requests[index].resolve({ data: { ok: true, data } })
  const oldA = value.fetchMall('a'); reply(0, catalog()); await Promise.resolve()
  assert.equal(requests[1].url, '/api/diamond')
  select('b')
  const b = value.fetchMall('b'); reply(2, catalog()); await Promise.resolve()
  reply(3, { diamond: 2 }); await b
  assert.equal(value.mall.currencies[0].count, 2)
  assert.equal(value.mall.goods[0].price.balance, 2)
  select('a')
  const newA = value.fetchMall('a'); reply(4, catalog()); await Promise.resolve()
  reply(5, { diamond: 99 }); await newA
  reply(1, { diamond: 87 }); await oldA
  assert.equal(value.mall.currencies[0].count, 99)
  assert.equal(value.mall.goods[0].price.balance, 99)
  assert.deepEqual(requests.map(request => request.options.headers['x-account-id']), ['a', 'a', 'b', 'b', 'a', 'a'])
})

for (const kind of ['mall', 'mystery']) {
  test(`${kind} purchase cannot update a new session or clear a later purchase after A → B → A`, async (t) => {
    const pending = []
    const { value, select } = store(t, 'commerce', {
      get: async () => ({ data: { ok: true, data: kind === 'mall'
        ? { slotType: 1, currencies: [], goods: [{ id: 12, price: { id: 1, count: 6 }, rewards: [] }] }
        : { active: true, npc: { id: 12 } } } }),
      post: () => new Promise(resolve => pending.push(resolve)),
    })
    const open = id => {
      select(id)
      value.reset()
      return kind === 'mall' ? value.fetchMall(id) : value.fetchMystery(id)
    }
    const buy = () => kind === 'mall' ? value.purchaseMall('a', value.mall.goods[0], 1) : value.purchaseMystery('a', 12)
    await open('a')
    const old = buy()
    await open('b')
    assert.equal(await buy(), false)
    await open('a')
    const current = buy()
    const result = { data: { ok: true, data: { shop: { marker: 'old' }, catalog: null } } }
    pending[0](result)
    assert.equal(await old, false)
    assert.equal(value.notice, '')
    assert.equal(kind === 'mall' ? value.purchasingGoodsId === 12 : value.mysteryPurchasing, true)
    assert.equal(kind === 'mall' ? value.mall.goods.length : value.mystery.npc.id, kind === 'mall' ? 1 : 12)
    pending[1](result)
    assert.equal(await current, true)
    assert.match(value.notice, /购买成功/)
  })
}
