<script setup lang="ts">
import type { Component } from 'vue'
import type { ActivityDirectoryItemDto } from '@/stores/activity-center'
import { useNotification } from 'naive-ui/es/notification'
import { storeToRefs } from 'pinia'
import { nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { activityPages } from '@/components/activity/gameplays'
import { useAccountStore } from '@/stores/account'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useAppStore } from '@/stores/app'
import { useFriendStore } from '@/stores/friend'
import ActivityDirectoryPage from './activity-center/ActivityDirectoryPage.vue'

const props = withDefaults(defineProps<{ space?: 'farm' | 'ranch' }>(), { space: 'farm' })
const notification = useNotification()
const appStore = useAppStore()
const activityStore = useActivityCenterStore()
const friendStore = useFriendStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const { notice, actionError } = storeToRefs(activityStore)
const selected = shallowRef<{ view: Component, props: Record<string, unknown> } | null>(null)
const opening = ref('')
let sequence = 0
let opener: HTMLElement | null = null

function closeDetail() {
  sequence++
  selected.value = null
  opening.value = ''
  appStore.activityDetailOpen = false
}

function goBack() {
  closeDetail()
  const button = opener
  void nextTick(() => button?.focus())
}

async function openActivity(entry: ActivityDirectoryItemDto) {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || !entry.gameplayKey || opening.value)
    return
  const page = activityPages[entry.gameplayKey]
  if (!page)
    return
  const version = ++sequence
  opening.value = entry.id
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  try {
    const { default: view } = await page.load()
    if (version !== sequence || accountId !== currentAccountId.value)
      return
    selected.value = { view, props: page.props?.(entry) || {} }
    appStore.activityDetailOpen = true
    if (!page.detail)
      return
    const loaded = await activityStore.loadDetails(accountId, entry.gameplayKey)
    if (!loaded || version !== sequence || accountId !== currentAccountId.value)
      return
    if (page.detail.field === 'qixi')
      void friendStore.fetchFriends(accountId)
    else if (page.detail.field === 'weather')
      void activityStore.loadWeatherFriends(accountId)
  }
  catch {
    if (version === sequence) {
      closeDetail()
      notification.error({ title: '活动页面加载失败', content: '请刷新页面后重试', duration: 4000 })
    }
  }
  finally {
    if (version === sequence)
      opening.value = ''
  }
}

watch([currentAccountId, () => props.space], ([id, space]) => {
  closeDetail()
  if (space === 'farm')
    void activityStore.refresh(String(id || ''))
}, { immediate: true })

watch([notice, actionError], ([success, failure]) => {
  if (!selected.value || (!success && !failure))
    return
  if (failure)
    notification.error({ title: '操作失败', content: failure, duration: 5000, keepAliveOnHover: true })
  else
    notification.success({ title: '操作成功', content: success, duration: 3500, keepAliveOnHover: true })
  activityStore.clearActionMessages()
})

onUnmounted(closeDetail)
</script>

<template>
  <ActivityDirectoryPage v-show="!selected" :space="space" :opening="opening" @open="openActivity" />
  <component :is="selected.view" v-if="selected" v-bind="selected.props" @back="goBack" />
</template>

<style>
.activity-center {
  position: relative;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.activity-content {
  position: absolute;
  inset: calc(110px + env(safe-area-inset-top)) 24px 24px 260px;
  overflow-x: hidden;
  overflow-y: auto;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(var(--ui-primary-rgb), 0.35) transparent;
}

.activity-message {
  position: absolute;
  z-index: 25;
  top: calc(102px + env(safe-area-inset-top));
  right: 36px;
  left: 272px;
  min-height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  border: 1px solid rgba(201, 95, 102, 0.2);
  border-radius: 10px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: 13px;
}

.activity-message.success {
  border-color: rgba(var(--ui-primary-rgb), 0.2);
  color: var(--ui-success);
  background: var(--ui-surface);
}

.activity-message button {
  flex: none;
  padding: 3px 8px;
  border: 1px solid currentcolor;
  border-radius: 8px;
  color: inherit;
  background: transparent;
  cursor: pointer;
}

.activity-state {
  position: absolute;
  z-index: 5;
  inset: calc(110px + env(safe-area-inset-top)) 24px 24px 260px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--ui-ink);
  text-align: center;
}

.activity-state strong {
  margin-top: 12px;
  font-size: 16px;
}

.activity-state span {
  margin-top: 4px;
  color: var(--ui-muted);
  font-size: 13px;
}

.activity-spinner {
  width: 43px;
  height: 43px;
  border: 3px solid rgba(var(--ui-primary-rgb), 0.18);
  border-top-color: var(--ui-primary);
  border-radius: 50%;
  animation: activity-rotate 0.85s linear infinite;
}

.gameplay-content {
  inset: calc(86px + env(safe-area-inset-top)) 0 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  border: 0;
  border-radius: 0;
  background: transparent;
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
}

.detail-state {
  inset: calc(86px + env(safe-area-inset-top)) 0 0;
  border-radius: 0;
}

@keyframes activity-rotate {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 900px) {
  .activity-content,
  .activity-state {
    inset: calc(136px + env(safe-area-inset-top)) 10px 10px;
    border-radius: var(--ui-radius-card);
  }

  .activity-content--travel {
    overflow: hidden;
  }

  .activity-message {
    top: calc(128px + env(safe-area-inset-top));
    right: 18px;
    left: 18px;
  }

  .gameplay-content,
  .detail-state {
    inset: calc(72px + env(safe-area-inset-top)) 0 0;
    border-radius: 0;
  }
}
</style>
