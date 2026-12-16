import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { loadSource } from './helpers/source.mjs'

const require = createRequire(import.meta.url)
const { effectScope, ref } = require('vue')
const settle = () => new Promise(resolve => setImmediate(resolve))
const scene = { name: '远山', owned: true, equipped: false, skinId: 20, slotType: 4 }
const food = { id: 50, maxCount: 3, name: '旅行食物', rewards: [{ id: 6020, count: 5 }], price: { id: 1001, count: 8, balance: 32 }, purchasable: true }
const reply = data => ({ data: { ok: true, data } })
const sample = (kind, marker) => ({ marker, kind, goods: kind === 'pet' ? [food] : [], owned: kind === 'scene' ? [scene] : [] })

function setup(t) {
  const account = ref('one')
  const identity = ref('tenant')
  const reads = []
  const writes = []
  const api = {
    get: (url, options) => new Promise(resolve => reads.push({ url, options, finish: marker => resolve(reply(sample(options.params.kind, marker))) })),
    post: (url, payload, options) => new Promise((resolve, reject) => writes.push({ url, payload, options, resolve, reject })),
  }
  const { useStyleShop } = loadSource('composables/useStyleShop', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: e => e.message },
    '@/utils/mall-purchase': loadSource('utils/mall-purchase'),
  })
  const scope = effectScope()
  t.after(() => scope.stop())
  const shop = scope.run(() => useStyleShop(() => account.value, () => identity.value))
  return { shop, account, identity, reads, writes }
}

test('商城只接收当前租户、账号、商店的响应，切回原账号也不能复用旧报价', async (t) => {
  const { shop, account, identity, reads, writes } = setup(t)
  shop.kind.value = 'pet'
  account.value = 'two'
  account.value = 'one'
  reads[3].finish('fresh')
  reads[0].finish('stale')
  reads[1].finish('stale')
  reads[2].finish('stale')
  await settle()
  assert.equal(shop.catalog.value.marker, 'fresh')
  assert.equal(reads[2].options.headers['x-account-id'], 'two')
  shop.selected.value = food
  identity.value = 'other'
  assert.equal(shop.selected.value, null)
  assert.equal(shop.catalog.value, null)
  await shop.purchase(1)
  assert.equal(writes.length, 0)
})

test('换装要求已拥有且槽位匹配，写成功后只回读一次', async (t) => {
  const { shop, reads, writes } = setup(t)
  reads[0].finish('mine')
  await settle()
  await shop.equip({ ...scene, slotType: 3 })
  assert.equal(writes.length, 0)
  const p = shop.equip(scene)
  assert.deepEqual(writes[0].payload, { skinId: 20, slotType: 4 })
  writes[0].resolve(reply({ equipped: [scene] }))
  await settle()
  reads[1].finish('after')
  await p
  assert.equal(shop.catalog.value.marker, 'after')
  assert.equal(writes.length, 1)
})

test('购买须传当前报价，限制单笔数量，发送后禁止连点，超时仅允许刷新核对', async (t) => {
  const { shop, reads, writes } = setup(t)
  shop.kind.value = 'pet'
  reads[1].finish('pet')
  await settle()
  shop.selected.value = food
  await shop.purchase(4)
  await shop.purchase(1.5)
  assert.equal(writes.length, 0)
  const p = shop.purchase(2)
  await shop.purchase(2)
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].payload, {
    kind: 'pet', goodsId: 50, count: 2, expectedOffer: { price: { id: 1001, count: 8 }, rewards: [{ id: 6020, count: 5 }] },
  })
  writes[0].reject({ code: 'ECONNABORTED' })
  await p
  assert.match(shop.error.value, /刷新/)
  assert.equal(shop.selected.value, null)
  shop.selected.value = food
  await shop.purchase(2)
  assert.equal(writes.length, 1)
})
