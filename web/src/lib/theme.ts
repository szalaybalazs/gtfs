import { getTheme, setThemeSetting, type Theme } from '@gone/shared/themeSetting'

export type { Theme }
export { getTheme }

export function applyTheme(theme: Theme = getTheme()) {
  if (theme === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
}

/** Stored (shared setting); the choice still applies until reload when storage is blocked */
export function setTheme(theme: Theme) {
  setThemeSetting(theme)
  applyTheme(theme)
}
