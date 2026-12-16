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
  <main class="min-w-0">
    <ChuanShuActivityPage v-if="showPass" @back="showPass = false" />
    <PetTravelPanel v-else @pass="showPass = true" />
  </main>
</template>
