<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { computed, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getSpaceMenu } from '@/router/menu'
import { useAppStore } from '@/stores/app'
import { useRanchStore } from '@/stores/ranch'

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const ranch = useRanchStore()
const inRanch = computed(() => route.meta.gameSpace === 'ranch')
const goFarm = computed(() => inRanch.value || route.meta.gameSpace === 'restaurant')
const label = computed(() => goFarm.value ? '去农场' : '去牧场')

function destinationOf(target: 'farm' | 'ranch') {
  const baseName = String(route.name || 'dashboard').replace(/^ranch-/, '')
  const targetName = `${target === 'ranch' ? 'ranch-' : ''}${baseName}`
  const item = getSpaceMenu(target === 'ranch').find(entry => entry.name === targetName)
  return `/${item?.path ?? (target === 'ranch' ? 'ranch' : '')}`
}

async function switchSpace() {
  if (app.spaceSwitching || ranch.busy)
    return
  const destination = destinationOf(goFarm.value ? 'farm' : 'ranch')
  app.spaceSwitching = true
  try {
    // 路由加载由全局进度条提示，数据读取留在目标页，不额外锁住导航。
    await router.push(destination)
  }
  finally {
    app.spaceSwitching = false
  }
  await nextTick()
  document.querySelector<HTMLElement>('.page-heading__title')?.focus({ preventScroll: true })
}
</script>

<template>
  <NButton quaternary class="game-space-switch" :loading="app.spaceSwitching" :disabled="app.spaceSwitching || ranch.busy" :title="label" :aria-label="label" @click="switchSpace">
    <template #icon>
      <span class="text-xl" :class="goFarm ? 'i-carbon-sprout' : 'i-carbon-arrows-horizontal'" aria-hidden="true" />
    </template>
    {{ label }}
  </NButton>
</template>
