import { routeTripIds, routeTrips, runsOn, type ScheduleRoute } from '../schedule/decode'
import { dayNumber, serviceBase, type ScheduleData } from '../schedule/engine'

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
  /** per trip: arrival / departure offsets per position (the route's profile arrays, shared) */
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
  for (let y = cy - dLat; y <= cy + dLat; y++)
    for (let x = cx - dLon; x <= cx + dLon; x++) {
      const list = net.grid.get(y * 100_000 + x)
      if (!list) continue
      for (const s of list) {
        const d = metres(lat, lon, net.lat[s], net.lon[s])
        if (d <= radius) {
          stops.push(s)
          dist.push(d)
        }
      }
    }
  return { stops, dist }
}

export function buildNetwork(data: ScheduleData, stops: PlannerStop[]): Network {
  const n = data.stops.length
  const lat = new Float64Array(n).fill(NaN), lon = new Float64Array(n).fill(NaN)
  const name: string[] = new Array(n).fill('')
  const station = new Int32Array(n).fill(-1)
  const stationNo = new Map<string, number>()
  for (const s of stops) {
    const i = data.stopNumber.get(s.stopId)
    if (i === undefined) continue
    lat[i] = s.lat
    lon[i] = s.lon
    name[i] = s.name
    let g = stationNo.get(s.station)
    if (g === undefined) stationNo.set(s.station, (g = stationNo.size))
    station[i] = g
  }
  const usable = new Uint8Array(n)
  for (const r of data.routes) for (const p of r.patterns) for (const s of p.stops) if (s < n && !Number.isNaN(lat[s])) usable[s] = 1
  const grid = new Map<number, number[]>()
  for (let s = 0; s < n; s++) {
    if (!usable[s]) continue
    if (station[s] < 0) station[s] = stationNo.size + s
    const c = cell(lat[s], lon[s])
    const list = grid.get(c)
    if (list) list.push(s)
    else grid.set(c, [s])
  }
  const net: Network = { data, n, lat, lon, name, station, usable, fpOff: new Int32Array(n + 1), fpTo: new Int32Array(0), fpDist: new Float32Array(0), fpWalk: new Float32Array(0), grid, days: new Map(), minGraph: null, ws: null, hubs: null }
  const to: number[] = [], dist: number[] = []
  for (let s = 0; s < n; s++) {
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
  net.fpTo = Int32Array.from(to)
  net.fpDist = Float32Array.from(dist)
  net.fpWalk = new Float32Array(to.length)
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

/** The footpath a -> b in estimate metres (`fpMetres`; 0 for the same stop, -1 when there is none) */
export function footpath(net: Network, a: number, b: number, detour: number): number {
  if (a === b) return 0
  for (let j = net.fpOff[a]; j < net.fpOff[a + 1]; j++) if (net.fpTo[j] === b) return fpMetres(net, j, detour)
  return -1
}

export const dateOfDay = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)

/**
 * A trip's realtime shift: seconds of delay (the whole trip is moved by it), null = cancelled, undefined/0 = as scheduled.
 * `date` is the trip's service date.
 */
export type TripDelay = (tripId: string, date: string) => number | null | undefined

/** How far into the next morning the following service day's trips are included */
const NEXT_DAY_UNTIL = 8 * 3600

/** `delayRoutes`: the only routes `delay` has anything for (others keep their trip ids undecoded, which is slow on a phone) */
export function buildTimetable(net: Network, date: string, delay?: TripDelay | null, delayRoutes?: Set<string> | null): Timetable {
  const { data } = net
  const day = dayNumber(date)
  const cal = data.calendar
  const runs = new Uint8Array(cal.services.length)
  for (let svc = 0; svc < runs.length; svc++) for (let o = 0; o < 3; o++) if (runsOn(cal, svc, day + o - 1)) runs[svc] |= 1 << o
  const dates = [dateOfDay(day - 1), date, dateOfDay(day + 1)]
  const starts = dates.map((d) => (serviceBase(d) - serviceBase(date)) / 1000)
  const lines: Line[] = []
  let total = 0
  for (const route of data.routes) {
    const { profiles, trips } = routeTrips(route)
    const ids = delay && (!delayRoutes || delayRoutes.has(route.routeId)) ? routeTripIds(route) : null
    for (let p = 0; p < route.patterns.length; p++) {
      const pat = route.patterns[p]
      const len = pat.stops.length
      if (len < 2) continue
      // candidates: (start, trip, day offset) triples
      const cand: number[] = []
      for (const t of trips.byPattern[p]) {
        const r = runs[trips.service[t]]
        if (!r) continue
        const arr = profiles.arr[trips.profile[t]]
        if (!arr || arr.length < len) continue
        for (let o = 0; o < 3; o++) {
          if (!(r & (1 << o))) continue
          let s = trips.start[t] + starts[o]
          if (delay && ids) {
            const d = delay(ids[t], dates[o])
            if (d === null) continue
            if (d) s += d
          }
          if (o === 0 && s + arr[len - 1] < 0) continue
          if (o === 2 && s > starts[2] + NEXT_DAY_UNTIL) continue
          cand.push(s, t, o - 1)
        }
      }
      const count = cand.length / 3
      if (!count) continue
      const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => cand[a * 3] - cand[b * 3] || cand[a * 3 + 1] - cand[b * 3 + 1])
      // Greedy split into groups where no trip overtakes the one before it (almost always one group)
      const groups: number[][] = []
      for (const i of order) {
        const s = cand[i * 3], t = cand[i * 3 + 1]
        const arr = profiles.arr[trips.profile[t]], dep = profiles.dep[trips.profile[t]]
        let placed = false
        for (const g of groups) {
          const j = g[g.length - 1]
          const s0 = cand[j * 3], t0 = cand[j * 3 + 1]
          const arr0 = profiles.arr[trips.profile[t0]], dep0 = profiles.dep[trips.profile[t0]]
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
        const line: Line = { route, pattern: p, stops: pat.stops, flags: pat.flags, n: m, start: new Int32Array(m), trip: new Int32Array(m), day: new Int8Array(m), arr: new Array(m), dep: new Array(m) }
        for (let k = 0; k < m; k++) {
          const i = g[k], t = cand[i * 3 + 1]
          line.start[k] = cand[i * 3]
          line.trip[k] = t
          line.day[k] = cand[i * 3 + 2]
          line.arr[k] = profiles.arr[trips.profile[t]]
          line.dep[k] = profiles.dep[trips.profile[t]]
        }
        lines.push(line)
        total += m
      }
    }
  }
  const n = net.n
  const slOff = new Int32Array(n + 1)
  for (const l of lines) for (const s of l.stops) if (s < n) slOff[s + 1]++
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
  return { date, day, starts, lines, slOff, slLine, slPos, trips: total }
}

/** The (cached) timetable of a service day; at most three days are kept */
export function timetableFor(net: Network, date: string): Timetable {
  let tt = net.days.get(date)
  if (!tt) {
    if (net.days.size >= 3) net.days.delete(net.days.keys().next().value!)
    tt = buildTimetable(net, date)
    net.days.set(date, tt)
  }
  return tt
}
