import type { Departure, Direction, Stop } from './api'
import { distance } from './geo'

/** With fewer departures than this in the next hours, a line's list goes on with the next ones (see useDepartures; iOS: RouteDetailsView `atLeast: 20`) */
export const AT_LEAST = 20
/** A sparse line shows this many rows, and as many again for each "Show more" */
export const LINE_ROWS = 5
/** Each "Show more" adds this many minutes to the window */
const LINE_WINDOW_MIN = 90
/** The widest window: the schedule answers for 6 hours at most */
const LINE_WINDOW_MAX_MIN = 360

/** What a line's page asks for after `more` taps of "Show more": enough rows and hours for its window (as iOS) */
export const lineRequest = (more: number) => ({
  limit: 60 * (1 + more),
  hours: Math.min(6, Math.ceil((LINE_WINDOW_MIN * (1 + more)) / 60)),
  atLeast: AT_LEAST,
})

/** A stop further than this doesn't count as "near you". */
export const NEAR_M = 1000

export type StopChoice = { direction: Direction; stop: Stop; reason: 'chosen' | 'nearest' | 'first'; metres?: number }

/**
 * Which stop a line's page shows. An explicit choice (URL or params) wins. Otherwise the nearest stop on the route if it is
 * within NEAR_M, else the first stop of the first direction.
 */
export function chooseStop(
  directions: Direction[],
  dirParam: number | null,
  stopParam: string | null,
  here: { lat: number; lon: number } | null,
): StopChoice | null {
  if (directions.length === 0) return null
  const has = (d: Direction) => d.stops.some((s) => s.stopId === stopParam)

  if (stopParam || dirParam != null) {
    // A stop where one direction ends and the other starts (a terminus with one stop id) belongs to the one leaving from it
    const departs = (d: Direction) => d.stops.slice(0, -1).some((s) => s.stopId === stopParam)
    const direction =
      directions.find((d) => d.directionId === dirParam && (!stopParam || departs(d))) ??
      directions.find(departs) ??
      directions.find((d) => d.directionId === dirParam && (!stopParam || has(d))) ??
      directions.find(has) ??
      directions.find((d) => d.directionId === dirParam) ??
      directions[0]
    const stop = direction.stops.find((s) => s.stopId === stopParam) ?? direction.stops[0]
    if (stop) return { direction, stop, reason: 'chosen' }
  }

  if (here) {
    // Nearest stop overall, skipping each direction's last stop (nothing departs there)
    let nearest: { direction: Direction; stop: Stop; m: number } | null = null
    for (const direction of directions) {
      for (const stop of direction.stops.slice(0, -1)) {
        if (stop.lat == null || stop.lon == null) continue
        const m = distance(here, { lat: stop.lat, lon: stop.lon })
        if (!nearest || m < nearest.m) nearest = { direction, stop, m }
      }
    }
    if (nearest && nearest.m <= NEAR_M) return { direction: nearest.direction, stop: nearest.stop, reason: 'nearest', metres: nearest.m }
    // Not near the line: stay on the first direction's first stop (no jump to the closest end; the direction switch moves to the other)
  }

  const direction = directions[0]
  return direction.stops[0] ? { direction, stop: direction.stops[0], reason: 'first' } : null
}

/**
 * A line's departures from the chosen stop: this line's, in this direction, within 90 minutes of `from` (now, or the chosen
 * time; 90 more for each "Show more"); a sparse line's next LINE_ROWS instead (the rest of the day, or tomorrow morning's).
 * Rows before `from` (brought back by "Earlier") come on top of the count. `hasMore`: whether "Show more" has anything to
 * add (rows already at hand, or a wider window; fewer than AT_LEAST rows are all there is in the next 36 hours). As iOS's RouteDetailsView.
 *
 * At a stop both directions call at (a loop, a shared terminus, trains, Volán) a departure is hidden only when its headsign
 * is one of the other direction's and not one of this direction's. An unknown headsign stays.
 */
export function lineDepartures(
  all: Departure[],
  routeId: string,
  directions: Direction[],
  direction: Direction | undefined,
  from: number,
  more = 0,
): { departures: Departure[]; hasMore: boolean } {
  const mine = new Set(direction?.headsigns ?? [])
  const others = new Set(directions.filter((d) => d !== direction).flatMap((d) => d.headsigns ?? []))
  const ofLine = all.filter((d) => d.route?.routeId === routeId && !(d.headsign != null && others.has(d.headsign) && !mine.has(d.headsign)))
  const minutes = LINE_WINDOW_MIN * (1 + more)
  const windowEnd = from + minutes * 60_000
  const times = ofLine.map((d) => new Date(d.departure).getTime())
  const soon = times.filter((at) => at <= windowEnd).length
  const before = times.filter((at) => at < from).length
  const departures = ofLine.slice(0, Math.max(soon, LINE_ROWS * (1 + more) + before))
  return { departures, hasMore: ofLine.length > departures.length || (all.length >= AT_LEAST && minutes < LINE_WINDOW_MAX_MIN) }
}
