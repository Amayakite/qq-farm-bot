<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PetTravelPanel from '@/components/pet/PetTravelPanel.vue'
import ChuanShuActivityPage from '@/views/activity-center/ChuanShuActivityPage.vue'

const route = useRoute()
const router = useRouter()
const showPass = computed({
  get: () => route.query.tab === 'pass',
  set: (value: boolean) => { void router.replace({ name: 'pet-travel', query: value ? { tab: 'pass' } : {} }) },
})
</script>

<template>
  <main class="space-y-4 p-4 lg:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div><h1 class="text-xl font-bold">宠物旅行</h1><p class="mt-1 text-sm text-gray-500">查看行程、明信片和活动奖励</p></div>
      <button class="rounded-lg border px-4 py-2 text-sm" type="button" @click="showPass = !showPass">
        {{ showPass ? '返回旅行' : '川蜀纪行奖励' }}
      </button>
    </div>
    <ChuanShuActivityPage v-if="showPass" @back="showPass = false" />
    <PetTravelPanel v-else />
  </main>
</template>
