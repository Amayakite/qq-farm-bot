<script setup lang="ts">
withDefaults(defineProps<{ size?: number | string }>(), { size: 28 })
</script>

<template>
  <svg class="brand-mark" :width="size" :height="size" viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <rect width="40" height="40" rx="10" fill="var(--ui-primary-fill)" />
    <g stroke="var(--ui-primary-on-fill)" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
      <path d="M6 19 17 9l7-1 10 10M21 17l3-3 6 6v2M10 18v3M21 21h-6" />
      <path d="M6 26c6-2 11-2 17 0M7 31c8-5 16-6 27-6M17 33c4-3 10-4 16-3" />
    </g>
  </svg>
</template>

<style scoped>
.brand-mark {
  display: block;
  flex: none;
}
</style>
