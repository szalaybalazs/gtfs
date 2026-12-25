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

/**
 * The app's sizes: these and no others (mobile/AGENTS.md). Texts by what they are, each with its line height; the titles bring
 * their weight, for the rest it is the place's own.
 */
export const TYPE = {
  /** A tab's name */
  page: { fontSize: 28, lineHeight: 34, fontWeight: '700' },
  /** What a page or sheet is about: a stop, a line, a journey's times; the big minutes of a list */
  title: { fontSize: 20, lineHeight: 26, fontWeight: '700' },
  /** Over a group of rows, and in a page's top bar */
  section: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  /** A row's main text, buttons, fields */
  row: { fontSize: 16, lineHeight: 22 },
  body: { fontSize: 14, lineHeight: 20 },
  /** Under a row's main text, chips, struck-out times */
  note: { fontSize: 13, lineHeight: 18 },
  /** Units under numbers, the tab bar, marks in capitals */
  tag: { fontSize: 11, lineHeight: 14 },
} as const

/**
 * Gaps and paddings, on 4 dp (2 only between two lines of one text). `gutter`: the page's sides and a card's, and between cards that
 * follow each other; `section`: above one with a heading of its own; 8 (`s`) from a heading to its card, and under a page's top bar; 16 (`l`)
 * under a tab's title.
 */
export const SPACE = { xs: 4, s: 8, m: 12, l: 16, xl: 24, gutter: 12, section: 20 }
/** On what has a heading, in a page whose things are `gutter` apart: makes it `section` */
export const HEADED = { marginTop: SPACE.section - SPACE.gutter } as const
export const RADIUS = { small: 6, control: 12, card: 16, sheet: 24, pill: 999 }
/** What a finger needs */
export const TOUCH = 48
/** The tab bar without the system's own bar under it: pages and sheets end above both, so they add no bottom inset */
export const TAB_BAR = 64
/** Every tappable row's height */
export const ROW = { paddingVertical: SPACE.s, minHeight: TOUCH } as const
export const ICON = { xs: 12, s: 16, m: 20, l: 24 } as const

/** The edge of a black badge that stands on the dark theme's black page, where it would not be seen; nowhere else */
export function useCanvasEdge(colour: string | null | undefined, onCanvas: boolean | undefined) {
  const { canvas } = useColors()
  return onCanvas && canvas === DARK.canvas && /^#?0{6}$/.test(colour || '000000') ? { borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)' } : undefined
}
