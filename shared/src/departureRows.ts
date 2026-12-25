import { useEffect, useRef } from 'react'
import type { Departure } from './api'
import { countdown, justLeftValue } from './countdown'
import { LINGER_S } from './lookAhead'

/**
 * A departures list's rows, for the web and Android lists and the favourite cards: what names a row, which rows stay
 * after they have left, which ones are new, and what a row's countdown reads. The markup is each app's.
 */

/** What a row counts to: a trip that ends here, to its arrival */
export const departureTime = (d: Departure) => new Date(d.terminates ? d.arrival : d.departure).getTime()

/**
 * One call of one trip at one stop. With the scheduled time (the time less its delay, as the merge key in
 * schedule/departures.ts), so a loop line's two calls at a stop are two rows, and a row stays itself when its delay changes.
 */
export const departureKey = (d: Departure) => `${d.tripId}-${d.serviceDate}-${d.stopId}-${new Date(d.departure).getTime() - (d.departureDelay ?? 0) * 1000}`

/**
 * Which departures a list has at `now`, as one text (`useNowShown`): how many have left and how many have been gone for `linger`
 * seconds, and the minute (days, what reads in hours). The countdowns are not in it: each of those looks at the clock itself, so a
 * second going by draws one number and not a whole list (a tenth of a second on a weak phone, every second).
 */
export function departuresStanding(departures: Departure[], now: Date, linger = LINGER_S): string {
  const at = now.getTime()
  let left = 0, over = 0
  for (const d of departures) {
    const t = departureTime(d)
    if (t < at) left++
    if (t < at - linger * 1000) over++
  }
  return `${Math.floor(at / 60_000)}|${left}|${over}`
}

export type RowSide = 'top' | 'bottom'

/**
 * The rows a list shows at `now`, in the order given.
 * - A row that has left stays `linger` seconds (counting -1, -2…), plus `grace` for a list that closes the row itself before
 *   it is taken away (the web); only a row that was shown while still to come: one already gone when it loaded never appears.
 * - `show`: this many rows still to come; the ones leaving don't use up a slot, so the list keeps its length.
 * - `includePast`: nothing leaves (a chosen time, "Earlier").
 * - `enter[i]`: the side a row that wasn't there before comes in from (the top when earlier ones were loaded), kept for the
 *   row's life so drawing it again mid-animation doesn't cut it; undefined for the rows a list opens with.
 */
export function useDepartureRows(
  departures: Departure[],
  now: Date,
  { includePast = false, show, linger = LINGER_S, grace = 0 }: { includePast?: boolean; show?: number; linger?: number; grace?: number } = {},
): { rows: Departure[]; keys: string[]; enter: (RowSide | undefined)[] } {
  const at = now.getTime()
  const shownUpcoming = useRef(new Set<string>())
  const seen = useRef(new Set<string>())
  const entered = useRef(new Map<string, RowSide>())
  const kept = includePast
    ? departures
    : departures.filter((d) => {
        const time = departureTime(d)
        return time >= at || (shownUpcoming.current.has(departureKey(d)) && time >= at - (linger + grace) * 1000)
      })
  const leaving = includePast ? 0 : kept.filter((d) => departureTime(d) < at).length
  const rows = show ? kept.slice(0, show + leaving) : kept
  const keys = rows.map(departureKey)
  const firstSeen = keys.findIndex((k) => seen.current.has(k))
  const enter = keys.map((k, i) => {
    if (seen.current.size > 0 && !seen.current.has(k) && !entered.current.has(k)) entered.current.set(k, firstSeen !== -1 && i < firstSeen ? 'top' : 'bottom')
    return entered.current.get(k)
  })
  useEffect(() => {
    rows.forEach((d, i) => {
      seen.current.add(keys[i])
      if (departureTime(d) >= at) shownUpcoming.current.add(keys[i])
    })
  })
  return { rows, keys, enter }
}

export type DepartureReading = {
  /** The big number and its unit (an i18n key) */
  value: string
  unit: 'unit.sec' | 'unit.min' | 'unit.minBefore' | 'unit.minAgo'
  /** Left within the last minute: counts 0, -1, -2…, faded */
  justLeft: boolean
  /** Left over a minute ago (only seen with a chosen time or "Earlier") */
  left: boolean
  /** Its last second on screen: the number stops rolling as the row goes (lists that take the row away at `linger`) */
  last: boolean
  /** Past its stay: lists that close the row themselves do it now */
  over: boolean
  /** Whole minutes to go when an hour or more away, for a list that reads in hours (`hoursAndMinutes`); null when sooner */
  far: number | null
}

/**
 * What a row's countdown shows at `now`: the only way time changes a row. `fixed`: `now` is a chosen time, not the clock, so
 * earlier rows read "N min before".
 */
export function departureReading(d: Departure, now: Date, { fixed = false, linger = LINGER_S }: { fixed?: boolean; linger?: number } = {}): DepartureReading {
  const seconds = (departureTime(d) - now.getTime()) / 1000
  const justLeft = seconds < 0 && seconds >= -60
  const left = seconds < -60
  const minutes = Math.floor(seconds / 60)
  const { value, unit } =
    fixed && seconds < 0
      ? { value: String(Math.ceil(-seconds / 60)), unit: 'unit.minBefore' as const }
      : left
        ? { value: String(Math.round(-seconds / 60)), unit: 'unit.minAgo' as const }
        : justLeft
          ? { value: justLeftValue(seconds), unit: 'unit.sec' as const }
          : countdown(seconds)
  return { value, unit, justLeft, left, last: justLeft && seconds <= 1 - linger, over: justLeft && seconds < -linger, far: minutes >= 60 ? minutes : null }
}

/** Nothing a row shows differs between the two: the clock ticked, the row needn't be drawn again */
export const sameReading = (a: DepartureReading, b: DepartureReading) =>
  a.value === b.value && a.unit === b.unit && a.justLeft === b.justLeft && a.left === b.left && a.last === b.last && a.over === b.over && a.far === b.far
