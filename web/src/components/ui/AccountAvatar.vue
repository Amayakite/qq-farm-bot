<script setup lang="ts">
import type { Account } from '@/stores/account'
import { computed, ref } from 'vue'
import { useStatusStore } from '@/stores/status'

const props = defineProps<{ account?: Account, size?: number }>()
const statusStore = useStatusStore()
const failedSource = ref('')
const source = computed(() => {
  const id = props.account?.id
  const live = statusStore.status
  const avatar = id && String(live?.accountId) === String(id) ? live?.status?.avatarUrl : ''
  return String(avatar || props.account?.avatar || '').trim()
})

function onError(event: Event) {
  failedSource.value = (event.target as HTMLImageElement).getAttribute('src') || ''
}
</script>

<template>
  <span class="account-avatar" :style="{ width: (size ?? 36) + 'px' }" aria-hidden="true">
    <img v-if="source && source !== failedSource" :key="source" :src="source" alt="" referrerpolicy="no-referrer" @error="onError">
    <span v-else :class="account ? 'i-carbon-user' : 'i-carbon-add'" />
  </span>
</template>

<style scoped>
.account-avatar {
  display: inline-grid;
  place-items: center;
  flex: none;
  aspect-ratio: 1;
  border-radius: 50%;
  overflow: hidden;
  font-size: 16px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.account-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
</style>
