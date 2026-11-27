import { useColorScheme } from 'react-native'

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
}
export type Colors = typeof LIGHT

export function useColors(): Colors {
  return useColorScheme() === 'dark' ? DARK : LIGHT
}

/** Spacing shared by screens (the web's gutter / row / section) */
export const SPACE = { gutter: 16, row: 12, section: 24 }
