import type { MessageKey } from './i18n'
import { storage } from './platform'
import { useCallback, useSyncExternalStore } from 'react'

/** Light, dark or the device's choice (a setting; same `theme` key on every platform, absent = system) */
export type Theme = 'system' | 'light' | 'dark'

/** The choices in Settings, in order (each app has its own icons for them) */
export const THEME_OPTIONS: { value: Theme; label: MessageKey }[] = [
  { value: 'system', label: 'settings.theme.system' },
  { value: 'light', label: 'settings.theme.light' },
  { value: 'dark', label: 'settings.theme.dark' },
]

const KEY = 'theme'
const listeners = new Set<() => void>()

export function getTheme(): Theme {
  const value = storage.getItem(KEY)
  return value === 'light' || value === 'dark' ? value : 'system'
}

/** Remember the choice and tell subscribers (each app applies it: web on <html>, mobile through Appearance) */
export function setThemeSetting(theme: Theme) {
  try {
    if (theme === 'system') storage.removeItem(KEY)
    else storage.setItem(KEY, theme)
  } catch {
    // Storage unavailable: nothing to remember
  }
  listeners.forEach((l) => l())
}

export function subscribeTheme(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useThemeSetting() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => 'system' as const)
  const set = useCallback((t: Theme) => setThemeSetting(t), [])
  return [theme, set] as const
}
