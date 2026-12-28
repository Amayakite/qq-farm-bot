<script setup lang="ts">
import type { ThemeMode } from '@/stores/app'
import { NButton } from 'naive-ui/es/button'
import { NDropdown } from 'naive-ui/es/dropdown'
import { storeToRefs } from 'pinia'
import { computed, h } from 'vue'
import { useAppStore } from '@/stores/app'
import { deriveBrandPalette } from '@/utils/brand-color'
import { PERSONAL_PRESETS } from '@/utils/personal-theme'

const appStore = useAppStore()
const { themeMode } = storeToRefs(appStore)

const MODES: Array<{ key: ThemeMode, label: string, icon: string }> = [
  { key: 'system', label: '跟随系统', icon: 'i-carbon-screen' },
  { key: 'light', label: '浅色', icon: 'i-carbon-sun' },
  { key: 'dark', label: '深色', icon: 'i-carbon-moon' },
]

const current = computed(() => MODES.find(mode => mode.key === themeMode.value) || MODES[0]!)

const modes = computed(() => MODES.map(mode => ({
  key: mode.key,
  label: mode.label,
  icon: () => h('span', { class: mode.icon }),
  props: { class: mode.key === themeMode.value ? 'theme-switcher__option--active' : '' },
})))

const options = computed(() => {
  const colors = [{ id: '', label: '站点默认', color: appStore.siteBrandColor }, ...PERSONAL_PRESETS]
  return [
    ...modes.value,
    { type: 'divider' as const, key: 'divider' },
    ...colors.map(({ id, label, color }) => ({
      key: `color:${id}`,
      label,
      icon: () => h('span', { style: { width: '14px', height: '14px', borderRadius: '50%', background: deriveBrandPalette(color, appStore.isDark).fill } }),
      props: { class: id === (appStore.personalPreset?.id || '') ? 'theme-switcher__option--active' : '' },
    })),
  ]
})

function choose(key: string) {
  const mode = MODES.find(entry => entry.key === key)
  if (mode)
    appStore.setThemeMode(mode.key)
  else if (key.startsWith('color:'))
    appStore.setPersonalPreset(key.slice(6))
}
</script>

<template>
  <NDropdown trigger="click" placement="bottom-end" :options="options" :scrollable="true" @select="choose">
    <NButton quaternary circle :title="`主题：${current.label}`" :aria-label="`切换主题，当前${current.label}`">
      <span class="text-lg" :class="current.icon" />
    </NButton>
  </NDropdown>
</template>

<style>
.theme-switcher__option--active {
  color: var(--ui-primary) !important;
  font-weight: var(--fw-600);
}
</style>
