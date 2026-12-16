<script setup lang="ts">
import type { ActivityDirectoryItemDto } from '@/stores/activity-center'
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, ref, watch } from 'vue'
import api from '@/api'
import { activityGroup, groupActivities } from '@/components/activity/gameplays/directory'
import { useAccountStore } from '@/stores/account'
import { normalizeActivityDirectory, useActivityCenterStore } from '@/stores/activity-center'
import ActivityDirectoryRow from './ActivityDirectoryRow.vue'
import { useActivityClock } from './useActivityClock'

const props = withDefaults(defineProps<{ space?: 'farm' | 'ranch', opening?: string }>(), { space: 'farm', opening: '' })
const emit = defineEmits<{
  open: [activity: ActivityDirectoryItemDto]
}>()

const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const { currentAccountId } = storeToRefs(accountStore)
const { activities: farmActivities, season, shop, solarTerms, constellation, qixi, qingMei, charity, weather, loading: farmLoading, error: farmError, loadedAccountId: farmLoadedAccountId, serverClockOffset: farmClockOffset } = storeToRefs(activityStore)
const { serverNow: farmNow } = useActivityClock()
const ranchDirectory = ref<ActivityDirectoryItemDto[]>([])
const ranchLoading = ref(false)
const ranchError = ref('')
const ranchLoadedAccountId = ref('')
const ranchClockOffset = ref(0)
let directorySequence = 0
const activities = computed(() => props.space === 'ranch' ? ranchDirectory.value : farmActivities.value)
const loading = computed(() => props.space === 'ranch' ? ranchLoading.value : farmLoading.value)
const error = computed(() => props.space === 'ranch' ? ranchError.value : farmError.value)
const loadedAccountId = computed(() => props.space === 'ranch' ? ranchLoadedAccountId.value : farmLoadedAccountId.value)
const serverNow = computed(() => props.space === 'ranch' ? farmNow.value - farmClockOffset.value + ranchClockOffset.value : farmNow.value)

const search = ref('')
const pastOpen = ref(false)

const accountDataLoaded = computed(() => !!currentAccountId.value && loadedAccountId.value === String(currentAccountId.value))
const stellarDetailsAvailable = computed(() => !!(season.value || shop.value || constellation.value || solarTerms.value))
const displayActivities = computed<ActivityDirectoryItemDto[]>(() => {
  if (!accountDataLoaded.value)
    return []
  const entries: ActivityDirectoryItemDto[] = activities.value.length > 0
    ? [...activities.value]
    : props.space === 'farm' && stellarDetailsAvailable.value
      ? [{
        id: season.value?.pass?.activityId || season.value?.id || 'stellar',
        activityIds: [season.value?.pass?.activityId || season.value?.id || 'stellar'],
        name: season.value?.title || '千星游记',
        startTime: season.value?.startTime || null,
        endTime: season.value?.endTime || null,
        gameplayKey: 'stellar',
        gameplayTargets: ['travel', 'constellation', 'shop', 'solar'],
        detailTarget: season.value?.pass ? 'travel' : constellation.value ? 'constellation' : shop.value ? 'shop' : 'solar',
      } satisfies ActivityDirectoryItemDto]
      : []

  const appendDetailEntry = (entry: ActivityDirectoryItemDto) => {
    if (props.space === 'farm' && !entries.some(item => item.activityIds.some(id => entry.activityIds.includes(id))))
      entries.push(entry)
  }
  if (qixi.value) {
    appendDetailEntry({
      id: qixi.value.groupId || qixi.value.activityId,
      activityIds: [qixi.value.groupId, qixi.value.bridgeActivityId, qixi.value.giftActivityId].filter(Boolean),
      name: qixi.value.title,
      startTime: qixi.value.startTime,
      endTime: qixi.value.endTime,
      gameplayKey: 'qixi',
      gameplayTargets: ['qixi'],
      detailTarget: 'qixi',
    })
  }
  if (qingMei.value) {
    appendDetailEntry({
      id: qingMei.value.activityId,
      activityIds: [qingMei.value.dailyActivityId, qingMei.value.activityId].filter(Boolean),
      name: qingMei.value.title,
      startTime: qingMei.value.startTime,
      endTime: qingMei.value.endTime,
      gameplayKey: 'qingmei',
      gameplayTargets: ['qingmei'],
      detailTarget: 'qingmei',
    })
  }
  if (charity.value) {
    appendDetailEntry({
      id: charity.value.groupId || charity.value.activityId,
      activityIds: [charity.value.groupId, charity.value.activityId].filter(Boolean),
      name: charity.value.title,
      startTime: charity.value.startTime,
      endTime: charity.value.endTime,
      gameplayKey: 'charity',
      gameplayTargets: ['charity'],
      detailTarget: 'charity',
    })
  }
  if (weather.value) {
    appendDetailEntry({
      id: weather.value.groupId || weather.value.activityId,
      activityIds: [weather.value.groupId, weather.value.catalogActivityId, weather.value.taskActivityId, weather.value.researchActivityId].filter(Boolean),
      name: weather.value.title,
      startTime: weather.value.startTime,
      endTime: weather.value.endTime,
      gameplayKey: 'weather',
      gameplayTargets: ['weather'],
      detailTarget: 'weather',
    })
  }

  return entries
})

const directory = computed(() => groupActivities(displayActivities.value, serverNow.value, search.value))
watch(search, (value) => {
  pastOpen.value = !!value.trim()
})
function openActivity(entry: ActivityDirectoryItemDto) {
  if (!props.opening && accountDataLoaded.value && activityGroup(entry, serverNow.value) === 'available')
    emit('open', entry)
}

function accountId() {
  return String(currentAccountId.value || '')
}
async function refresh() {
  if (props.space === 'ranch') {
    const id = accountId()
    const version = ++directorySequence
    if (ranchLoadedAccountId.value !== id)
      ranchDirectory.value = []
    ranchError.value = ''
    ranchLoading.value = !!id
    if (!id) {
      ranchLoadedAccountId.value = ''
      return false
    }
    try {
      const response = await api.get('/api/activity-center/ranch-activities', { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (version !== directorySequence || id !== accountId())
        return false
      if (!response.data?.ok)
        throw new Error(response.data?.error || '读取牧场活动失败')
      ranchDirectory.value = normalizeActivityDirectory(response.data.data?.activities)
      const time = Number(response.data.data?.serverTime)
      ranchClockOffset.value = time > 0 && Number.isFinite(time) ? (time > 1e12 ? time : time * 1000) - Date.now() : 0
      ranchLoadedAccountId.value = id
      return true
    }
    catch (cause: any) {
      if (version === directorySequence && id === accountId())
        ranchError.value = cause?.message || '读取牧场活动失败'
      return false
    }
    finally {
      if (version === directorySequence && id === accountId())
        ranchLoading.value = false
    }
  }
  return activityStore.refresh(accountId())
}

watch([currentAccountId, () => props.space], () => {
  directorySequence++
  search.value = ''
  pastOpen.value = false
  ranchDirectory.value = []
  ranchLoadedAccountId.value = ''
  ranchClockOffset.value = 0
  if (props.space === 'ranch')
    void refresh()
}, { immediate: true })

onUnmounted(() => directorySequence++)
</script>

<template>
  <section class="directory page-stack" aria-label="活动目录" :aria-busy="loading">
    <div class="page-toolbar">
      <label class="search-box">
        <span aria-hidden="true" class="i-carbon-search" />
        <input v-model="search" type="search" placeholder="搜索活动或编号" aria-label="搜索活动名称或编号" :disabled="!displayActivities.length">
      </label>
      <RouterLink v-if="space === 'farm'" class="section-link calendar" to="/solar-calendar">
        <span class="i-carbon-calendar" aria-hidden="true" />
        节令日历
      </RouterLink>
      <button type="button" class="section-link refresh" :aria-label="loading ? '正在读取活动' : '刷新活动'" :disabled="loading || !currentAccountId || !!opening" @click="refresh">
        <span :class="loading ? 'i-carbon-circle-dash spinning' : 'i-carbon-renew'" aria-hidden="true" />
        <span class="refresh-label">{{ loading ? '读取中' : '刷新' }}</span>
      </button>
    </div>
    <div v-if="!currentAccountId" class="inset-group feedback" role="status">
      选择游戏账号后即可查看活动
    </div>
    <template v-else>
      <p v-if="error" class="inset-group feedback" role="alert">
        {{ error }}
      </p>
      <div v-if="!directory.sections.length && !directory.pastCount && !error" class="inset-group feedback" role="status">
        <span class="i-carbon-calendar" aria-hidden="true" />
        <span v-if="loading">正在读取活动</span>
        <template v-else-if="search.trim()">
          没有找到匹配的活动
          <button class="section-link" type="button" @click="search = ''">
            清除搜索
          </button>
        </template>
        <span v-else>当前账号暂无{{ space === 'ranch' ? '牧场' : '农场' }}活动</span>
      </div>
      <section v-for="section of directory.sections" :key="section.key" class="activity-section">
        <h2 class="section-heading">
          {{ section.title }}
          <span class="count">{{ section.rows.length }}</span>
        </h2>
        <div class="inset-group rows">
          <ActivityDirectoryRow
            v-for="entry in section.rows"
            :key="currentAccountId + ':' + entry.id"
            :entry="entry"
            :now="serverNow"
            :opening="opening"
            @open="openActivity"
          />
        </div>
      </section>
      <section v-if="directory.pastCount" class="inset-group archive">
        <button class="row" type="button" aria-controls="past-activities" :aria-expanded="pastOpen" @click="pastOpen = !pastOpen">
          <span class="i-carbon-time" aria-hidden="true" />
          <strong>已结束</strong>
          <span class="count">{{ directory.pastCount }}</span>
          <span class="i-carbon-chevron-down" :class="{ expanded: pastOpen }" aria-hidden="true" />
        </button>
        <div v-if="pastOpen" id="past-activities">
          <section v-for="[label, rows] in directory.months" :key="label" class="month">
            <h3>{{ label }}</h3>
            <ActivityDirectoryRow
              v-for="entry in rows"
              :key="currentAccountId + ':' + entry.id"
              :entry="entry"
              :now="serverNow"
              :opening="opening"
              :editions="directory.editions.get(entry.name)?.size"
            />
          </section>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.directory {
  max-width: 1040px;
  color: var(--ui-ink);
  margin-inline: auto;
}

.search-box {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 42px;
  padding: 0 12px;
  color: var(--ui-muted);
  background: var(--ui-surface);
  border-radius: 12px;
}

.search-box input {
  flex: 1;
  width: 0;
  min-height: 44px;
  background: transparent;
  color: var(--ui-ink);
  font-size: 16px;
  outline: none;
  border: 0;
}

.search-box:focus-within {
  outline: 2px solid var(--ui-primary);
}

.search-box input::placeholder {
  color: var(--ui-muted);
}

.refresh {
  gap: 6px;
  min-height: 44px;
  padding: 0 6px;
}

@media (max-width: 400px) {
  .page-toolbar {
    gap: 8px;
  }

  .refresh {
    justify-content: center;
    min-width: 44px;
    font-size: 18px;
  }

  .refresh-label {
    display: none;
  }
}

@media (max-width: 350px) {
  .calendar > span {
    display: none;
  }
}

.refresh:disabled {
  color: var(--ui-muted);
}

.activity-section,
.feedback {
  margin: 0 0 20px;
}

.section-heading {
  justify-content: flex-start;
  gap: 8px;
}

.count {
  color: var(--ui-muted);
  font-weight: 400;
  letter-spacing: normal;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.rows,
.archive {
  overflow: hidden;
}

.row {
  display: flex;
  position: relative;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 54px;
  padding: 14px var(--group-inset);
  color: inherit;
  text-align: left;
}

button.row:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: -3px;
  border-radius: 10px;
}

button.row:active {
  background-color: var(--ui-primary-soft);
}

@media (hover: hover) {
  button.row:hover {
    background-color: var(--ui-primary-soft);
  }
}

strong {
  font-size: 16px;
  font-weight: var(--fw-600);
}

.archive > button {
  gap: 10px;
  color: var(--ui-muted);
}

.archive .count {
  margin-left: auto;
}

.expanded {
  transform: rotate(180deg);
}

.month h3 {
  margin: 0;
  padding: 8px var(--group-inset);
  font-size: 14px;
  font-weight: var(--fw-600);
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
}

.feedback {
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  color: var(--ui-muted);
  padding: 40px var(--group-inset);
  text-align: center;
}

.feedback[role='alert'] {
  padding-block: 14px;
}

.feedback > span:first-child {
  font-size: 26px;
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
