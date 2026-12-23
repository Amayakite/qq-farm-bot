<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MallCatalogPanel from '@/components/commerce/MallCatalogPanel.vue'
import MysteryShopPanel from '@/components/commerce/MysteryShopPanel.vue'
import RareShopPanel from '@/components/commerce/RareShopPanel.vue'
import PageTabs from '@/components/PageTabs.vue'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'

type MallTab = 'mall' | 'svip' | 'mystery' | 'limited' | 'props' | 'style' | 'rare'

const StyleShopPanel = defineAsyncComponent(() => import('@/components/commerce/StyleShopPanel.vue'))
const changingStyle = ref(false)
const route = useRoute()
const router = useRouter()
const commerce = useCommerceStore()
const account = useAccountStore()
const { purchasingGoodsId, mysteryPurchasing, rareRefreshing, rarePurchasingIndex } = storeToRefs(commerce)
watch(() => account.currentAccountId, commerce.reset, { flush: 'sync' })
onBeforeUnmount(commerce.reset)
const tabs: Array<{ key: MallTab, label: string, icon: string }> = [
  { key: 'mall', label: '游戏商城', icon: 'i-carbon-shopping-bag' },
  { key: 'style', label: '装扮与宠物', icon: 'i-carbon-paint-brush' },
  { key: 'limited', label: '限时商店', icon: 'i-carbon-timer' },
  { key: 'props', label: '道具商店', icon: 'i-carbon-store' },
  { key: 'rare', label: '稀有', icon: 'i-carbon-flash' },
  { key: 'svip', label: 'SVIP 专属商城', icon: 'i-carbon-diamond-outline' },
  { key: 'mystery', label: '神秘商人', icon: 'i-carbon-store' },
]
const activeTab = computed<MallTab>(() => tabs.find(tab => tab.key === route.query.tab)?.key ?? 'mall')
const purchasing = computed(() => purchasingGoodsId.value !== null || mysteryPurchasing.value || rareRefreshing.value || rarePurchasingIndex.value !== null || changingStyle.value)

function selectTab(tab: MallTab) {
  if (purchasing.value || tab === activeTab.value)
    return
  router.replace({ query: { ...route.query, tab: tab === 'mall' ? undefined : tab }, hash: route.hash })
}
</script>

<template>
  <div class="mall-page page-stack">
    <PageTabs :value="activeTab" @update:value="selectTab">
      <NTab v-for="tab in tabs" :key="tab.key" :name="tab.key" :disabled="purchasing && activeTab !== tab.key">
        <span class="inline-flex items-center gap-2">
          <span :class="tab.icon" />
          {{ tab.label }}
        </span>
      </NTab>
    </PageTabs>

    <MysteryShopPanel v-if="activeTab === 'mystery'" />
    <RareShopPanel v-else-if="activeTab === 'rare'" />
    <StyleShopPanel v-else-if="activeTab === 'style'" @busy="changingStyle = $event" />
    <MallCatalogPanel v-else :slot-type="activeTab === 'svip' ? 4 : activeTab === 'limited' ? 5 : 1" :props-shop="activeTab === 'props'" />
  </div>
</template>

<style scoped>
.mall-page {
  min-height: 100%;
  color: var(--ui-ink);
}
</style>
