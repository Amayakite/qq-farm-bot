<script setup lang="ts">
import type { ActivityDirectoryItemDto } from '@/stores/activity-center'
import { computed, ref } from 'vue'
import { activityPages } from '@/components/activity/gameplays'
import { activityGroup, activityPeriod, directoryAction } from '@/components/activity/gameplays/directory'
import PetMascot from './PetMascot.vue'

const props = defineProps<{
  entry: ActivityDirectoryItemDto
  now: number
  opening: string
  editions?: number
}>()
const emit = defineEmits<{ open: [entry: ActivityDirectoryItemDto] }>()
const expanded = ref(false)
const group = computed(() => activityGroup(props.entry, props.now))
const action = computed(() => directoryAction(props.entry, props.now))
const page = computed(() => props.entry.gameplayKey ? activityPages[props.entry.gameplayKey] : undefined)
const sources = { activity: '游戏内活动说明', group: '游戏内活动组说明', child: '游戏内子活动说明', supplement: '面板补充说明' }

function activate() {
  if (action.value === 'rules')
    expanded.value = !expanded.value
  else if (action.value === 'open' && !props.opening)
    emit('open', props.entry)
}
</script>

<template>
  <div class="entry" :class="{ past: group === 'past' }">
    <component
      :is="action === 'none' ? 'div' : 'button'"
      :type="action === 'none' ? undefined : 'button'"
      :aria-expanded="action === 'rules' ? expanded : undefined"
      :aria-disabled="action === 'open' && opening ? 'true' : undefined"
      :title="'活动编号 ' + entry.activityIds.join('、')"
      class="entry-row"
      @click="activate"
    >
      <span v-if="group !== 'past'" class="art" aria-hidden="true">
        <PetMascot v-if="entry.gameplayKey === 'pet'" stage="puppy" />
        <img v-else-if="page?.image" :src="page.image" alt="" width="38" height="38">
        <span v-else :class="page?.icon || 'i-carbon-calendar'" />
      </span>
      <span class="caption">
        <strong>
          {{ entry.name || '活动 ' + entry.id }}
          <small v-if="editions && editions > 1">共 {{ editions }} 期</small>
        </strong>
        <span>{{ activityPeriod(entry, now) }}</span>
        <span v-if="group === 'game' && entry.gameSummary" class="event-summary">{{ entry.gameSummary }}</span>
        <span v-if="group === 'past'">{{ entry.activityIds.join(' · ') }}</span>
      </span>
      <span v-if="action === 'open'" class="action">
        <template v-if="opening === entry.id">
          打开中<span class="i-carbon-circle-dash spinning" aria-hidden="true" />
        </template>
        <template v-else>
          进入<span class="i-carbon-chevron-right" aria-hidden="true" />
        </template>
      </span>
      <span v-else-if="action === 'rules'" class="action">
        {{ expanded ? '收起' : '查看说明' }}
        <span class="i-carbon-chevron-down" :class="{ expanded }" aria-hidden="true" />
      </span>
      <span v-else-if="group === 'game'" class="annotation">游戏内查看</span>
    </component>
    <div v-if="action === 'rules' && expanded && entry.rules" class="rules">
      <strong v-if="entry.rules.title">{{ entry.rules.title }}</strong>
      <p v-for="(line, index) in entry.rules.paragraphs" :key="index">
        {{ line }}
      </p>
      <footer>
        <span>{{ sources[entry.rulesSource || 'activity'] }}<template v-if="entry.type"> · 类型 {{ entry.type }}</template></span>
        <span v-if="group !== 'past'">参与和领奖请前往游戏内</span>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.entry .caption .event-summary {
  color: var(--ui-primary);
  font-weight: 500;
}

.entry {
  position: relative;
}

.entry + .entry::before {
  position: absolute;
  content: '';
  inset: 0 0 auto calc(var(--group-inset) + 58px);
  border-top: 1px solid var(--ui-border);
}

.entry-row {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 54px;
  padding: 14px var(--group-inset);
  color: inherit;
  text-align: left;
}

button.entry-row:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: -3px;
  border-radius: 10px;
}

button.entry-row:active {
  background: var(--ui-primary-soft);
}

@media (hover: hover) {
  button.entry-row:hover {
    background: var(--ui-primary-soft);
  }
}

.art {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  color: var(--ui-primary);
  font-size: 22px;
  background: var(--ui-primary-soft);
  border-radius: 12px;
}

.art img,
.art svg {
  object-fit: contain;
  width: 38px;
  height: 38px;
}

.caption {
  display: grid;
  flex: 1;
  gap: 4px;
  min-width: 0;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

strong {
  font-size: 16px;
  font-weight: var(--fw-600);
}

.annotation,
small,
.caption > span,
.rules footer {
  color: var(--ui-muted);
  font-size: 13px;
  font-weight: 400;
}

.action {
  display: inline-flex;
  align-items: center;
  color: var(--ui-primary);
  font-size: 14px;
  gap: 4px;
}

.expanded {
  transform: rotate(180deg);
}

.past + .past::before {
  left: var(--group-inset);
}

.past .entry-row {
  padding-block: 12px;
}

.past strong {
  font-size: 14px;
  font-weight: var(--fw-500);
}

.past small {
  margin-left: 4px;
}

.rules {
  display: grid;
  gap: 8px;
  margin: 0 var(--group-inset) 18px calc(var(--group-inset) + 58px);
  line-height: 1.65;
  font-size: 14px;
  overflow-wrap: anywhere;
}

.rules p {
  margin: 0;
}

.rules footer {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}

.past .rules {
  margin-left: var(--group-inset);
}

@media (max-width: 540px) {
  .entry-row {
    gap: 10px;
  }

  .rules {
    margin-left: var(--group-inset);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .spinning {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
  }
}
</style>
