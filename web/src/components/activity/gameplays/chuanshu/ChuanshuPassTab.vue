<script setup lang="ts">
import type { TravelPassDto, TravelPassTierDto } from '@/stores/travel'
import { computed } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  pass: TravelPassDto | null
  pending?: boolean
  closed?: boolean
}>()
const emit = defineEmits<{ claim: [] }>()
const tiers = computed(() => props.pass?.tiers ?? [])
const claimable = computed(() => new Set(props.closed ? [] : props.pass?.claimable ?? []))
const claimed = computed(() => tiers.value.filter(tier => tier.state === 3).length)
const next = computed(() => tiers.value.find(tier => tier.state === 1))

function target(tier: TravelPassTierDto) {
  return tier.conditions.find(row => row.target > 0)?.target ?? 0
}

function stateLabel(tier: TravelPassTierDto) {
  if (tier.state === 3)
    return '已领取'
  if (props.closed)
    return '已结束'
  if (claimable.value.has(tier.id))
    return '可领取'
  return tier.state === 1 ? '未达成' : '暂不可领'
}
</script>

<template>
  <section v-if="pass" class="pass">
    <header class="score">
      <div>
        <strong>{{ pass.progress.toLocaleString('zh-CN') }}</strong> 积分
        <p v-if="next && !closed && target(next) > pass.progress">
          距第 {{ next.id }} 档还差 {{ (target(next) - pass.progress).toLocaleString('zh-CN') }} 分
        </p>
        <p v-else>已领取 {{ claimed }} / {{ tiers.length }} 档</p>
      </div>
      <BaseButton v-if="!closed" :loading="pending" :disabled="!claimable.size" @click="emit('claim')">
        {{ claimable.size ? `领取 ${claimable.size} 档` : '暂无可领取' }}
      </BaseButton>
    </header>

    <p v-if="pass.costs?.length" class="advanced">
      <span>{{ pass.unlocked ? '进阶已解锁' : '进阶未解锁' }}</span>
      <span v-if="!pass.unlocked && !closed">游戏内解锁需 {{ pass.costs.map(item => item.name + ' × ' + item.count).join('、') }}</span>
    </p>
    <!-- 每档回包只有一组 reward。解锁状态属于整个纪行，不据此复制奖励。 -->
    <ol v-if="tiers.length" class="tiers">
      <li v-for="tier in tiers" :key="tier.id">
        <div class="level">
          <b>第 {{ tier.id }} 档</b>
          <p>{{ target(tier) ? target(tier).toLocaleString('zh-CN') + ' 分' : '无门槛' }}</p>
        </div>
        <div class="rewards">
          <div v-for="(item, index) in tier.rewards" :key="index" class="item">
            <CommerceItemImage v-if="item.image" :src="item.image" alt="" size="sm" />
            <span>{{ item.name || '物品 ' + item.id }} × {{ Number(item.count).toLocaleString('zh-CN') }}</span>
          </div>
          <span v-if="!tier.rewards.length" class="muted">奖励待公布</span>
        </div>
        <span class="state" :class="{ ready: claimable.has(tier.id), done: tier.state === 3 }">
          <span v-if="tier.state === 3" class="i-carbon-checkmark" aria-hidden="true" />{{ stateLabel(tier) }}
        </span>
      </li>
    </ol>
    <p v-else class="empty">本期暂无奖励档位</p>
  </section>
</template>

<style scoped>
.pass { max-width: 840px; margin: auto; padding-bottom: 18px; font-size: 14px; color: var(--ui-ink); }
.score, .tiers { background: var(--ui-surface-solid); border-radius: var(--ui-radius-card); }
.score, .advanced, .tiers li, .item, .state { display: flex; align-items: center; gap: 12px; }
.score { justify-content: space-between; position: sticky; top: 0; z-index: 1; padding: 15px 16px; box-shadow: var(--ui-shadow-sm); }
.score strong { font-size: 24px; line-height: 1.2; letter-spacing: -.02em; }
p, .muted, .state { color: var(--ui-muted); font-size: 13px; line-height: 1.55; }
.advanced { margin: 12px 4px 0; flex-wrap: wrap; gap: 6px 16px; }
.tiers { padding: 0 16px; margin-top: 14px; list-style: none; }
.tiers li { min-height: 70px; padding: 14px 0; }
.tiers li + li { border-top: 1px solid var(--ui-border); }
.level { flex: 0 0 77px; font-variant-numeric: tabular-nums; }
.item { gap: 6px; overflow-wrap: anywhere; }
.item + .item { margin-top: 5px; }
.state { margin-left: auto; flex: none; gap: 2px; }
.ready { color: var(--ui-primary); font-weight: 600; }
.done { color: var(--ui-success, var(--ui-primary)); }
.empty { padding: 32px; text-align: center; }
@media (max-width: 480px) {
  .tiers { padding: 0 12px; }
  .tiers li { gap: 7px; }
  .level { flex-basis: 58px; }
  .item :deep(.item-image) { width: 26px; height: 26px; border: none; }
}
</style>
