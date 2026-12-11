import { useEffect, useSyncExternalStore } from 'react'
import type { RouteRef } from '@gone/shared/api'
import { timetableVariants, variantOf, variantPaint } from '@gone/shared/lineVariants'
import { timetableMixed } from '@gone/shared/timetableGrid'

/**
 * Which timetable is on screen, so line badges elsewhere (a stop's header card, on its page or on the map's card) can take
 * the colours its minutes have. The timetable says so itself while it is mounted (`useTimetableOnScreen`), and badges ask
 * (`useTimetablePaint`): no page has to pass the view it is in down to its header.
 */
const onScreen = new Set<RouteRef[]>()
const listeners = new Set<() => void>()
let version = 0
const changed = () => {
  version++
  listeners.forEach((l) => l())
}

/** Called by the timetable view with the lines it shows */
export function useTimetableOnScreen(routes: RouteRef[]) {
  const key = routes.map((r) => r.routeId).join()
  useEffect(() => {
    onScreen.add(routes)
    changed()
    return () => {
      onScreen.delete(routes)
      changed()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}

/**
 * The badge colours for these lines while a timetable of (some of) them is on screen and colours its minutes by line;
 * undefined for a line otherwise (its own colour).
 */
export function useTimetablePaint(routes: RouteRef[]) {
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
  if (!shown || !timetableMixed(shown)) return () => undefined
  const variants = timetableVariants(shown)
  return (r: RouteRef) => {
    const v = shown.some((x) => x.routeId === r.routeId) ? variantOf(variants, r.shortName) : undefined
    return v && variantPaint(v)
  }
}
