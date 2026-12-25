import { routeTripIds, routeTrips, runsOn, type ScheduleRoute } from '../schedule/decode'
import { dayNumber, serviceBase, type ScheduleData } from '../schedule/engine'
import { finish, type Steps } from '../slices'
import type { NetExits } from './exits'

/**
 * What the journey planner (./plan.ts) searches: the decoded offline schedule plus stop positions from the stops snapshot.
 * - static part (per schedule version): stop coordinates, footpaths between nearby stops, a grid for "stops near a point";
 * - per service day (built on first use, ~tens of ms, cached): every trip running that day, the evening before or the
 *   morning after, grouped into "lines" (a pattern's trips that never overtake each other, sorted by time) as RAPTOR needs.
 * Walks between nearby stops come from OpenStreetMap when the schedule has its walks file (`applyWalks`, ./walks.ts); any
 * other walk is a straight line, multiplied by a detour factor at query time.
 */

/** A stop as the stops snapshot has it (shared/src/stopsSnapshot.ts): its id, its stop group and its position */
export type PlannerStop = { stopId: string; station: string; name: string; lat: number; lon: number }

/** The snapshot's stations, flattened (structural, so this file needs nothing from the React-bound snapshot module) */
export function stopsFromSnapshot(stations: { stationId: string; name: string; stops?: { stopId: string; lat: number; lon: number }[] | null }[]): PlannerStop[] {
  const out: PlannerStop[] = []
  for (const st of stations) for (const s of st.stops ?? []) if (Number.isFinite(s.lat) && Number.isFinite(s.lon)) out.push({ stopId: s.stopId, station: st.stationId, name: st.name, lat: s.lat, lon: s.lon })
  return out
}

/** Footpaths are precomputed up to this straight-line distance (a query may allow less) */
export const FOOTPATH_MAX_M = 400
/** A walk with no known distance is the straight line x this (the default of `PlannerSettings.detour`) */
export const DETOUR = 1.3

export type Line = {
  route: ScheduleRoute
  pattern: number
  stops: Int32Array
  /** pickup*4 + dropoff per position */
  flags: Uint8Array
  n: number
  /** per trip (sorted; no trip overtakes an earlier one at any stop): start in seconds from the query day's midnight */
  start: Int32Array
  /** per trip: its index in the route's trips, and its service day relative to the query day (-1, 0, 1) */
  trip: Int32Array
  day: Int8Array
  /** per trip: arrival / departure offsets per position (the route's profile arrays, shared; a trip's own where the feed moves its stops differently) */
  arr: Int32Array[]
  dep: Int32Array[]
}

export type Timetable = {
  date: string
  day: number
  /** Where the day before, this day and the next one start, in seconds from this day's start (an hour off a whole day when the clocks change) */
  starts: number[]
  lines: Line[]
  /** lines through a stop: stop s has entries slOff[s] .. slOff[s+1] of (slLine, slPos) */
  slOff: Int32Array
  slLine: Int32Array
  slPos: Int32Array
  /** the lines of a route (by its place in the schedule's routes): lines[routeOff[r]] .. lines[routeOff[r + 1]] */
  routeOff: Int32Array
  /**
   * Hops a vehicle is making faster than its timetable says (it is catching up), by the stop they end at: (from, seconds) pairs.
   * The lower bounds are built from the timetable, so they need these too (./bounds.ts). null: none.
   */
  quicker: Map<number, number[]> | null
  trips: number
}

export type Csr = { off: Int32Array; to: Int32Array; w: Int32Array }

export type Network = {
  data: ScheduleData
  n: number
  lat: Float64Array
  lon: Float64Array
  name: string[]
  /** stop group number (same number = same station) */
  station: Int32Array
  /** 1 when some pattern stops there and its position is known */
  usable: Uint8Array
  fpOff: Int32Array
  fpTo: Int32Array
  /** straight-line metres */
  fpDist: Float32Array
  /** walking metres from OpenStreetMap (./walks.ts): 0 = not known (the straight line x detour is used), -1 = no walk */
  fpWalk: Float32Array
  /**
   * With the schedule's metro exits (./exits.ts; all zero without them), per footpath, in its direction: the seconds inside the
   * stations at its ends, on top of the walk (they don't shrink with the pace); the least seconds it takes (a change inside a
   * station); the exit it leaves its first stop by and the one it enters its second stop by (places in `exits.refs`, -1: none)
   */
  fpAdd: Int32Array
  fpMin: Int32Array
  fpFromExit: Int32Array
  fpToExit: Int32Array
  /** The metro exits (null: none loaded, every stop is a point) */
  exits: NetExits | null
  grid: Map<number, number[]>
  days: Map<string, Timetable>
  /** minimum ride seconds between consecutive stops, any day (forward and reversed), for lower bounds: built on first use */
  minGraph: { fwd: Csr; rev: Csr } | null
  /** scratch memory of the search, built on first use */
  ws: unknown
  hubs: unknown
}

const M_PER_DEG = 111_195
const RAD = Math.PI / 180
/** Straight-line metres (equirectangular: exact enough below a few km) */
export function metres(lat1: number, lon1: number, lat2: number, lon2: number) {
  const dy = (lat2 - lat1) * M_PER_DEG
  const dx = (lon2 - lon1) * M_PER_DEG * Math.cos(((lat1 + lat2) / 2) * RAD)
  return Math.sqrt(dx * dx + dy * dy)
}

const CELL_LAT = 0.005 // ~556 m
const CELL_LON = 0.0075 // ~563 m at Budapest
const cell = (lat: number, lon: number) => Math.floor(lat / CELL_LAT) * 100_000 + Math.floor(lon / CELL_LON)

/** Usable stops within `radius` straight-line metres of a point: [stop, metres] pairs, unsorted */
export function stopsNear(net: Network, lat: number, lon: number, radius: number): { stops: number[]; dist: number[] } {
  const stops: number[] = [], dist: number[] = []
  const dLat = Math.ceil(radius / (CELL_LAT * M_PER_DEG)), dLon = Math.ceil(radius / (CELL_LON * M_PER_DEG * Math.cos(lat * RAD)))
  const cy = Math.floor(lat / CELL_LAT), cx = Math.floor(lon / CELL_LON)
  // Further than this in one direction alone is too far: told without the exact distance, as most in these cells are (a metre and the
  // smallest cosine of the area to spare)
  const farLat = (radius + 1) / M_PER_DEG, farLon = (radius + 1) / (M_PER_DEG * Math.cos((Math.abs(lat) + farLat) * RAD))
  for (let y = cy - dLat; y <= cy + dLat; y++)
    for (let x = cx - dLon; x <= cx + dLon; x++) {
      const list = net.grid.get(y * 100_000 + x)
      if (!list) continue
      for (let i = 0; i < list.length; i++) {
        const s = list[i], sLat = net.lat[s], sLon = net.lon[s]
        if (sLat - lat > farLat || lat - sLat > farLat || sLon - lon > farLon || lon - sLon > farLon) continue
        const d = metres(lat, lon, sLat, sLon)
        if (d <= radius) {
          stops.push(s)
          dist.push(d)
        }
      }
    }
  return { stops, dist }
}

export const buildNetwork = (data: ScheduleData, stops: PlannerStop[]): Network => finish(networkSteps(data, stops))

export function* networkSteps(data: ScheduleData, stops: PlannerStop[]): Steps<Network> {
  const n = data.stops.length
  const lat = new Float64Array(n).fill(NaN), lon = new Float64Array(n).fill(NaN)
  const name: string[] = new Array(n).fill('')
  const station = new Int32Array(n).fill(-1)
  const stationNo = new Map<string, number>()
  let done = 0
  for (const s of stops) {
    if (++done % 2000 === 0) yield
    const i = data.stopNumber.get(s.stopId)
    if (i === undefined) continue
    lat[i] = s.lat
    lon[i] = s.lon
    name[i] = s.name
    let g = stationNo.get(s.station)
    if (g === undefined) stationNo.set(s.station, (g = stationNo.size))
    station[i] = g
  }
  yield
  const usable = new Uint8Array(n)
  for (const r of data.routes) {
    if (++done % 500 === 0) yield
    for (const p of r.patterns) {
      const st = p.stops
      for (let k = 0; k < st.length; k++) if (st[k] < n) usable[st[k]] = 1
    }
  }
  for (let s = 0; s < n; s++) if (Number.isNaN(lat[s])) usable[s] = 0
  const grid = new Map<number, number[]>()
  for (let s = 0; s < n; s++) {
    if (!usable[s]) continue
    if (station[s] < 0) station[s] = stationNo.size + s
    const c = cell(lat[s], lon[s])
    const list = grid.get(c)
    if (list) list.push(s)
    else grid.set(c, [s])
  }
  const net: Network = { data, n, lat, lon, name, station, usable, fpOff: new Int32Array(n + 1), fpTo: new Int32Array(0), fpDist: new Float32Array(0), fpWalk: new Float32Array(0), fpAdd: new Int32Array(0), fpMin: new Int32Array(0), fpFromExit: new Int32Array(0), fpToExit: new Int32Array(0), exits: null, grid, days: new Map(), minGraph: null, ws: null, hubs: null }
  const to: number[] = [], dist: number[] = []
  for (let s = 0; s < n; s++) {
    if (s % 50 === 0) yield
    net.fpOff[s] = to.length
    if (!usable[s]) continue
    const near = stopsNear(net, lat[s], lon[s], FOOTPATH_MAX_M)
    for (let k = 0; k < near.stops.length; k++)
      if (near.stops[k] !== s) {
        to.push(near.stops[k])
        dist.push(near.dist[k])
      }
  }
  net.fpOff[n] = to.length
  yield
  net.fpTo = new Int32Array(to)
  net.fpDist = new Float32Array(dist)
  net.fpWalk = new Float32Array(to.length)
  net.fpAdd = new Int32Array(to.length)
  net.fpMin = new Int32Array(to.length)
  net.fpFromExit = new Int32Array(to.length).fill(-1)
  net.fpToExit = new Int32Array(to.length).fill(-1)
  return net
}

/**
 * Footpath j in "estimate metres": what times `detour` is the walk. The real walk / detour when OpenStreetMap's is known, else
 * the straight line, so the planner's estimate arithmetic stays the same either way; -1 when there is no walk.
 */
export function fpMetres(net: Network, j: number, detour: number): number {
  const w = net.fpWalk[j]
  return w > 0 ? w / detour : w < 0 ? -1 : net.fpDist[j]
}

/** Which footpath is a -> b (-1: none) */
export function fpIndex(net: Network, a: number, b: number): number {
  for (let j = net.fpOff[a]; j < net.fpOff[a + 1]; j++) if (net.fpTo[j] === b) return j
  return -1
}

/**
 * The seconds footpath j takes at `secPerM` per estimate metre: the walk, plus the seconds inside the stations at its ends
 * (metro exits), and at least a change's own seconds. Only for a footpath with a walk (`fpMetres` >= 0).
 */
export function fpSeconds(net: Network, j: number, detour: number, secPerM: number): number {
  return Math.max(net.fpMin[j], Math.ceil(fpMetres(net, j, detour) * secPerM) + net.fpAdd[j])
}

/** The footpath a -> b in estimate metres (`fpMetres`; 0 for the same stop, -1 when there is none) */
export function footpath(net: Network, a: number, b: number, detour: number): number {
  if (a === b) return 0
  for (let j = net.fpOff[a]; j < net.fpOff[a + 1]; j++) if (net.fpTo[j] === b) return fpMetres(net, j, detour)
  return -1
}

export const dateOfDay = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)

/** Which call position `pos` is when the trip calls at that stop twice (1-based: the feed's stop sequence), else 0 */
export const callAt = (stops: Int32Array, pos: number) => (stops.indexOf(stops[pos]) !== stops.lastIndexOf(stops[pos]) ? pos + 1 : 0)

/** What the feed says of a trip at one stop (and which call there): its delay or the real times */
export type TripReport = { stopId: string; seq: number | null; arrivalDelay: number | null; departureDelay: number | null; arrivalTime: number | null; departureTime: number | null }
/** A trip's realtime: null = cancelled, undefined = nothing known (as scheduled), else every report the feed has of it. `date` is the trip's service date. */
export type TripDelay = (tripId: string, date: string) => TripReport[] | null | undefined
/**
 * Realtime for plans: what the feed says of each trip, the only routes it says anything of (null: any; the others keep their
 * trip ids undecoded, which is slow on a phone, and their lines as they are), and the day timetables built around it, which
 * the plans of one refresh share.
 */
export type PlanDelays = { of: TripDelay; routes: Set<string> | null; days: Map<string, Timetable> }

/**
 * Seconds late at a stop by a report: its real time against the timetable's (`scheduledS`, unix s) where it gives one, else
 * its delay. The one reading of the feed for plans and for the journey's page (./live.ts), so the two can't disagree.
 */
export function reportedDelay(u: TripReport, scheduledS: number, departing: boolean): number | null {
  const time = departing ? u.departureTime : u.arrivalTime
  if (time) return Math.round(time - scheduledS)
  return departing ? (u.departureDelay ?? u.arrivalDelay) : (u.arrivalDelay ?? u.departureDelay)
}

const UNKNOWN = -0x40000000
/**
 * A trip's times with the feed's reports: `shift` on its start and its profile, the timetable's own arrays when every stop
 * moves alike (almost always). A stop with a report gets exactly that time (what the journey's page will show); one without
 * runs as late as the last reported stop before it (before the first: as that one), but never after the next reported stop.
 * `start`: the scheduled start (unix s). null: no report is of a stop of this pattern.
 */
export function liveProfile(us: TripReport[], stopNumber: Map<string, number>, stops: Int32Array, start: number, arr: Int32Array, dep: Int32Array): { shift: number; arr: Int32Array; dep: Int32Array } | null {
  const len = stops.length
  const a = new Int32Array(len).fill(UNKNOWN), d = new Int32Array(len).fill(UNKNOWN)
  let first = -1
  for (const u of us) {
    const stop = stopNumber.get(u.stopId)
    if (stop === undefined) continue
    // Which call: the report's stop sequence (1-based, consecutive in BKK's feed) when that is this stop, else the first one
    const pos = u.seq != null && stops[u.seq - 1] === stop ? u.seq - 1 : stops.indexOf(stop)
    if (pos < 0) continue
    const da = reportedDelay(u, start + arr[pos], false), dd = reportedDelay(u, start + dep[pos], true)
    if (da == null && dd == null) continue
    a[pos] = (da ?? dd)!
    d[pos] = (dd ?? da)!
    if (first < 0 || pos < first) first = pos
  }
  if (first < 0) return null
  const known = new Uint8Array(len)
  let last = a[first]
  for (let k = 0; k < len; k++) {
    if (d[k] !== UNKNOWN) {
      known[k] = 1
      last = d[k]
      a[k] += arr[k]
      d[k] += dep[k]
    } else {
      a[k] = arr[k] + last
      d[k] = dep[k] + last
    }
  }
  for (let k = len - 2; k >= 0; k--)
    if (!known[k]) {
      if (d[k] > a[k + 1]) d[k] = a[k + 1]
      if (a[k] > d[k]) a[k] = d[k]
    }
  // (a feed that contradicts itself: time still doesn't run backwards)
  for (let k = 0; k < len; k++) {
    if (k > 0 && a[k] < d[k - 1]) a[k] = d[k - 1]
    if (d[k] < a[k]) d[k] = a[k]
  }
  const shift = d[0] - dep[0]
  let same = true
  for (let k = 0; k < len; k++) {
    a[k] -= shift
    d[k] -= shift
    if (a[k] !== arr[k] || d[k] !== dep[k]) same = false
  }
  return same ? { shift, arr, dep } : { shift, arr: a, dep: d }
}

/** In a candidate's number: added to its start (days before midnight are negative), and more trips than any route has */
const BIAS = 1 << 20, TRIPS = 1 << 20
/** How far into the next morning the following service day's trips are included */
const NEXT_DAY_UNTIL = 8 * 3600

/**
 * A day's timetable. With `delays`, the routes they name are built around them; with `base` too (the same day's timetable
 * without delays), every other route's lines are taken from it as they are.
 */
export const buildTimetable = (net: Network, date: string, delays?: PlanDelays | null, base?: Timetable | null): Timetable => finish(timetableSteps(net, date, delays, base))

function* timetableSteps(net: Network, date: string, delays?: PlanDelays | null, base?: Timetable | null): Steps<Timetable> {
  const { data } = net
  const day = dayNumber(date)
  const cal = data.calendar
  const runs = new Uint8Array(cal.services.length)
  for (let svc = 0; svc < runs.length; svc++) for (let o = 0; o < 3; o++) if (runsOn(cal, svc, day + o - 1)) runs[svc] |= 1 << o
  const dates = [dateOfDay(day - 1), date, dateOfDay(day + 1)]
  const bases = dates.map((d) => serviceBase(d) / 1000)
  const starts = bases.map((b) => b - bases[1])
  // The day before's trips count while they end after this day's midnight: an hour before time 0 on the night the clocks go back
  const early = Math.min(0, starts[0] + 86_400)
  const lines: Line[] = []
  const routeOff = new Int32Array(data.routes.length + 1)
  let quicker: Map<number, number[]> | null = null
  let total = 0
  for (let ri = 0; ri < data.routes.length; ri++) {
    const route = data.routes[ri]
    routeOff[ri] = lines.length
    const live = !!delays && (!delays.routes || delays.routes.has(route.routeId))
    if (base && !live) {
      for (let l = base.routeOff[ri]; l < base.routeOff[ri + 1]; l++) {
        lines.push(base.lines[l])
        total += base.lines[l].n
      }
      continue
    }
    if (ri % 16 === 0) yield
    const { profiles, trips } = routeTrips(route)
    const ids = live ? routeTripIds(route) : null
    for (let p = 0; p < route.patterns.length; p++) {
      const pat = route.patterns[p]
      const len = pat.stops.length
      if (len < 2) continue
      // candidates: start, trip and day offset in one number each, so that sorting them is sorting numbers; and the profiles of
      // their own the feed gives some
      const cand: number[] = []
      let own: Map<number, { arr: Int32Array; dep: Int32Array }> | null = null
      // Run by run: its trips all have the same service, and most run on none of the three days
      for (let k = trips.patternRuns[2 * p]; k < trips.patternRuns[2 * p + 1]; k++) {
        const t0 = trips.runFirst[k], t1 = trips.runFirst[k + 1]
        if (t0 === t1) continue
        const r = runs[trips.service[t0]]
        if (!r) continue
        for (let o = 0; o < 3; o++) {
          if (!(r & (1 << o))) continue
          for (let t = t0; t < t1; t++) {
            const arr0 = profiles.arr[trips.profile[t]]
            if (!arr0 || arr0.length < len) continue
            let s = trips.start[t] + starts[o]
            let arr = arr0, live: { arr: Int32Array; dep: Int32Array } | undefined
            if (delays && ids) {
              const us = delays.of(ids[t], dates[o])
              if (us === null) continue
              const dep0 = profiles.dep[trips.profile[t]]
              const p = us && liveProfile(us, data.stopNumber, pat.stops, bases[o] + trips.start[t], arr0, dep0)
              if (p) {
                s += p.shift
                if (p.arr !== arr0) {
                  arr = p.arr
                  live = p
                  for (let k = 0; k + 1 < len; k++) {
                    const sec = p.arr[k + 1] - p.dep[k]
                    if (sec >= arr0[k + 1] - dep0[k] || pat.stops[k] === pat.stops[k + 1]) continue
                    const list = (quicker ??= new Map()).get(pat.stops[k + 1])
                    if (list) list.push(pat.stops[k], sec)
                    else quicker.set(pat.stops[k + 1], [pat.stops[k], sec])
                  }
                }
              }
            }
            if (o === 0 && s + arr[len - 1] < early) continue
            if (o === 2 && s > starts[2] + NEXT_DAY_UNTIL) {
              // (a run's trips are in order of their start: as scheduled, the rest is later still)
              if (!live && !ids) break
              continue
            }
            const c = ((s + BIAS) * TRIPS + t) * 4 + o
            if (live) (own ??= new Map()).set(c, live)
            cand.push(c)
          }
        }
      }
      const count = cand.length
      if (!count) continue
      let sorted = true
      for (let i = 1; i < count && sorted; i++) sorted = cand[i - 1] < cand[i]
      const order = sorted ? cand : new Float64Array(cand).sort()
      const start = new Int32Array(count), trip = new Int32Array(count), offset = new Int8Array(count)
      const arrs: Int32Array[] = new Array(count), deps: Int32Array[] = new Array(count)
      for (let i = 0; i < count; i++) {
        const c = order[i], o = c % 4, rest = (c - o) / 4, t = rest % TRIPS
        start[i] = (rest - t) / TRIPS - BIAS
        trip[i] = t
        offset[i] = o - 1
        const mine = own?.get(c)
        arrs[i] = mine ? mine.arr : profiles.arr[trips.profile[t]]
        deps[i] = mine ? mine.dep : profiles.dep[trips.profile[t]]
      }
      // Greedy split into groups where no trip overtakes the one before it (almost always one group)
      const groups: number[][] = []
      for (let i = 0; i < count; i++) {
        const s = start[i], arr = arrs[i], dep = deps[i]
        let placed = false
        for (const g of groups) {
          const j = g[g.length - 1]
          const s0 = start[j], arr0 = arrs[j], dep0 = deps[j]
          let ok = true
          if (arr0 !== arr) for (let k = 0; k < len; k++) if (s + arr[k] < s0 + arr0[k] || s + dep[k] < s0 + dep0[k]) { ok = false; break }
          if (ok) {
            g.push(i)
            placed = true
            break
          }
        }
        if (!placed) groups.push([i])
      }
      for (const g of groups) {
        const m = g.length
        // (nearly always one group: the lists are the line's as they are)
        const line: Line =
          m === count
            ? { route, pattern: p, stops: pat.stops, flags: pat.flags, n: m, start, trip, day: offset, arr: arrs, dep: deps }
            : { route, pattern: p, stops: pat.stops, flags: pat.flags, n: m, start: new Int32Array(m), trip: new Int32Array(m), day: new Int8Array(m), arr: new Array(m), dep: new Array(m) }
        for (let k = 0; k < m && m < count; k++) {
          const i = g[k]
          line.start[k] = start[i]
          line.trip[k] = trip[i]
          line.day[k] = offset[i]
          line.arr[k] = arrs[i]
          line.dep[k] = deps[i]
        }
        lines.push(line)
        total += m
      }
    }
  }
  routeOff[data.routes.length] = lines.length
  const n = net.n
  const slOff = new Int32Array(n + 1)
  yield
  for (let l = 0; l < lines.length; l++) {
    const st = lines[l].stops
    for (let i = 0; i < st.length; i++) if (st[i] < n) slOff[st[i] + 1]++
  }
  yield
  for (let s = 0; s < n; s++) slOff[s + 1] += slOff[s]
  const fill = slOff.slice(0, n)
  const slLine = new Int32Array(slOff[n]), slPos = new Int32Array(slOff[n])
  for (let l = 0; l < lines.length; l++) {
    const st = lines[l].stops
    for (let i = 0; i < st.length; i++) {
      if (st[i] >= n) continue
      const j = fill[st[i]]++
      slLine[j] = l
      slPos[j] = i
    }
  }
  return { date, day, starts, lines, slOff, slLine, slPos, routeOff, quicker, trips: total }
}

/** The timetable of a service day without delays, kept in `net.days` */
export function* daySteps(net: Network, date: string): Steps<Timetable> {
  let tt = net.days.get(date)
  if (!tt) {
    tt = yield* timetableSteps(net, date)
    if (net.days.size >= 3) net.days.delete(net.days.keys().next().value!)
    net.days.set(date, tt)
  }
  return tt
}

/**
 * The (cached) timetable of a service day; at most three days are kept. With `delays`: that day around them, built once
 * for all the plans that share them, and only the delayed routes anew.
 */
export const timetableFor = (net: Network, date: string, delays?: PlanDelays | null): Timetable => finish(timetableForSteps(net, date, delays))
export function* timetableForSteps(net: Network, date: string, delays?: PlanDelays | null): Steps<Timetable> {
  const tt = yield* daySteps(net, date)
  if (!delays) return tt
  let live = delays.days.get(date)
  if (!live) delays.days.set(date, (live = yield* timetableSteps(net, date, delays, tt)))
  return live
}
