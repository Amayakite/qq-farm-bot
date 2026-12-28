import type { ThemeMode } from '@/utils/personal-theme'
import { usePreferredDark, useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useUserStore } from '@/stores/user'
import { DEFAULT_BRAND_COLOR, deriveBrandPalette, normalizeHex } from '@/utils/brand-color'
import { PERSONAL_PRESETS, resolveMode, themeScope } from '@/utils/personal-theme'

export type { ThemeMode } from '@/utils/personal-theme'

export const useAppStore = defineStore('app', () => {
  const sidebarOpen = ref(false)
  // 活动详情有自己的标题栏，打开时布局隐藏通用页头并让活动外壳撑满内容区。
  const activityDetailOpen = ref(false)
  const spaceSwitching = ref(false)
  const sidebarCollapsed = useStorage('sidebar_collapsed', false)
  // 个人偏好按面板身份保存，切换托管的游戏账号时保持一致。
  const user = useUserStore()
  const scope = computed(() => themeScope(user.isLoggedIn ? user.userInfo : null))
  const legacyMode = useStorage('theme_mode', 'system', undefined, { writeDefaults: false, flush: 'sync' })
  const mode = useStorage(computed(() => `theme_mode:${scope.value}`), resolveMode(legacyMode.value), undefined, { writeDefaults: false, flush: 'sync' })
  const themeMode = computed(() => resolveMode(mode.value))
  const preset = useStorage(computed(() => `theme_preset:${scope.value}`), '', undefined, { writeDefaults: false, flush: 'sync' })
  const personalPreset = computed(() => PERSONAL_PRESETS.find(entry => entry.id === preset.value))
  const siteBrandColor = useStorage('brand_color', DEFAULT_BRAND_COLOR)
  const brandColor = computed(() => personalPreset.value?.color || siteBrandColor.value)
  const brandPreset = useStorage('brand_preset', 'ocean')
  const preferredDark = usePreferredDark()
  const isDark = computed(() => themeMode.value === 'dark' || (themeMode.value === 'system' && preferredDark.value))

  function applyBrand(color: unknown, preset?: unknown) {
    siteBrandColor.value = normalizeHex(color)
    if (preset)
      brandPreset.value = String(preset)
  }

  function applyPaletteToDocument() {
    if (typeof document === 'undefined')
      return
    const palette = deriveBrandPalette(brandColor.value, isDark.value)
    const root = document.documentElement
    root.style.setProperty('--ui-primary', palette.primary)
    root.style.setProperty('--ui-primary-hover', palette.primaryHover)
    root.style.setProperty('--ui-primary-pressed', palette.primaryPressed)
    root.style.setProperty('--ui-primary-soft', palette.soft)
    root.style.setProperty('--ui-primary-fill', palette.fill)
    root.style.setProperty('--ui-primary-rgb', palette.rgb)
    root.style.setProperty('--ui-primary-on-fill', palette.onFill)
    root.style.setProperty('--theme-primary', palette.primary)
    root.style.setProperty('--theme-primary-rgb', palette.rgb)
    root.style.setProperty('--theme-secondary', palette.secondary)
    root.style.setProperty('--theme-secondary-rgb', palette.secondaryRgb)
    root.style.setProperty('--ui-teal', palette.secondary)
    root.style.setProperty('--ui-teal-rgb', palette.secondaryRgb)
  }

  watch(isDark, (dark) => {
    const root = document.documentElement
    root.classList.toggle('dark', dark)
    root.style.colorScheme = dark ? 'dark' : 'light'
    applyPaletteToDocument()
  }, { immediate: true })

  watch(brandColor, () => {
    applyPaletteToDocument()
  })

  function setThemeMode(value: ThemeMode) {
    mode.value = value
  }

  function setPersonalPreset(id: string) {
    preset.value = PERSONAL_PRESETS.find(entry => entry.id === id)?.id || ''
  }

  function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value
  }

  function closeSidebar() {
    sidebarOpen.value = false
  }

  function openSidebar() {
    sidebarOpen.value = true
  }

  function toggleSidebarCollapsed() {
    sidebarCollapsed.value = !sidebarCollapsed.value
  }

  return {
    themeMode,
    isDark,
    brandColor,
    siteBrandColor,
    personalPreset,
    setPersonalPreset,
    brandPreset,
    applyBrand,
    applyPaletteToDocument,
    setThemeMode,
    sidebarOpen,
    sidebarCollapsed,
    activityDetailOpen,
    spaceSwitching,
    toggleSidebar,
    closeSidebar,
    openSidebar,
    toggleSidebarCollapsed,
  }
})
