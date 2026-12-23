import type { Departure, RouteRef } from '../api'
import { calendarOf, routeString, routeTripIds, routeTrips, runsOn, type Calendar, type ScheduleRoute, type Tables } from './decode'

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

/**
 * Stop number -> every (route, pattern, position) it appears at. Kept as flat arrays over the distinct stop lists (a train a
 * route makes many patterns with the same stops); a stop's list is made when it is first asked for.
 */
export class StopIndex {
  private made = new Map<number, Occurrence[]>()
  private routes: ScheduleRoute[]
  /** per stop: where its (stop list, position) pairs are */
  private stopOff: Int32Array
  private seq: Int32Array
  private pos: Int32Array
  /** per stop list: where its (route, pattern) pairs are */
  private seqOff: Int32Array
  private route: Int32Array
  private pattern: Int32Array
  constructor(t: Tables) {
    this.routes = t.routes
    const stops = t.stops.length, seqs = t.seqs.length, patterns = t.patternSeq.length
    this.stopOff = new Int32Array(stops + 1)
    let total = 0
    for (const list of t.seqs) {
      total += list.length
      for (let k = 0; k < list.length; k++) this.stopOff[list[k] + 1]++
    }
    for (let s = 0; s < stops; s++) this.stopOff[s + 1] += this.stopOff[s]
    this.seq = new Int32Array(total)
    this.pos = new Int32Array(total)
    const fill = this.stopOff.slice(0, stops)
    for (let q = 0; q < seqs; q++) {
      const list = t.seqs[q]
      for (let k = 0; k < list.length; k++) {
        const j = fill[list[k]]++
        this.seq[j] = q
        this.pos[j] = k
      }
    }
    this.seqOff = new Int32Array(seqs + 1)
    for (let p = 0; p < patterns; p++) this.seqOff[t.patternSeq[p] + 1]++
    for (let q = 0; q < seqs; q++) this.seqOff[q + 1] += this.seqOff[q]
    this.route = new Int32Array(patterns)
    this.pattern = new Int32Array(patterns)
    const at = this.seqOff.slice(0, seqs)
    for (let p = 0; p < patterns; p++) {
      const j = at[t.patternSeq[p]]++
      this.route[j] = t.patternRoute[p]
      this.pattern[j] = t.patternIndex[p]
    }
  }
  get(stop: number): Occurrence[] | undefined {
    let list = this.made.get(stop)
    if (list) return list
    if (!(stop >= 0 && stop + 1 < this.stopOff.length)) return undefined
    list = []
    for (let j = this.stopOff[stop]; j < this.stopOff[stop + 1]; j++) {
      const q = this.seq[j]
      for (let u = this.seqOff[q]; u < this.seqOff[q + 1]; u++) list.push({ route: this.routes[this.route[u]], pattern: this.pattern[u], pos: this.pos[j] })
    }
    this.made.set(stop, list)
    return list
  }
}

export type ScheduleData = {
  version: string
  builtAt: string | null
  stops: string[]
  stopNumber: Map<string, number>
  /** per stop number: whether every departure from it is in the schedule (not so for Volán stops away from Budapest) */
  covered: Uint8Array
  /** per stop number: whether /realtime knows the stop (BKK's and the HÉV's) */
  realtime: Uint8Array
  /** per stop number: the first day (days since 1970-01-01) its schedule no longer reaches */
  stopEnd: Int32Array
  calendar: Calendar
  routes: ScheduleRoute[]
  routeById: Map<string, ScheduleRoute>
  /** raw ids of the routes /realtime can name */
  liveRoutes: Set<string>
  atStop: StopIndex
  /** how many service days back a trip can still be on its way (1: yesterday's trips after midnight; trains go further) */
  lookBackDays: number
}

/** One schedule from the tables the packs of a version were decoded into (`decodePack`) */
export function indexSchedule(version: string, builtAt: string | null, t: Tables): ScheduleData {
  const routeById = new Map<string, ScheduleRoute>()
  for (const route of t.routes) routeById.set(route.routeId, route)
  return {
    version, builtAt, stops: t.stops, stopNumber: t.stopNumber,
    covered: Uint8Array.from(t.covered), realtime: Uint8Array.from(t.realtime), stopEnd: Int32Array.from(t.stopEnd),
    calendar: calendarOf(t), routes: t.routes, routeById, liveRoutes: t.liveRoutes, atStop: new StopIndex(t),
    lookBackDays: Math.max(1, Math.floor(t.maxSeconds / 86_400)),
  }
}

// ---- routes: canonical ids and variants, as the resolver's variantIndex

/**
 * `meta`: every raw route id in scope -> the public route (canonical id, name, colour, type), from the packs' route rows (`Tables.meta`).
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
    // One collator for all: made anew at each comparison it took a second on a weak phone
    const { compare } = new Intl.Collator(undefined, { numeric: true })
    for (const list of this.variants.values()) if (list.length > 1) list.sort(compare)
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

export const withRealtime = (scheduled: number, delay: number | null, time: number | null) =>
  time != null
    ? { at: time * 1000, delay: Math.round((time * 1000 - scheduled) / 1000) }
    : { at: scheduled + (delay ?? 0) * 1000, delay }

const tripIdSets = new WeakMap<ScheduleRoute, Set<string>>()
export const hasTrip = (route: ScheduleRoute | undefined, tripId: string) => {
  if (!route) return false
  let set = tripIdSets.get(route)
  if (!set) tripIdSets.set(route, (set = new Set(routeTripIds(route))))
  return set.has(tripId)
}

/** How far `atLeast` looks for departures (as in the resolver and the Swift engine) */
const LOOK_AHEAD_HOURS = 36

/** A service day as a request sees it: the trips of the day that can be in the request's window leave between `lo` and `hi` (s) */
type Window = { date: string; day: number; compact: string; base: number; lo: number; hi: number }

/** The first of a[from ..< to] (sorted) that is at least `value`; `to` when none is */
function lowerBound(a: Int32Array, from: number, to: number, value: number) {
  while (from < to) {
    const mid = (from + to) >> 1
    if (a[mid] < value) from = mid + 1
    else to = mid
  }
  return from
}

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

/** Every call in the window, in no order; with `firstOnly` just the first one found (is there any?) */
function rowsWithin(
  data: ScheduleData,
  book: RouteBook,
  rt: Realtime,
  q: DeparturesQuery,
  stopName: (stopId: string) => string | null,
  hours: number,
  firstOnly = false,
): Row[] {
  const stopIds = q.stopIds.slice(0, 60)
  const routeIds = q.routeIds?.length ? book.expand(q.routeIds.slice(0, 60)) : null
  const routeSet = routeIds ? new Set(routeIds) : null
  const arrivals = !!q.arrivals
  if (stopIds.length === 0) return []
  const start = q.after ? new Date(q.after).getTime() : q.now ?? Date.now()
  const from = start - 60_000
  const to = start + hours * 3_600_000
  const fromDay = dayNumber(localDate(from))
  const toDay = dayNumber(localDate(to))
  // Service days that can have departures in the window: from as far back as the longest trip runs, to the day of `to`
  const back = data.lookBackDays
  const dates = Array.from({ length: toDay - fromDay + 1 + back }, (_, i) => dateOfDay(fromDay - back + i))
  const windows: Window[] = dates.map((date) => {
    const base = serviceBase(date)
    // From 90 min before: a vehicle running that late is still to come (rows that have left are cut below)
    return { date, day: dayNumber(date), compact: date.replace(/-/g, ''), base, lo: Math.floor((from - 90 * 60_000 - base) / 1000), hi: Math.ceil((to + 5 * 60_000 - base) / 1000) }
  })

  const rows: Row[] = []
  const scheduledTrips = new Set<string>()
  // The windows a run of trips can have departures in (filled again for each run)
  const on: Window[] = []
  for (const stopId of stopIds) {
    const n = data.stopNumber.get(stopId)
    if (n === undefined) continue
    for (const { route, pattern, pos } of data.atStop.get(n) ?? []) {
      const p = route.patterns[pattern]
      const last = pos === p.stops.length - 1
      if (last && !arrivals) continue
      const { profiles, trips } = routeTrips(route)
      const ids = routeTripIds(route)
      // A trip leaves here between its start and this long after it
      const slack = profiles.maxDep[pos]
      let twice: boolean | undefined
      for (let run = trips.patternRuns[2 * pattern]; run < trips.patternRuns[2 * pattern + 1]; run++) {
        const first = trips.runFirst[run], end = trips.runFirst[run + 1]
        if (first === end) continue
        // The days some trip of the run can be here in (its trips are sorted by start) and its service runs on: mostly none,
        // so nothing is cleared or pushed for most runs
        const service = trips.service[first], earliest = trips.start[first], latest = trips.start[end - 1] + slack
        if (on.length) on.length = 0
        for (const w of windows) if (latest >= w.lo && earliest <= w.hi && runsOn(data.calendar, service, w.day)) on.push(w)
        if (!on.length) continue
        // Only the trips that start in time for one of them: a later day looks at earlier times
        for (let t = lowerBound(trips.start, first, end, on[on.length - 1].lo - slack); t < end && trips.start[t] <= on[0].hi; t++) {
          const prof = trips.profile[t]
          const depSec = trips.start[t] + profiles.dep[prof][pos]
          for (const w of on) {
            if (depSec < w.lo || depSec > w.hi) continue
            const tripId = ids[t]
            // A cancelled trip and a stop the trip skips don't depart
            const cancelledDates = rt.cancelled.get(tripId)
            if (cancelledDates && cancelledDates.some((d) => d == null || d === w.compact)) continue
            // A trip that calls at the stop twice: the update's stop sequence (1-based, consecutive in BKK's feed) says which call
            twice ??= p.stops.indexOf(n) !== p.stops.lastIndexOf(n)
            const u =
              (rt.byTripStop.size ? rt.byTripStop.get(`${tripId}|${stopId}`) : undefined)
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
            if (firstOnly) return rows
          }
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
    if (firstOnly) return rows
  }
  return rows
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
  const perLine = q.perLine ? Math.min(Math.max(1, q.perLine), 10) : null
  const rows = rowsWithin(data, book, rt, q, stopName, hours)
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
  // Only the times are needed: nothing to name or format. With more than 1000 the 1000th counts as the last
  const soon = rowsWithin(data, book, rt, { ...q, now }, () => null, LAST_SOON_MS / 3_600_000).map((r) => r.departure.at).sort((a, b) => a - b)
  const last = soon.length ? soon[Math.min(soon.length, 1000) - 1] : 0
  if (last <= now) return null
  const dayEnd = serviceBase(dateOfDay(dayNumber(localDate(now - 3 * 3_600_000)) + 1)) + 3 * 3_600_000
  const until = Math.max(dayEnd, last + 90 * 60_000)
  // From a minute after the last one (the window starts a minute before `after`)
  const from = last + 120_000
  // Anything later at all: the first one found settles it
  const later = until > from && rowsWithin(data, book, rt, { ...q, after: new Date(from) }, () => null, (until - from) / 3_600_000, true)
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

/**
 * The requested stops the schedule answers by itself for a request at the moment `at`: it has every departure from them
 * (see `covered`), and its calendar reaches as far as the request can look (LOOK_AHEAD_HOURS; the trains' calendar is cut
 * where BKK's feed ends, while the API knows further). The others need the API.
 */
export const covers = (data: ScheduleData, stopIds: string[], at: number) => {
  const day = dayNumber(localDate(at + LOOK_AHEAD_HOURS * 3_600_000))
  return stopIds.filter((s) => {
    const n = data.stopNumber.get(s)
    return n !== undefined && data.covered[n] === 1 && day < data.stopEnd[n]
  })
}

/** Of these stops, the ones /realtime has anything for (it only knows BKK's feed) */
export const realtimeStops = (data: ScheduleData, stopIds: string[]) =>
  stopIds.filter((s) => {
    const n = data.stopNumber.get(s)
    return n !== undefined && data.realtime[n] === 1
  })
