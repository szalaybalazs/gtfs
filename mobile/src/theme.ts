import { getTheme, subscribeTheme, useThemeSetting, type Theme } from '@gone/shared/themeSetting'
import { Appearance, useColorScheme } from 'react-native'

// The web app's colour tokens (web/src/index.css), light and dark
const LIGHT = {
  canvas: '#f2f2f7',
  surface: '#ffffff',
  separator: 'rgba(60,60,67,0.18)',
  label: '#000000',
  secondary: 'rgba(60,60,67,0.6)',
  fill: 'rgba(120,120,128,0.12)',
  accent: '#b5179e',
  live: '#16a34a',
  late: '#dc2626',
  early: '#9333ea',
  realtime: '#2563eb',
  alert: '#fff1a6',
  alertText: '#3d2e00',
  warn: '#c2410c',
  /** A nearly black line (night buses) on dark: its thin border, and what is inside its rings and behind its pictogram */
  lineEdge: 'transparent',
  lineInside: '#ffffff',
}
const DARK: typeof LIGHT = {
  canvas: '#000000',
  surface: '#1c1c1e',
  separator: 'rgba(84,84,88,0.6)',
  label: '#ffffff',
  secondary: 'rgba(235,235,245,0.6)',
  fill: 'rgba(118,118,128,0.24)',
  accent: '#ec5fd6',
  live: '#4ade80',
  late: '#f87171',
  early: '#c084fc',
  realtime: '#60a5fa',
  alert: '#3f3210',
  alertText: '#f6e7c3',
  warn: '#fb923c',
  lineEdge: 'rgba(255,255,255,0.45)',
  lineInside: '#ffffff',
}
export type Colors = typeof LIGHT

/**
 * The Settings theme applied app-wide (status bar, native dialogs and `useColorScheme` follow it too). Set up on the first
 * `useColors`, by when the platform (storage) is installed.
 */
let applied = false
const apply = (t: Theme) => Appearance.setColorScheme(t === 'system' ? 'unspecified' : t)
function applyTheme() {
  if (applied) return
  applied = true
  apply(getTheme())
  subscribeTheme(() => apply(getTheme()))
}

export function useColors(): Colors {
  applyTheme()
  const [theme] = useThemeSetting()
  const system = useColorScheme()
  return (theme === 'system' ? system : theme) === 'dark' ? DARK : LIGHT
}

/** Spacing shared by screens (the web's gutter / row / section) */
export const SPACE = { gutter: 16, row: 12, section: 24 }
