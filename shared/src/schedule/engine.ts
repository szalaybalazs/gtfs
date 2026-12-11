import type { Departure, RouteRef } from '../api'
import { routeString, routeTripIds, routeTrips, runsOn, type Calendar, type ScheduleRoute } from './decode'

/**
 * Departures from the offline schedule, with the same semantics as the server's `departures` resolver
 * (server/src/resolvers.ts), then realtime deltas from /realtime merged on top. Pure: no DOM, no storage (the parity check
 * in server/scripts runs it in Node against the resolver).
 */

export const TIME_ZONE = 'Europe/Budapest'

// ---- time: GTFS times count from "noon minus 12 h" of the service day, in Budapest time

const partsFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
const parts = (ms: number) => {
  const p: Record<string, string> = {}
  for (const x of partsFormat.formatToParts(new Date(ms))) p[x.type] = x.value
  return p
}
/** Budapest's UTC offset at an instant, in ms */
const offsetMs = (ms: number) => {
  const p = parts(ms)
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return local - Math.floor(ms / 1000) * 1000
}
/** Budapest calendar date of an instant, "YYYY-MM-DD" */
export const localDate = (ms: number) => {
  const p = parts(ms)
  return `${p.year}-${p.month}-${p.day}`
}
/** days since 1970-01-01 of a "YYYY-MM-DD" or "YYYYMMDD" date */
export const dayNumber = (date: string) => {
  const s = date.replace(/-/g, '')
  return Math.round(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) / 86_400_000)
}
const dateOfDay = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)
const baseCache = new Map<string, number>()
/** The instant GTFS time 00:00:00 of a service day refers to (noon - 12 h, so DST days work) */
export const serviceBase = (date: string) => {
  let b = baseCache.get(date)
  if (b === undefined) {
    const [y, m, d] = date.split('-').map(Number)
    const guess = Date.UTC(y, m - 1, d, 12)
    let noon = guess - offsetMs(guess)
    noon = guess - offsetMs(noon) // settle when the offset changes between the guess and the real noon
    b = noon - 12 * 3_600_000
    if (baseCache.size > 64) baseCache.clear()
    baseCache.set(date, b)
  }
  return b
}

// ---- schedule data

export type Occurrence = { route: ScheduleRoute; pattern: number; pos: number }
export type ScheduleData = {
  version: string
  builtAt: string | null
  stops: string[]
  stopNumber: Map<string, number>
  calendar: Calendar
  routes: ScheduleRoute[]
  routeById: Map<string, ScheduleRoute>
  /** stop number -> every (route, pattern, position) it appears at */
  atStop: Map<number, Occurrence[]>
}

export function indexSchedule(version: string, builtAt: string | null, stops: string[], calendar: Calendar, routes: ScheduleRoute[]): ScheduleData {
  const atStop = new Map<number, Occurrence[]>()
  const routeById = new Map<string, ScheduleRoute>()
  for (const route of routes) {
    routeById.set(route.routeId, route)
    route.patterns.forEach((p, pattern) => {
      for (let pos = 0; pos < p.stops.length; pos++) {
        const list = atStop.get(p.stops[pos])
        const o = { route, pattern, pos }
        if (list) list.push(o)
        else atStop.set(p.stops[pos], [o])
      }
    })
  }
  return { version, builtAt, stops, stopNumber: new Map(stops.map((s, i) => [s, i])), calendar, routes, routeById, atStop }
}

// ---- routes: the schedule's route table ([rawId, lineId, shortName, type, color, textColor], see schedule-format.md)

export type RouteTableRow = [string, string, string | null, string | null, string | null, string | null]

/** Raw route id -> the public route the API would return for it (line id, name, colours, type) */
export const routeMeta = (table: RouteTableRow[]) =>
  new Map<string, RouteRef>(
    table.map(([rawId, lineId, shortName, type, color, textColor]) => [rawId, { routeId: lineId, shortName, color, textColor, type: type as RouteRef['type'] }]),
  )

// ---- routes: canonical ids and variants, as the resolver's variantIndex

/**
 * `meta`: every raw route id in scope -> the public route (canonical id, name, colour, type), from the schedule's route table.
 */
export class RouteBook {
  meta: Map<string, RouteRef>
  private variants = new Map<string, string[]>()
  constructor(meta: Map<string, RouteRef>, scheduleRouteIds: Iterable<string>) {
    this.meta = meta
    const raw = [...scheduleRouteIds]
    for (const id of raw) {
      const c = this.canonical(id)
      const list = this.variants.get(c)
      if (list) list.push(id)
      else this.variants.set(c, [id])
    }
    for (const list of this.variants.values()) list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  }
  canonical(id: string) {
    return this.meta.get(id)?.routeId ?? id
  }
  routeVariants(id: string) {
    return this.variants.get(this.canonical(id)) ?? [id]
  }
  /** Every variant of these lines */
  expand(ids: string[]) {
    return [...new Set(ids.flatMap((id) => this.routeVariants(id)))]
  }
  known(id: string) {
    return this.meta.has(id)
  }
}

// ---- realtime deltas (GET /realtime, see server/src/realtimeHandler.ts)

export type RealtimeResponse = {
  v: number
  at: number | null
  h: number | null
  trips: [string, string | null, string | null, number | null, string | null][]
  u: [number, string, number | null, number | null, number | null, number | null, number | null, 0 | 1][]
  c: [string, string | null][]
}
export type RtTrip = { tripId: string; startDate: string | null; routeId: string | null; lastSeq: number | null; lastStopId: string | null }
export type RtUpdate = {
  trip: RtTrip
  stopId: string
  seq: number | null
  arrivalDelay: number | null
  departureDelay: number | null
  arrivalTime: number | null
  departureTime: number | null
  skipped: boolean
}
export type Realtime = { updates: RtUpdate[]; byTripStop: Map<string, RtUpdate[]>; cancelled: Map<string, (string | null)[]>; stops: Set<string> }

export function parseRealtime(res: RealtimeResponse, stopIds: string[]): Realtime {
  const trips: RtTrip[] = res.trips.map(([tripId, startDate, routeId, lastSeq, lastStopId]) => ({ tripId, startDate, routeId, lastSeq, lastStopId }))
  const updates: RtUpdate[] = res.u.map(([ti, stopId, seq, ad, dd, at, dt, sk]) => ({
    trip: trips[ti],
    stopId,
    seq,
    arrivalDelay: ad,
    departureDelay: dd,
    arrivalTime: at,
    departureTime: dt,
    skipped: sk === 1,
  }))
  const byTripStop = new Map<string, RtUpdate[]>()
  for (const u of updates) {
    const k = `${u.trip.tripId}|${u.stopId}`
    const list = byTripStop.get(k)
    if (list) list.push(u)
    else byTripStop.set(k, [u])
  }
  const cancelled = new Map<string, (string | null)[]>()
  for (const [tripId, date] of res.c) cancelled.set(tripId, [...(cancelled.get(tripId) ?? []), date])
  return { updates, byTripStop, cancelled, stops: new Set(stopIds) }
}

export const EMPTY_REALTIME: Realtime = { updates: [], byTripStop: new Map(), cancelled: new Map(), stops: new Set() }

// ---- departures

export type DeparturesQuery = {
  stopIds: string[]
  routeIds?: string[] | null
  limit?: number
  hours?: number
  /** When fewer departures than this are within `hours`, the next ones are looked up further ahead (LOOK_AHEAD_HOURS) */
  atLeast?: number
  after?: Date | string | null
  arrivals?: boolean
  perLine?: number | null
  /** for tests: the current time */
  now?: number
}

const WHEELCHAIR = ['UNKNOWN', 'AVAILABLE', 'UNAVAILABLE'] as const
const BIKES = ['UNKNOWN', 'ALLOWED', 'NOT_ALLOWED'] as const
const FRONT_DOOR = /\s*\[Elsőajtós\]/i
export const cleanHeadsign = (h: string | null | undefined) => (h ? h.replace(FRONT_DOOR, '').trim() : h ?? null)

type Row = {
  tripId: string
  date: string
  stopId: string
  routeId: string
  tripHeadsign: string | null
  stopHeadsign: string | null
  pickup: number
  terminates: boolean
  wheelchair: number
  bikes: number
  arrival: { at: number; delay: number | null }
  departure: { at: number; delay: number | null }
  realtime: boolean
}

const withRealtime = (scheduled: number, delay: number | null, time: number | null) =>
  time != null
    ? { at: time * 1000, delay: Math.round((time * 1000 - scheduled) / 1000) }
    : { at: scheduled + (delay ?? 0) * 1000, delay }

const tripIdSets = new WeakMap<ScheduleRoute, Set<string>>()
const hasTrip = (route: ScheduleRoute | undefined, tripId: string) => {
  if (!route) return false
  let set = tripIdSets.get(route)
  if (!set) tripIdSets.set(route, (set = new Set(routeTripIds(route))))
  return set.has(tripId)
}

/** How far `atLeast` looks for departures (as in the resolver and the Swift engine) */
const LOOK_AHEAD_HOURS = 36

/**
 * Departures from the given stops (only the ones in the schedule: see `covers`). Same clamps, windows and filters as the
 * resolver; `stopName` names a live-only trip's destination (its last stop).
 */
export function scheduleDepartures(
  data: ScheduleData,
  book: RouteBook,
  rt: Realtime,
  q: DeparturesQuery,
  stopName: (stopId: string) => string | null,
): Departure[] {
  const limit = Math.min(Math.max(1, q.limit ?? 30), q.perLine ? 400 : 200)
  const hours = Math.min(Math.max(1, q.hours ?? 3), 6)
  const fill = Math.min(q.atLeast ?? 0, limit, 20)
  const rows = departuresWithin(data, book, rt, q, stopName, limit, hours)
  return rows.length < fill ? departuresWithin(data, book, rt, q, stopName, fill, LOOK_AHEAD_HOURS) : rows
}

function departuresWithin(
  data: ScheduleData,
  book: RouteBook,
  rt: Realtime,
  q: DeparturesQuery,
  stopName: (stopId: string) => string | null,
  limit: number,
  hours: number,
): Departure[] {
  const stopIds = q.stopIds.slice(0, 60)
  const routeIds = q.routeIds?.length ? book.expand(q.routeIds.slice(0, 60)) : null
  const routeSet = routeIds ? new Set(routeIds) : null
  const perLine = q.perLine ? Math.min(Math.max(1, q.perLine), 10) : null
  const arrivals = !!q.arrivals
  if (stopIds.length === 0) return []
  const start = q.after ? new Date(q.after).getTime() : q.now ?? Date.now()
  const from = start - 60_000
  const to = start + hours * 3_600_000
  const fromDay = dayNumber(localDate(from))
  const toDay = dayNumber(localDate(to))
  const dates = Array.from({ length: toDay - fromDay + 2 }, (_, i) => dateOfDay(fromDay - 1 + i))
  const windows = dates.map((date) => {
    const base = serviceBase(date)
    return { date, day: dayNumber(date), compact: date.replace(/-/g, ''), base, lo: Math.floor((from - 30 * 60_000 - base) / 1000), hi: Math.ceil((to + 5 * 60_000 - base) / 1000) }
  })

  const rows: Row[] = []
  const scheduledTrips = new Set<string>()
  for (const stopId of stopIds) {
    const n = data.stopNumber.get(stopId)
    if (n === undefined) continue
    for (const { route, pattern, pos } of data.atStop.get(n) ?? []) {
      const p = route.patterns[pattern]
      const last = pos === p.stops.length - 1
      if (last && !arrivals) continue
      const { profiles, trips } = routeTrips(route)
      const ids = routeTripIds(route)
      for (const t of trips.byPattern[pattern]) {
        const prof = trips.profile[t]
        const depSec = trips.start[t] + profiles.dep[prof][pos]
        for (const w of windows) {
          if (depSec < w.lo || depSec > w.hi) continue
          if (!runsOn(data.calendar, trips.service[t], w.day)) continue
          const tripId = ids[t]
          // A cancelled trip and a stop the trip skips don't depart
          const cancelledDates = rt.cancelled.get(tripId)
          if (cancelledDates && cancelledDates.some((d) => d == null || d === w.compact)) continue
          // A trip that calls at the stop twice: the update's stop sequence (1-based, consecutive in BKK's feed) says which call
          const twice = p.stops.indexOf(n) !== p.stops.lastIndexOf(n)
          const u =
            rt.byTripStop
              .get(`${tripId}|${stopId}`)
              ?.find((x) => (x.trip.startDate == null || x.trip.startDate === w.compact) && (!twice || x.seq == null || x.seq === pos + 1)) ?? null
          if (u?.skipped) continue
          scheduledTrips.add(tripId)
          const arrSec = trips.start[t] + profiles.arr[prof][pos]
          const arrival = withRealtime(w.base + arrSec * 1000, u?.arrivalDelay ?? null, u?.arrivalTime ?? null)
          const departure = withRealtime(w.base + depSec * 1000, u?.departureDelay ?? null, u?.departureTime ?? null)
          if (departure.at < from || departure.at > to) continue
          // The line the feed says the vehicle runs as replaces the scheduled one
          let routeId = route.routeId
          const live = u?.trip.routeId
          if (live && live !== routeId && book.known(live)) routeId = live
          if (routeSet && !routeSet.has(routeId)) continue
          const flags = p.flags[pos]
          rows.push({
            tripId,
            date: w.date,
            stopId,
            routeId,
            tripHeadsign: routeString(route, p.headsign),
            stopHeadsign: routeString(route, p.stopHeadsigns[pos]),
            pickup: flags >> 2,
            terminates: last,
            wheelchair: p.wheelchair,
            bikes: p.bikes,
            arrival,
            departure,
            realtime: u != null && (u.arrivalTime != null || u.departureTime != null || u.arrivalDelay != null || u.departureDelay != null),
          })
        }
      }
    }
  }

  // Trips only the realtime feed knows
  for (const u of rt.updates) {
    if (!stopIds.includes(u.stopId) || u.skipped) continue
    if (u.departureTime == null && u.arrivalTime == null) continue
    const routeId = u.trip.routeId
    if (!routeId || !book.known(routeId)) continue
    if (routeSet && !routeSet.has(routeId)) continue
    const tripId = u.trip.tripId
    if (scheduledTrips.has(tripId) || isScheduled(data, book, tripId, routeId, u.stopId)) continue
    const terminates = u.seq != null && u.seq === u.trip.lastSeq
    if (terminates && !arrivals) continue
    const dep = (u.departureTime ?? u.arrivalTime)! * 1000
    const arr = (u.arrivalTime ?? u.departureTime)! * 1000
    if (dep < from || dep > to) continue
    rows.push({
      tripId,
      date: u.trip.startDate ? u.trip.startDate.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : localDate(dep),
      stopId: u.stopId,
      routeId,
      tripHeadsign: u.trip.lastStopId ? stopName(u.trip.lastStopId) : null,
      stopHeadsign: null,
      pickup: 0,
      terminates,
      wheelchair: 0,
      bikes: 0,
      arrival: { at: arr, delay: u.arrivalDelay },
      departure: { at: dep, delay: u.departureDelay },
      realtime: true,
    })
  }

  rows.sort((a, b) => a.departure.at - b.departure.at || (a.tripId < b.tripId ? -1 : a.tripId > b.tripId ? 1 : 0))
  const seen = new Map<string, number>()
  const out: Departure[] = []
  for (const r of rows) {
    if (out.length >= limit) break
    if (perLine) {
      const key = `${book.canonical(r.routeId)}|${cleanHeadsign(r.tripHeadsign)}`
      const n = (seen.get(key) ?? 0) + 1
      seen.set(key, n)
      if (n > perLine) continue
    }
    out.push({
      tripId: r.tripId,
      serviceDate: r.date,
      stopId: r.stopId,
      route: book.meta.get(r.routeId) ?? null,
      headsign: cleanHeadsign(r.tripHeadsign),
      terminates: r.terminates,
      frontDoor: FRONT_DOOR.test(r.stopHeadsign ?? '') || FRONT_DOOR.test(r.tripHeadsign ?? ''),
      onRequest: r.pickup === 2 || r.pickup === 3,
      arrival: new Date(r.arrival.at).toISOString(),
      departure: new Date(r.departure.at).toISOString(),
      arrivalDelay: r.arrival.delay,
      departureDelay: r.departure.delay,
      realtime: r.realtime,
      wheelchairAccessible: WHEELCHAIR[r.wheelchair] ?? 'UNKNOWN',
      bikesAllowed: BIKES[r.bikes] ?? 'UNKNOWN',
    })
  }
  return out
}

/** A last departure is worth saying this long before it leaves */
const LAST_SOON_MS = 2 * 3_600_000

/**
 * When the last departure of the day leaves (of these lines, or of any at these stops), if that is soon; null otherwise. The
 * day ends at 3:00; service that goes on through the night within 90 minutes has no last one.
 */
export function lastDeparture(data: ScheduleData, book: RouteBook, rt: Realtime, q: Pick<DeparturesQuery, 'stopIds' | 'routeIds'>, now = Date.now()): Date | null {
  const soon = departuresWithin(data, book, rt, { ...q, now }, () => null, 1000, LAST_SOON_MS / 3_600_000)
  const last = soon.length ? new Date(soon[soon.length - 1].departure).getTime() : 0
  if (last <= now) return null
  const dayEnd = serviceBase(dateOfDay(dayNumber(localDate(now - 3 * 3_600_000)) + 1)) + 3 * 3_600_000
  const until = Math.max(dayEnd, last + 90 * 60_000)
  // From a minute after the last one (the window starts a minute before `after`)
  const from = last + 120_000
  const later = until > from && departuresWithin(data, book, rt, { ...q, after: new Date(from) }, () => null, 1, (until - from) / 3_600_000)
  return later && later.length ? null : new Date(last)
}

/**
 * Whether the schedule has this trip at all (then a realtime row for it is not a live-only trip). Looks where the trip can be:
 * the route the feed names, the combined services / parts related to it, and every route at the stop.
 */
function isScheduled(data: ScheduleData, book: RouteBook, tripId: string, routeId: string, stopId: string): boolean {
  const candidates = new Set<ScheduleRoute | undefined>()
  for (const id of [routeId, ...book.routeVariants(routeId)]) candidates.add(data.routeById.get(id))
  const n = data.stopNumber.get(stopId)
  if (n !== undefined) for (const o of data.atStop.get(n) ?? []) candidates.add(o.route)
  for (const r of candidates) if (hasTrip(r, tripId)) return true
  return false
}

/** Whether the calendar still has dates for a request from this moment (the small hours belong to the day before) */
export function calendarCovers(calendar: Calendar, from: number): boolean {
  // Bits of a hex mask: 4 per digit after the first, plus those of the first
  const days = calendar.masks.reduce((n, m) => Math.max(n, (m.length - 1) * 4 + parseInt(m[0], 16).toString(2).length), 0)
  return dayNumber(localDate(from - 4 * 3_600_000)) < calendar.base + days
}

/** The requested stops the schedule has (the others are served by operators not in it, and need the API) */
export const covers = (data: ScheduleData, stopIds: string[]) => stopIds.filter((s) => data.stopNumber.has(s))
