<script setup lang="ts">
import type { AutomationConfig } from '@/stores/setting'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const settings = defineModel<AutomationConfig>({ required: true })
const currencies = [
  ['poop', '粑粑'],
  ['pinecone', '松果'],
  ['ticket', '金券'],
] as const
const cans = [['normal', '普通罐头'], ['organic', '有机罐头']] as const
const pens = [{ label: '全部栏舍', value: 'all' }, { label: '只加速窝', value: 'coop' }, { label: '只加速棚', value: 'shed' }]
const stages = [
  { label: '可喂养时就用', value: 'any' },
  { label: '仅最长阶段', value: 'longest' },
  { label: '幼年期', value: 'infant' },
  { label: '成长期 · 加速到生产期', value: 'to_production' },
  { label: '生产期', value: 'production' },
  { label: '成熟期', value: 'mature' },
  { label: '成熟期 · 距收获 10 分钟内', value: 'near_harvest' },
]
</script>

<template>
  <section class="resource-group">
    <h4>仓鼠集市</h4>
    <BaseSwitch v-model="settings.ranch_market_discount_only" label="松果兑换化肥时只买折扣商品" />
    <BaseSwitch v-model="settings.ranch_market_all" label="每轮兑换全部商品" />
    <template v-if="settings.ranch_market_all">
      <p>只使用下方有每日额度的货币。额度为 0 时不花该货币。每轮每种商品单独计数。</p>
      <BaseInput v-model.number="settings.ranch_market_per_item" label="每轮每种商品最多兑换（次）" type="number" min="1" max="999" />
    </template>
    <template v-else>
      <div class="resource-grid">
        <BaseSwitch v-model="settings.ranch_market_organic_poop" label="粑粑兑换有机化肥" />
        <BaseSwitch v-model="settings.ranch_market_organic_pinecone" label="松果兑换有机化肥" />
      </div>
      <p>优先兑换时长更长的有机化肥。每日上限为 0 时不限额，不使用金券。</p>
    </template>
    <details :open="!!settings.ranch_market_all">
      <summary>每日额度与余额保留</summary>
      <template v-for="[kind, label] in currencies" :key="kind">
        <div v-if="settings.ranch_market_all || kind !== 'ticket'" class="resource-grid mt-2">
          <BaseInput v-model.number="settings[`ranch_market_${kind}_daily`]" :label="`${label} · 每日上限`" type="number" min="0" max="1000000000" />
          <BaseInput v-model.number="settings[`ranch_market_${kind}_reserve`]" :label="`${label} · 至少保留`" type="number" min="0" max="1000000000" />
        </div>
      </template>
    </details>
  </section>
  <section class="resource-group">
    <h4>罐头加速</h4>
    <BaseSelect v-model="settings.ranch_feed_housing" label="加速范围" :options="pens" />
    <BaseSwitch v-model="settings.ranch_fill_cans" label="从库存自动补充罐头桶" />
    <div v-if="settings.ranch_fill_cans" class="resource-grid">
      <BaseSwitch v-for="[kind, label] in cans" :key="kind" v-model="settings[`ranch_fill_${kind}`]" :label="`补充${label}`" />
    </div>
    <div class="resource-grid">
      <div v-for="[kind, label] in cans" :key="kind" class="grid content-start gap-2">
        <BaseSwitch v-model="settings[`ranch_feed_${kind}`]" :label="`用${label}加速`" />
        <BaseSelect v-model="settings[`ranch_feed_${kind}_stage`]" :label="`${label}使用时机`" :options="stages" :disabled="!settings[`ranch_feed_${kind}`]" />
      </div>
    </div>
    <details>
      <summary>每日上限与库存保留</summary>
      <p>加速按分钟，补充按件。每日上限为 0 时不限量。保留量只约束自动操作。</p>
      <div v-for="[kind, label] in cans" :key="kind" class="mt-3">
        <h5>{{ label }}</h5>
        <div class="resource-grid mt-2">
          <BaseInput v-model.number="settings[`ranch_feed_${kind}_daily`]" label="每日加速（分钟）" type="number" min="0" max="1000000000" />
          <BaseInput v-model.number="settings[`ranch_feed_${kind}_reserve`]" label="桶内保留（分钟）" type="number" min="0" max="1000000000" />
          <BaseInput v-model.number="settings[`ranch_fill_${kind}_daily`]" label="每日补充（件）" type="number" min="0" max="1000000000" />
          <BaseInput v-model.number="settings[`ranch_fill_${kind}_reserve`]" label="库存保留（件）" type="number" min="0" max="1000000000" />
        </div>
      </div>
    </details>
  </section>
</template>

<style scoped>
.resource-group {
  display: grid;
  gap: 12px;
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--ui-border);
}
.resource-group h4, .resource-group h5 { font-weight: 600; }
.resource-group p { color: var(--ui-muted); font-size: 12px; line-height: 1.6; }
.resource-group summary { cursor: pointer; padding: 6px 0; color: var(--ui-primary); font-size: 14px; }
.resource-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
  gap: 12px;
}
</style>
