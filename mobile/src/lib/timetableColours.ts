import type { RouteRef } from '@gone/shared/api'
import { textOn, timetableVariants, variantOf } from '@gone/shared/lineVariants'
import { useActive } from '@gone/shared/platform'
import { timetableMixed } from '@gone/shared/timetableGrid'
import { useEffect, useSyncExternalStore } from 'react'
import { useDark } from './basemap'

/**
 * Which timetables are on screen, so line badges elsewhere (a stop's header card, on its page or on the map's card) take
 * the colours their minutes have there (web's lib/timetableColours). The timetable says so itself while it is shown
 * (`useTimetableOnScreen`) and the header card asks (`useTimetablePaint`): no page passes its view down to its header.
 */
const onScreen = new Set<RouteRef[]>()
const listeners = new Set<() => void>()
let version = 0
const changed = () => {
  version++
  listeners.forEach((l) => l())
}

/** Called by the timetable view with the lines it shows; counts only while its page is in front */
export function useTimetableOnScreen(routes: RouteRef[]) {
  const active = useActive()
  const key = routes.map((r) => r.routeId).join()
  useEffect(() => {
    if (!active) return
    onScreen.add(routes)
    changed()
    return () => {
      onScreen.delete(routes)
      changed()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active])
}

/**
 * These lines as their badges should be drawn: in the timetable's colours while a timetable of (some of) them is on screen
 * and colours its minutes by line, else as they are.
 */
export function useTimetablePaint(routes: RouteRef[]): (r: RouteRef) => RouteRef {
  const dark = useDark()
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
  )
  const ids = new Set(routes.map((r) => r.routeId))
  // The timetable of these lines: every line of it is among them
  const shown = [...onScreen].find((t) => t.length > 0 && t.every((r) => ids.has(r.routeId)))
  if (!shown || !timetableMixed(shown)) return (r) => r
  const variants = timetableVariants(shown)
  return (r) => {
    const v = shown.some((x) => x.routeId === r.routeId) ? variantOf(variants, r.shortName) : undefined
    if (!v) return r
    const bg = dark ? v.dark : v.light
    return { ...r, color: bg, textColor: textOn(bg) }
  }
}
