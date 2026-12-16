import type { MallCatalogDto, MallGoodsDto } from '@/stores/commerce'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { getMallPurchaseAction } from '@/utils/mall-purchase'

export type ShopKind = 'scene' | 'pet'
export interface StyleItem {
  itemId: number
  skinId: number
  slotType: number
  itemType: number
  name: string
  image: string
  rarity: number
  desc: string
  source: string
  acquire: string
  owned: boolean
  equipped: boolean
}

export type StyleGoods = StyleItem & MallGoodsDto & { maxCount: number }
interface Catalog extends Omit<MallCatalogDto, 'goods'> {
  kind: ShopKind
  goods: StyleGoods[]
  owned: StyleItem[]
  activity: StyleItem[]
  warning?: string
}

export function useStyleShop(account: () => string, identity: () => string) {
  const kind = ref<ShopKind>('scene')
  const catalog = shallowRef<Catalog | null>(null)
  const selected = shallowRef<StyleGoods | null>(null)
  const loading = ref(false)
  const pending = ref('')
  const error = ref('')
  const notice = ref('')
  const busy = computed(() => loading.value || !!pending.value)
  const path = '/api/style-shop'
  let generation = 0
  let query: AbortController | undefined

  const options = () => ({ headers: { 'x-account-id': account() }, skipErrorToast: true, timeout: 30000 })
  const valid = (data?: Catalog) => data?.kind === kind.value && Array.isArray(data?.goods)
  async function refresh() {
    if (!account() || !identity() || busy.value)
      return
    const current = ++generation
    selected.value = null
    loading.value = true
    error.value = ''
    query = new AbortController()
    try {
      const { data } = await api.get(path, { ...options(), signal: query.signal, params: { kind: kind.value } })
      if (current !== generation)
        return
      if (!data?.ok || !valid(data.data))
        throw new Error(data?.error || '未读取到商城数据')
      catalog.value = data.data
    }
    catch (reason) {
      if (current === generation)
        error.value = getApiErrorMessage(reason, '暂时无法读取商城')
    }
    finally {
      if (current === generation)
        loading.value = false
    }
  }

  function reset() {
    generation++
    query?.abort()
    catalog.value = selected.value = null
    pending.value = error.value = notice.value = ''
    loading.value = false
  }

  watch([account, identity, kind], () => {
    reset()
    void refresh()
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(reset)

  async function submit(operation: 'purchase' | 'equip', body: Record<string, unknown>, label: string) {
    if (!account() || !identity() || busy.value || error.value)
      return
    const current = generation
    pending.value = operation
    notice.value = ''
    try {
      const { data } = await api.post(path + '/' + operation, body, options())
      if (current !== generation)
        return
      if (!data?.ok)
        throw new Error(data?.error || '操作结果未确认，请刷新后核对')
      notice.value = label
      if (operation === 'purchase' && valid(data.data?.catalog)) {
        catalog.value = data.data.catalog
        return
      }
      // 装配或购买完成但未附带商品列表时，只回读，绝不重复购买。
      selected.value = null
      pending.value = ''
      await refresh()
    }
    catch (reason: any) {
      if (current === generation) {
        error.value = !reason?.response && (reason?.isAxiosError || reason?.code === 'ECONNABORTED')
          ? '未收到操作结果，请先刷新核对，避免重复操作'
          : getApiErrorMessage(reason, '请刷新后核对结果')
      }
    }
    finally {
      if (current === generation) {
        selected.value = null
        pending.value = ''
      }
    }
  }

  function purchase(count: number) {
    const offer = selected.value
    if (!offer || !catalog.value?.goods.includes(offer) || !getMallPurchaseAction(offer).enabled
      || !Number.isSafeInteger(count) || count < 1 || count > offer.maxCount)
      return
    const expectedOffer = {
      price: { id: offer.price.id, count: offer.price.count },
      rewards: offer.rewards.map(({ id, count }) => ({ id, count })),
    }
    return submit('purchase', { kind: kind.value, goodsId: offer.id, count, expectedOffer },
      (offer.isFree ? '已领取' : '已购买') + ` ${offer.name} × ${count}`)
  }

  function equip(item: StyleItem) {
    if (kind.value !== 'scene' || !catalog.value?.owned.includes(item) || item.equipped || !item.owned || item.slotType <= 0 || item.skinId <= 0)
      return
    return submit('equip', { skinId: item.skinId, slotType: item.slotType }, '已换上 ' + item.name)
  }
  return { kind, loading, busy, selected, pending, notice, error, catalog, refresh, purchase, equip }
}
