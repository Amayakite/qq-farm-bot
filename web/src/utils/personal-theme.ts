export type ThemeMode = 'system' | 'light' | 'dark'

export const PERSONAL_PRESETS = [
  { id: 'sky', label: '晴空蓝', color: '#2563eb' },
  { id: 'leaf', label: '清新绿', color: '#16a34a' },
  { id: 'pink', label: '樱花粉', color: '#db2777' },
  { id: 'sea', label: '深海蓝', color: '#184b86' },
  { id: 'violet', label: '紫罗兰', color: '#8456d1' },
  { id: 'cyan', label: '青空青', color: '#0d9488' },
  { id: 'orange', label: '暖阳橙', color: '#f59e0b' },
  { id: 'red', label: '绯红夜', color: '#f43f5e' },
]

export function themeScope(user?: { role: string, id?: string, username: string } | null) {
  if (!user || !(user.id || user.username))
    return 'guest'
  return `${user.role}:${user.id ? 'id' : 'name'}:${user.id || user.username}`
}

export function resolveMode(value: unknown): ThemeMode {
  return value === 'dark' || value === 'light' ? value : 'system'
}
