<script setup lang="ts">
import type { ShopKind, StyleItem } from '@/composables/useStyleShop'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useStyleShop } from '@/composables/useStyleShop'
import { useAccountStore } from '@/stores/account'
import { useUserStore } from '@/stores/user'
import { getMallPurchaseAction } from '@/utils/mall-purchase'
import CommerceItemImage from './CommerceItemImage.vue'
import CommerceShopBar from './CommerceShopBar.vue'
import PurchaseDialog from './PurchaseDialog.vue'

const emit = defineEmits<{ busy: [value: boolean] }>()
const accounts = useAccountStore()
const user = useUserStore()
const account = computed(() => String(accounts.currentAccountId || ''))
const {
  kind, loading, busy, selected, pending, notice, error, catalog, refresh, purchase, equip,
} = useStyleShop(() => account.value, () => user.token || '')

if (useRoute().query.kind === 'pet') kind.value = 'pet'
const petsOnly = ref(false)
const priceId = ref(0)
const categories: { key: ShopKind, label: string }[] = [{ key: 'scene', label: '场景装扮' }, { key: 'pet', label: '宠物商店' }]
const modes = [
  { key: 'sale', label: '在售' },
  { key: 'owned', label: '已拥有' },
  { key: 'activity', label: '活动限定' },
] as const
const mode = ref<typeof modes[number]['key']>('sale')
const search = ref('')
const currencies = computed(() => (catalog.value?.currencies || []).map(c => ({ ...c, amount: c.balanceKnown ? c.count : null })))
const matches = (item: StyleItem) => [item.name, item.source, item.acquire, item.desc].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())
const sale = computed(() => (catalog.value?.goods ?? []).filter(matches)
  .filter(goods => (!petsOnly.value || goods.itemType === 8) && (!priceId.value || goods.price.id === priceId.value))
  .map(goods => ({ goods, action: getMallPurchaseAction(goods) })))
const inventory = computed(() => (mode.value === 'owned' ? catalog.value?.owned : catalog.value?.activity)?.filter(matches) ?? [])
const empty = computed(() => mode.value === 'sale' ? !sale.value.length : !inventory.value.length)
const emptyTitle = computed(() => search.value.trim() ? '没有匹配的物品' : mode.value === 'sale' ? '暂无在售商品' : mode.value === 'owned' ? '还没有这类物品' : '暂无活动限定物品')

function subtitle(item: StyleItem) {
  const category = ({ 8: '宠物', 9: '食物', 30: '宠物时装', 38: '旅行食物' } as Record<number, string>)[item.itemType]
  return [...new Set([category, item.source, item.acquire, item.rarity > 0 ? item.rarity + ' 星' : ''].filter(Boolean))].join(' · ')
}

watch([account, kind, () => user.token], () => {
  mode.value = 'sale'
  petsOnly.value = false
  priceId.value = 0
  search.value = ''
})
watch(pending, value => emit('busy', !!value), { flush: 'sync' })
onBeforeUnmount(() => emit('busy', false))
</script>

<template>
  <section class="style-shop" aria-label="装扮与宠物">
    <div class="kind" role="group" aria-label="商店分类">
      <button v-for="section in categories" :key="section.key" type="button" :disabled="!!pending" :aria-pressed="kind === section.key" @click="kind = section.key">
        {{ section.label }}
      </button>
    </div>
    <div class="shop-tools">
      <label class="search">
        <span class="i-carbon-search" />
        <input v-model="search" type="search" placeholder="搜索名称或活动" aria-label="搜索名称或活动">
      </label>
      <CommerceShopBar :currencies="currencies" :loading="loading" :disabled="!!pending || !account" refresh-label="刷新商店" @refresh="refresh" />
    </div>
    <nav class="subnav" aria-label="物品范围">
      <button v-for="m in modes" :key="m.key" type="button" :aria-pressed="mode === m.key" :disabled="!!pending" @click="mode = m.key">
        {{ m.label }}
      </button>
    </nav>
    <div v-if="mode === 'sale' && kind === 'pet'" class="flex flex-wrap items-center gap-4 text-sm">
      <label class="flex items-center gap-2"><input v-model="petsOnly" type="checkbox">只看宠物</label>
      <select v-model="priceId" class="rounded-lg bg-transparent px-2 py-1" aria-label="购买货币">
        <option :value="0">全部货币</option>
        <option v-for="c in currencies" :key="c.id" :value="c.id">{{ c.name }}</option>
      </select>
    </div>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert">{{ error }} <BaseButton variant="text" :disabled="busy" @click="refresh">刷新</BaseButton></p>
    <p v-else-if="catalog?.warning" role="status">{{ catalog.warning }}</p>
    <p v-if="!account" class="empty">请先选择游戏账号</p>
    <div v-else-if="loading && !catalog" class="grid gap-3 sm:grid-cols-2" role="status">
      <span class="sr-only">正在读取商店…</span>
      <div v-for="n in 4" :key="n" class="h-24 rounded-xl bg-gray-400/10 motion-safe:animate-pulse" />
    </div>
    <template v-else-if="catalog">
      <p v-if="mode === 'activity'" class="hint">这里列出曾经的获得方式，开放时间以游戏内为准。</p>
      <p v-if="empty" class="empty">{{ emptyTitle }}</p>
      <ul v-else-if="mode === 'sale'" class="products">
        <li v-for="{ goods, action } in sale" :key="goods.id">
          <CommerceItemImage :src="goods.image || goods.rewards[0]?.image" :alt="goods.name" />
          <div class="details">
            <strong>{{ goods.name }}<template v-if="(goods.rewards[0]?.count ?? 0) > 1"> × {{ goods.rewards[0]?.count }}</template></strong>
            <small v-if="subtitle(goods)">{{ subtitle(goods) }}</small>
            <span v-if="!goods.isFree && goods.price.id" class="price">
              <img v-if="goods.price.image" :src="goods.price.image" alt="">
              {{ goods.price.count.toLocaleString() }} {{ goods.price.name }}
            </span>
            <small v-if="!action.enabled && action.reason !== action.label && !goods.owned">{{ action.reason }}</small>
          </div>
          <BaseButton v-if="action.enabled" variant="secondary" :disabled="busy || !!error" :aria-label="action.label + goods.name" @click="selected = goods">
            {{ action.label }}
          </BaseButton>
          <small v-else class="status">{{ goods.equipped ? '使用中' : action.label }}</small>
        </li>
      </ul>
      <ul v-else class="products">
        <li v-for="item in inventory" :key="item.itemId">
          <CommerceItemImage :src="item.image" :alt="item.name" />
          <div class="details">
            <strong>{{ item.name }}</strong>
            <small v-if="subtitle(item)">{{ subtitle(item) }}</small>
          </div>
          <small v-if="item.equipped" class="status current"><span class="i-carbon-checkmark" /> 使用中</small>
          <BaseButton v-else-if="kind === 'scene' && item.owned && item.slotType > 0 && mode === 'owned'" variant="secondary" :disabled="busy || !!error" :aria-label="'换上' + item.name" @click="equip(item)">
            换上
          </BaseButton>
          <small v-else-if="item.owned" class="status">已拥有</small>
        </li>
      </ul>
    </template>
    <Teleport to="body">
      <PurchaseDialog :open="!!selected" :goods="selected" :cap="selected?.maxCount" :pending="!!pending" @close="selected = null" @confirm="purchase" />
    </Teleport>
  </section>
</template>

<style scoped>
.style-shop { color: var(--ui-ink); width: 100%; min-width: 0; padding-bottom: 24px; }
.kind, .subnav, .search, .shop-tools, .price, .products li { display: flex; align-items: center; }
.kind { max-width: 390px; margin: 0 auto 16px; padding: 3px; background: var(--ui-border); border-radius: 12px; }
.kind button, .subnav button { min-height: 41px; padding: 0 12px; font-size: 15px; }
.kind button { flex: 1; border-radius: 9px; }
.kind button[aria-pressed=true] { background: var(--ui-surface-solid); font-weight: 600; box-shadow: var(--ui-shadow-sm); }
.shop-tools { gap: 12px; flex-wrap: wrap; justify-content: space-between; }
.search { min-width: 140px; max-width: 420px; flex: 1; gap: 8px; background: var(--ui-surface-solid); color: var(--ui-muted); border-radius: 11px; padding: 0 12px; }
.search input { background: none; color: var(--ui-ink); min-height: 43px; width: 100%; min-width: 0; outline: none; }
.search:focus-within { outline: 2px solid var(--ui-primary); }
.subnav { gap: 16px; margin: 10px 0; }
.subnav button { padding: 0 4px; border-bottom: 2px solid transparent; color: var(--ui-muted); }
.subnav button[aria-pressed=true] { color: var(--ui-primary); border-color: currentColor; font-weight: 600; }
.products { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 338px), 1fr)); gap: 12px; padding: 0; list-style: none; }
.products li { gap: 14px; background: var(--ui-surface-solid); padding: 16px; border-radius: var(--ui-radius-card); }
.details { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.details strong { font-size: 16px; font-weight: 600; }
.details small, .status, .empty, .hint { display: block; font-size: 13px; color: var(--ui-muted); line-height: 1.65; }
.status { max-width: 6em; text-align: right; }
.price, .current { color: var(--ui-primary); gap: 4px; font-size: 14px; font-weight: 550; }
.price img { height: 18px; width: 18px; object-fit: contain; }
p { padding: 4px 0 14px; }
p[role=alert] { color: var(--ui-danger); }
.empty { padding: 48px 0; text-align: center; font-size: 15px; }
@media (max-width: 680px) {
  .products { gap: 0; overflow: hidden; border-radius: var(--ui-radius-card); }
  .products li { gap: 10px; border-radius: 0; padding: 14px 12px; }
  .products li + li { border-top: 1px solid var(--ui-border); }
  .products :deep(.item-image--md) { width: 48px; height: 48px; }
}
</style>
