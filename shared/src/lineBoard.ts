import type { Departure } from './api'
import { compareLines } from './categories'
import { countdown, justLeftValue } from './countdown'
import type { TFunction } from './i18n'
import { realtimeStatus } from './realtimeStatus'

/** Departed times count on (-1… -10 s), then drop; same as the departures list */
export const BOARD_LINGER_S = 10

/** Times shown per row: the next one big, then the following ones smaller */
export const BOARD_TIMES = 4

/**
 * A stop group's departures as board rows: one per line + direction (arrivals apart), metro first, then tram,
 * trolleybus, bus, … and by line number within each, then by headsign.
 * `shownUpcoming` holds trips shown while still to come (only those may count on after leaving; one already gone when
 * it loaded never shows); it is updated here, so pass the same Set on every render.
 * With a `reference` time (a chosen time) everything shows.
 */
export function lineBoardRows(departures: Departure[], now: Date, reference: Date | null | undefined, shownUpcoming: Set<string>): [string, Departure[]][] {
  const groups = new Map<string, Departure[]>()
  for (const d of departures) {
    const at = new Date(d.terminates ? d.arrival : d.departure).getTime()
    if (!reference && at < now.getTime() && !shownUpcoming.has(d.tripId)) continue
    if (!reference && at < now.getTime() - BOARD_LINGER_S * 1000) continue
    if (at >= now.getTime()) shownUpcoming.add(d.tripId)
    // Arrivals get their own row, apart from the same line leaving
    const key = `${d.route?.routeId}|${d.headsign}|${d.terminates ? 'arr' : 'dep'}`
    const list = groups.get(key) ?? []
    // A trip calling at two platforms of the group counts once (its first stop here)
    if (list.some((x) => x.tripId === d.tripId)) continue
    list.push(d)
    groups.set(key, list)
  }
  return [...groups.entries()].sort(
    ([, a], [, b]) => compareLines(a[0].route ?? {}, b[0].route ?? {}) || (a[0].headsign ?? '').localeCompare(b[0].headsign ?? '', 'hu'),
  )
}

/**
 * One board countdown column. Nothing may overflow its fixed width:
 * - under an hour: minutes / ½ minutes / seconds at full size ("59", "2½", "-10")
 * - an hour or more either way (sparse lines, far "Earlier" rows): "1h" with the minutes under it
 * `fixed`: counting from a chosen time, so past ones read "-N min" instead of seconds.
 */
export function boardCountdown(d: Departure, now: Date, fixed: boolean, t: TFunction) {
  const at = new Date(d.terminates ? d.arrival : d.departure)
  const seconds = (at.getTime() - now.getTime()) / 1000
  const left = seconds < 0
  const live = realtimeStatus(d.realtime, d.departureDelay ?? d.arrivalDelay) !== 'scheduled'
  const hours = Math.abs(seconds) >= 60 * 60
  // Whole minutes either way, counted like the ones under an hour (down while to come, up once gone)
  const away = left ? Math.ceil(-seconds / 60) : Math.floor(seconds / 60)
  const { value, unit } = hours
    ? { value: `${left ? '-' : ''}${Math.floor(away / 60)}${t('unit.hour')}`, unit: null }
    : left && fixed
      ? { value: `-${Math.ceil(-seconds / 60)}`, unit: 'unit.min' as const }
      : left
        ? { value: justLeftValue(seconds), unit: 'unit.sec' as const }
        : countdown(seconds)
  const under = hours ? (away % 60 ? `${away % 60} ${t('unit.min')}` : '') : unit ? t(unit) : ''
  return { value, under, left, live, hours }
}

/** Where a board row leads: that line's departures from its platform (the chosen time carries over). */
export const boardRowTarget = (d: Departure) => ({ from: d.stopId, lines: d.route?.routeId ?? null })
