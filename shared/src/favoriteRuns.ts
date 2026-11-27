import type { Departure, RouteRef } from './api'
import { countdown, justLeftValue } from './countdown'
import { formatTime } from './time'

/** How many upcoming departures a favourite row shows. */
export const MAX_TIMES = 8
/** A departure that has left stays this many seconds, but only if it was on screen before it left. */
export const LEAVE_S = 10
export const departureKey = (d: Departure) => `${d.tripId}-${d.serviceDate}-${d.stopId}`

/**
 * Upcoming departures in time order, with back-to-back departures of the same line merged: [1] 1', 5'  [2] 7'  [1] 10'.
 * A departure that has left stays for LEAVE_S seconds if it is in `shownBefore` (a later update that still has it in the
 * past doesn't bring it back).
 */
export function favoriteRuns(departures: Departure[], now: Date, onlyRoute?: string | string[], shownBefore?: Set<string>) {
  const only = onlyRoute == null ? null : new Set(Array.isArray(onlyRoute) ? onlyRoute : [onlyRoute])
  const out: { route: RouteRef; times: Departure[] }[] = []
  const upcoming = departures
    .filter((d) => {
      if (!d.route || (only && !only.has(d.route.routeId))) return false
      const t = new Date(d.departure).getTime()
      if (t >= now.getTime()) return true
      return !!shownBefore?.has(departureKey(d)) && t >= now.getTime() - LEAVE_S * 1000
    })
    .sort((a, b) => a.departure.localeCompare(b.departure))
    .slice(0, MAX_TIMES)
  for (const d of upcoming) {
    const last = out[out.length - 1]
    if (last && last.route.routeId === d.route!.routeId) last.times.push(d)
    else out.push({ route: d.route!, times: [d] })
  }
  return out
}

/** One time in a favourite row: "10s", "10'", "2½'", "-3s" (just left), or "17:23" an hour or more away. */
export function shortTime(d: Departure, now: Date): { text: string; seconds: number } {
  const at = new Date(d.departure)
  const s = (at.getTime() - now.getTime()) / 1000
  const { value, unit } = countdown(s)
  const text = s < 0 ? `${justLeftValue(s)}s` : s >= 3600 ? formatTime(at) : `${value}${unit === 'unit.sec' ? 's' : "'"}`
  return { text, seconds: s }
}
