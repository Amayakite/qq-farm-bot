import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { createPinia, disposePinia } from 'pinia'
import { createSSRApp, reactive, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { loadComponent, loadSource } from './helpers/source.mjs'

function setup(t, catalog) {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const requests = []
  const api = {
    get: async () => ({ data: { ok: true, data: structuredClone(catalog) } }),
    post: async (url, body, options) => {
      requests.push({ url, body, account: options.headers['x-account-id'] })
      return { data: { ok: true, data: { catalog: null } } }
    },
  }
  const { useCommerceStore } = loadSource('stores/commerce', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: error => error.message },
  }, { getItem: () => 'a' })
  return { store: useCommerceStore(pinia), requests }
}

// 从模板取得卡片和弹窗的事件处理函数，直接传 store.mall.goods[0] 会绕开卡片转换。
async function renderPanel(store, props, query = {}) {
  let buy, confirm
  const empty = () => null
  const panel = loadComponent('components/commerce/MallCatalogPanel', {
    'vue-router': { useRoute: () => ({ query }) },
    'naive-ui/es/button': {
      NButton(props, { slots }) {
        if (slots.default().some(node => ['购买', '领取'].includes(node.children?.trim())))
          buy = props.onClick
        return null
      },
    },
    '@/components/commerce/CommerceItemImage.vue': empty,
    '@/components/commerce/CommerceShopBar.vue': empty,
    '@/components/ui/EmptyState.vue': empty,
    '@/components/commerce/PurchaseDialog.vue': (props) => {
      confirm = props.onConfirm
      return null
    },
    '@/stores/account': { useAccountStore: () => reactive({ currentAccountId: ref('a') }) },
    '@/stores/commerce': { useCommerceStore: () => store },
    '@/stores/toast': { useToastStore: () => ({ success: empty, error: assert.fail }) },
    '@/utils/mall-purchase': loadSource('utils/mall-purchase'),
  })
  await renderToString(createSSRApp(panel, props))
  return { buy, confirm }
}

const goods = {
  id: 12,
  name: '化肥',
  purchasable: true,
  price: { id: 1002, count: 42, balance: 1000 },
  rewards: [{ id: 108, name: '化肥', count: 2 }],
}

for (const [name, slotType, propsShop, isFree] of [
  ['游戏商城', 1, false, false],
  ['限时商店', 5, false, false],
  ['SVIP 商城', 4, false, false],
  ['道具商店', 1, true, false],
  ['免费领取', 1, false, true],
]) {
  test(`${name}从商品卡片选择后连续确认只提交一次，保留账号、价格与奖励`, async (t) => {
    const price = { id: 1002, count: isFree ? 0 : 42 }
    const offer = { ...goods, isFree, price: { ...goods.price, ...price } }
    const catalog = { slotType, shopId: propsShop ? 4 : undefined, membership: { isSvip: true }, currencies: [], goods: [offer] }
    const { store, requests } = setup(t, catalog)
    await store.fetchMall('a', slotType, propsShop)
    const { buy, confirm } = await renderPanel(store, { slotType, propsShop })
    const count = isFree ? 1 : 2
    buy()
    await Promise.all([confirm(count), confirm(count)])
    const rewards = [{ id: 108, count: 2 }]
    assert.deepEqual(requests, [{
      url: propsShop ? '/api/props-shop/purchase' : '/api/game-mall/purchase',
      account: 'a',
      body: { goodsId: 12, count, slotType, expectedPrice: { ...price, rewards }, ...(propsShop ? { expectedOffer: { price, rewards } } : {}) },
    }])
    assert.match(store.notice, /购买成功/)
  })
}

test('刷新目录后不能拿同 ID 的旧商品下单', async (t) => {
  const catalog = { slotType: 1, currencies: [], goods: [goods] }
  const { store, requests } = setup(t, catalog)
  await store.fetchMall('a')
  const oldOffer = store.mall.goods[0]
  catalog.goods = [{ ...goods, price: { ...goods.price, count: 90 } }]
  await store.fetchMall('a')
  assert.equal(await store.purchaseMall('a', oldOffer, 1), false)
  assert.equal(requests.length, 0)
})

for (const [category, id] of [['pet', 90004], ['fertilizer', 80011]]) {
  test(`${category} 分类在奖励名称缺失时按道具编号筛选并保留购买校验`, async (t) => {
    const offer = { ...goods, name: '礼包', rewards: [{ id, name: '', count: 2 }] }
    const other = { ...offer, id: 13, rewards: [{ id: 80021, name: '罐头', count: 1 }] }
    const { store, requests } = setup(t, { slotType: 1, currencies: [], goods: [offer, other] })
    await store.fetchMall('a')
    const { buy, confirm } = await renderPanel(store, { slotType: 1 }, { category })
    buy()
    await confirm(1)
    assert.equal(requests[0].body.goodsId, 12)
    assert.deepEqual(requests[0].body.expectedPrice.rewards, [{ id, count: 2 }])
  })
}
