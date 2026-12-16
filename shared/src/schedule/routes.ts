import type { RouteRef } from '../api'
import { routeString, routeTripIds, routeTrips, runsOn, type ScheduleRoute } from './decode'
import { cleanHeadsign, dayNumber, hasTrip, localDate, serviceBase, withRealtime, type Realtime, type RouteBook, type ScheduleData } from './engine'

/**
 * A line's directions and one trip's calls from the offline schedule, with the rules of the server's `route.directions` and
 * `trip` resolvers (server/src/resolvers.ts, common/directions.ts). Mirrors iOS's ScheduleRoutes.swift. Pure: names and
 * positions come from the caller (the stops snapshot has them); server/scripts/dump-route-cases.ts compares it with the
 * resolvers.
 */

export type StopPlace = { name: string; lat: number; lon: number }
export type ScheduleDirection = { directionId: number; headsign: string; /** every destination, the main ones first */ headsigns: string[]; stops: string[] }
export type ScheduleCall = {
  stopId: string
  /** 1-based, as in BKK's feed (trains and Volán may number theirs otherwise) */
  sequence: number
  arrival: number
  departure: number
  arrivalDelay: number | null
  departureDelay: number | null
  realtime: boolean
}
export type ScheduleTrip = { serviceDate: string; headsign: string | null; route: RouteRef | null; calls: ScheduleCall[] }

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const least = (ids: string[], trips: Int32Array) => {
  let min: string | null = null
  for (const t of trips) if (min === null || ids[t] < min) min = ids[t]
  return min ?? ''
}

// ---- a line

/** The directions of a line (at most two); empty when the schedule doesn't have it. */
export function scheduleDirections(data: ScheduleData, book: RouteBook, routeId: string, place: (stopId: string) => StopPlace | null, now = Date.now()): ScheduleDirection[] {
  const routes = book.routeVariants(routeId).flatMap((id) => data.routeById.get(id) ?? [])
  if (!routes.length) return []
  return routes.some((r) => data.liveRoutes.has(r.routeId)) ? cityDirections(data, routes, now) : runDirections(data, routes, place)
}

/**
 * BKK and the HÉV: the variant that runs today (no service today: the one with the most trips), each direction headed by its
 * most common headsign, with the stops of that headsign's longest trip.
 */
function cityDirections(data: ScheduleData, routes: ScheduleRoute[], now: number): ScheduleDirection[] {
  const today = dayNumber(localDate(now))
  const most = (count: (r: ScheduleRoute) => number) => {
    let best: ScheduleRoute | null = null, max = 0
    for (const r of routes) {
      const n = count(r)
      if (n > max) [best, max] = [r, n]
    }
    return best
  }
  const route = most((r) => routeTrips(r).trips.service.reduce((n, s) => n + (runsOn(data.calendar, s, today) ? 1 : 0), 0)) ?? most((r) => routeTrips(r).trips.count)
  if (!route) return []
  const { byPattern } = routeTrips(route).trips
  const named = (n: number) => routeString(route, n)
  type Group = { key: string; direction: number; headsign: string | null; trips: number; longest: number }
  const groups: Group[] = []
  route.patterns.forEach((p, i) => {
    const trips = byPattern[i].length
    if (!trips) return
    const headsign = named(p.headsign)
    let g = groups.find((x) => x.direction === p.direction && x.headsign === headsign)
    // Trips without a direction are told apart by headsign
    if (!g) groups.push((g = { key: p.direction >= 0 ? `${p.direction}` : `h:${headsign ?? ''}`, direction: p.direction, headsign, trips: 0, longest: -1 }))
    g.trips += trips
    if (g.longest < 0 || p.stops.length > route.patterns[g.longest].stops.length) g.longest = i
  })
  // Equals in the order the server's queries give them (direction, headsign), or the page would change when its answer comes
  groups.sort((a, b) => b.trips - a.trips || a.direction - b.direction || order(a.headsign ?? '', b.headsign ?? ''))
  const ids = routeTripIds(route)
  const longest = (g: Group) => {
    const n = route.patterns[g.longest].stops.length
    const equal = route.patterns.flatMap((p, i) => (p.stops.length === n && p.direction === g.direction && byPattern[i].length && named(p.headsign) === g.headsign ? [i] : []))
    // of several, the one with the first trip id
    return equal.length < 2 ? g.longest : equal.map((i) => ({ i, first: least(ids, byPattern[i]) })).reduce((a, b) => (b.first < a.first ? b : a)).i
  }
  const seen = new Set<string>()
  return groups
    .filter((g) => !seen.has(g.key) && seen.add(g.key))
    .slice(0, 2)
    .map((g, i) => ({
      directionId: g.direction >= 0 ? g.direction : i,
      headsign: cleanHeadsign(g.headsign) ?? '',
      headsigns: [...new Set(groups.filter((x) => x.key === g.key).flatMap((x) => cleanHeadsign(x.headsign) || []))],
      stops: Array.from(route.patterns[longest(g)].stops, (n) => data.stops[n]),
    }))
}

type Run = { key: string; first: string; headsign: string | null; trips: number; stops: (StopPlace & { id: string })[] }

/**
 * Trains and Volán: the runs have no direction, so each is placed by the order of the stops it shares with the others
 * (common/directions.ts), and a direction is headed by the farthest ends its runs have.
 */
function runDirections(data: ScheduleData, routes: ScheduleRoute[], place: (stopId: string) => StopPlace | null): ScheduleDirection[] {
  const runs: Run[] = []
  for (const route of routes) {
    const ids = routeTripIds(route), { byPattern } = routeTrips(route).trips
    route.patterns.forEach((p, i) => {
      if (!byPattern[i].length || p.stops.length < 2) return
      const stops = Array.from(p.stops, (n) => {
        const id = data.stops[n]
        return { id, ...(place(id) ?? { name: id, lat: 0, lon: 0 }) }
      })
      runs.push({ key: stops.map((s) => s.id).join('|'), first: least(ids, byPattern[i]), headsign: cleanHeadsign(routeString(route, p.headsign)), trips: byPattern[i].length, stops })
    })
  }
  if (!runs.length) return []
  // In the order the server meets them: by trip id
  runs.sort((a, b) => order(a.first, b.first))
  const longestOf = (list: Run[]) => list.reduce((a, b) => (b.stops.length > a.stops.length ? b : a))
  const longest = longestOf(runs)
  const way = placed(runs, longest)
  const along = (s: StopPlace) => {
    let at = 0, min = Infinity
    longest.stops.forEach((q, i) => {
      const x = (q.lon - s.lon) * 0.68, y = q.lat - s.lat, d = x * x + y * y
      if (d < min) [min, at] = [d, i]
    })
    return at
  }
  return [0, 1].flatMap((direction) => {
    const mine = runs.filter((r) => way.get(r.key) === direction)
    if (!mine.length) return []
    const heads = new Map<string, { n: number; reach: number }>()
    for (const r of mine) {
      if (!r.headsign) continue
      const h = heads.get(r.headsign)
      if (h) h.n += r.trips
      else heads.set(r.headsign, { n: r.trips, reach: along(r.stops[r.stops.length - 1]) * (direction === 0 ? 1 : -1) })
    }
    const headsigns = [...heads].sort(([, a], [, b]) => b.reach - a.reach || b.n - a.n).map(([name]) => name)
    return [{ directionId: direction, headsign: headsigns.slice(0, 3).join(' / '), headsigns, stops: longestOf(mine).stops.map((s) => s.id) }]
  })
}

/** Stop list -> 0 (the reference's way) or 1 */
function placed(runs: Run[], reference: Run): Map<string, number> {
  const patterns: { run: Run; order: Map<string, number> }[] = []
  const seen = new Set<string>()
  for (const run of runs) {
    if (seen.has(run.key)) continue
    seen.add(run.key)
    const at = new Map<string, number>()
    run.stops.forEach((s, i) => at.has(s.name) || at.set(s.name, i))
    patterns.push({ run, order: at })
  }
  const dir: (number | null)[] = patterns.map(() => null)
  const best = new Map<number, number>()
  const start = patterns.findIndex((p) => p.run.key === reference.key)
  dir[start] = 0
  const queue = [start]
  for (;;) {
    while (queue.length) {
      const q = queue.shift()!
      patterns.forEach((p, i) => {
        if (dir[i] !== null) return
        // > 0: the shared stops come in the same order, < 0: the other way round
        let sign = 0, before: number | null = null
        for (const name of p.order.keys()) {
          const at = patterns[q].order.get(name)
          if (at === undefined) continue
          if (before !== null) sign += Math.sign(at - before)
          before = at
        }
        const s = sign * (dir[q] === 0 ? 1 : -1)
        if (s !== 0 && Math.abs(s) > Math.abs(best.get(i) ?? 0)) best.set(i, s)
      })
    }
    let next = -1
    for (const [i, s] of best) if (dir[i] === null && (next < 0 || Math.abs(s) > Math.abs(best.get(next)!))) next = i
    if (next < 0) break
    dir[next] = best.get(next)! > 0 ? 0 : 1
    queue.push(next)
  }
  const heading = ({ stops }: Run) => {
    const a = stops[0], b = stops[stops.length - 1]
    return [(b.lon - a.lon) * 0.68, b.lat - a.lat]
  }
  const [rx, ry] = heading(reference)
  return new Map(
    patterns.map(({ run }, i) => {
      const [x, y] = heading(run)
      return [run.key, dir[i] ?? (x * rx + y * ry >= 0 ? 0 : 1)]
    }),
  )
}

// ---- a trip

/**
 * A trip on a service day, with the real times known for its stops; null when the schedule doesn't have it or it doesn't run
 * that day. `routeId`, `stopId`: the line it was listed under and a stop it calls at, to find it without reading every line.
 */
export function scheduleTrip(data: ScheduleData, book: RouteBook, rt: Realtime, q: { tripId: string; serviceDate: string; routeId?: string | null; stopId?: string | null }): ScheduleTrip | null {
  const day = dayNumber(q.serviceDate)
  if (!Number.isFinite(day)) return null
  let candidates = q.routeId ? book.routeVariants(q.routeId).flatMap((id) => data.routeById.get(id) ?? []) : []
  // (the feed may say a vehicle runs as another line than the one it is scheduled on)
  const n = q.stopId ? data.stopNumber.get(q.stopId) : undefined
  if (n !== undefined) candidates = candidates.concat((data.atStop.get(n) ?? []).map((o) => o.route))
  if (!candidates.length) candidates = data.routes
  const route = [...new Set(candidates)].find((r) => hasTrip(r, q.tripId))
  if (!route) return null
  const { trips, profiles } = routeTrips(route)
  const t = routeTripIds(route).indexOf(q.tripId)
  if (t < 0 || t >= trips.count || !runsOn(data.calendar, trips.service[t], day)) return null
  const p = route.patterns[trips.pattern[t]], arr = profiles.arr[trips.profile[t]], dep = profiles.dep[trips.profile[t]]
  if (dep?.length !== p.stops.length) return null
  const base = serviceBase(q.serviceDate) + trips.start[t] * 1000
  const calls = Array.from(p.stops, (s, i): ScheduleCall => ({
    stopId: data.stops[s], sequence: i + 1, arrival: base + arr[i] * 1000, departure: base + dep[i] * 1000, arrivalDelay: null, departureDelay: null, realtime: false,
  }))
  applyRealtime(calls, rt, q.tripId, q.serviceDate.replace(/-/g, ''))
  return { serviceDate: q.serviceDate, headsign: cleanHeadsign(routeString(route, p.headsign)), route: book.meta.get(route.routeId) ?? null, calls }
}

/**
 * The real times of a trip's stops. A delay known at one stop carries on to the next ones until the feed says otherwise (what
 * GTFS realtime means by it); the stops before the first known one keep the timetable's times.
 */
function applyRealtime(calls: ScheduleCall[], rt: Realtime, tripId: string, date: string) {
  if (!rt.byTripStop.size) return
  let carried: number | null = null
  for (const c of calls) {
    const twice = calls.some((x) => x !== c && x.stopId === c.stopId)
    const u = rt.byTripStop.get(`${tripId}|${c.stopId}`)?.find((x) => (x.trip.startDate == null || x.trip.startDate === date) && (!twice || x.seq == null || x.seq === c.sequence))
    if (u && (u.arrivalTime ?? u.departureTime ?? u.arrivalDelay ?? u.departureDelay) != null) {
      const a = withRealtime(c.arrival, u.arrivalDelay, u.arrivalTime), d = withRealtime(c.departure, u.departureDelay, u.departureTime)
      Object.assign(c, { arrival: a.at, arrivalDelay: a.delay, departure: d.at, departureDelay: d.delay, realtime: true })
      carried = d.delay ?? a.delay
    } else if (carried != null) {
      Object.assign(c, { arrival: c.arrival + carried * 1000, arrivalDelay: carried, departure: c.departure + carried * 1000, departureDelay: carried, realtime: true })
    }
  }
}
