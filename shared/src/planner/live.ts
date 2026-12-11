import { routeString, routeTripIds } from '../schedule/decode'
import { cleanHeadsign, localDate, serviceBase, type Realtime, type RouteBook, type RtUpdate } from '../schedule/engine'
import { dateOfDay, timetableFor, type Network } from './network'
import { DEFAULT_SETTINGS, type Journey, type Leg, type RideLeg, type StopRef } from './plan'
import { earliestTrip } from './raptor'

/**
 * A journey being looked at, kept true: its rides' real times, what that does to the walks and changes between them, and the
 * other vehicles that go the same way. Mirrored by iOS (Models/Planner/JourneyLive.swift).
 */

const compact = (date: string) => date.replace(/-/g, '')
const forTrip = (u: RtUpdate, date: string) => !u.skipped && (u.trip.startDate == null || compact(u.trip.startDate) === date)
const look = (rt: Realtime, tripId: string, date: string, stopId: string) => rt.byTripStop.get(`${tripId}|${stopId}`)?.find((u) => forTrip(u, date))
const isCancelled = (rt: Realtime, tripId: string, date: string) => !!rt.cancelled.get(tripId)?.some((d) => d == null || compact(d) === date)

function delay(u: RtUpdate | undefined, scheduledS: number, departing: boolean): number | null {
  if (!u) return null
  const time = departing ? u.departureTime : u.arrivalTime
  if (time) return Math.round(time - scheduledS)
  return departing ? (u.departureDelay ?? u.arrivalDelay) : (u.arrivalDelay ?? u.departureDelay)
}

/** The ride with the feed's times. Where it says nothing any more (the vehicle has passed the stop), the last known ones stay. */
export function updatedRide(ride: RideLeg, baseMs: number, rt: Realtime): RideLeg {
  const date = compact(ride.serviceDate), base = baseMs / 1000
  const cancelled = isCancelled(rt, ride.tripId, date)
  const schedDep = ride.dep - ride.delayS, schedArr = ride.arr - ride.arrDelayS
  const dep = delay(look(rt, ride.tripId, date, ride.from.stopId), base + schedDep, true)
  const arr = delay(look(rt, ride.tripId, date, ride.to.stopId), base + schedArr, false)
  if (dep == null && arr == null) return cancelled === ride.cancelled ? ride : { ...ride, cancelled }
  const delayS = dep ?? ride.delayS
  const newDep = schedDep + delayS
  const newArr = Math.max(newDep, schedArr + (arr ?? dep ?? ride.arrDelayS))
  return { ...ride, cancelled, live: true, delayS, dep: newDep, arr: newArr, arrDelayS: newArr - schedArr }
}

/** The whole journey around its rides' new times: when to leave, what each change leaves, when you arrive. */
export function updatedJourney(j: Journey, baseMs: number, walkKmh: number, rt: Realtime, nowMs = Date.now()): Journey {
  const S = DEFAULT_SETTINGS
  const rides = j.legs.map((l) => (l.kind === 'ride' ? updatedRide(l, baseMs, rt) : null))
  if (rides.every((r, i) => !r || r === j.legs[i])) return j
  let departure = j.departure, arrival = j.arrival
  let previous: RideLeg | null = null
  let ifMissed: number | null = null
  const now = (nowMs - baseMs) / 1000
  const legs = j.legs.map((leg, i): Leg => {
    if (leg.kind === 'ride') return (previous = rides[i]!)
    const next = rides[i + 1], old = j.legs[i + 1]
    const c = leg.connection
    if (!c || !next || old?.kind !== 'ride') {
      // To the destination
      if (leg.role !== 'egress' || !previous) return leg
      arrival = previous.arr + leg.durationS
      return { ...leg, start: previous.arr }
    }
    let start: number
    if (previous) start = previous.arr
    else {
      // A later vehicle: first the hurry goes, then you can leave later
      const shift = next.dep - old.dep, need = c.hurry?.needS ?? 0
      start = leg.start + (shift > 0 ? Math.max(0, shift - need) : need > 0 ? 0 : shift)
      // An earlier one can't make you leave in the past: there is less time instead
      if (start < now) start = Math.max(start, Math.min(leg.start, now))
      departure = start
    }
    const availableS = next.dep - start, marginS = availableS - leg.durationS
    const needS = previous && leg.distanceM === 0 ? 0 : Math.max(0, leg.durationS + S.slackS - availableS)
    const pace = needS && availableS > S.hurrySlackS ? Math.max(walkKmh, (leg.distanceM * 3.6) / (availableS - S.hurrySlackS)) : walkKmh
    const missed = !!previous && availableS < leg.durationS / S.hurryFactor
    if (missed) ifMissed = Math.max(ifMissed ?? 0, c.ifMissedArrival ?? 0) || null
    return {
      ...leg,
      start,
      connection: {
        availableS,
        marginS,
        hurry: needS ? { needS, kmh: Math.round(pace * 10) / 10 } : null,
        fragile: !!previous && !needS && marginS < S.fragileMarginS,
        ifMissedArrival: c.ifMissedArrival,
      },
    }
  })
  // A change that won't work out: you arrive with what comes after it, where that is known
  return { ...j, departure, arrival: Math.max(arrival, ifMissed ?? arrival), legs }
}

/** The other vehicles from a ride's stop group to the one it ends at, leaving in this time (ms): soonest first. Times count from `baseMs`. */
function otherRides(net: Network, book: RouteBook, ride: RideLeg, baseMs: number, from: number, until: number, rt: Realtime): RideLeg[] {
  const a = net.data.stopNumber.get(ride.from.stopId), b = net.data.stopNumber.get(ride.to.stopId)
  if (a === undefined || b === undefined || net.station[a] === net.station[b] || until <= from) return []
  const date = localDate(from), dayMs = serviceBase(date)
  const tt = timetableFor(net, date)
  const lo = (from - dayMs) / 1000, hi = (until - dayMs) / 1000, shift = (dayMs - baseMs) / 1000
  const ref = (s: number): StopRef => ({ stopId: net.data.stops[s], name: net.name[s], lat: net.lat[s], lon: net.lon[s] })
  const lastAt = (stops: Int32Array, station: number, before: number) => {
    for (let i = before - 1; i >= 0; i--) if (net.station[stops[i]] === station) return i
    return -1
  }
  const out = new Map<string, RideLeg>()
  // Only lines through this stop group can do
  const seen = new Set<number>()
  for (let s = 0; s < net.n; s++) if (net.station[s] === net.station[a]) for (let k = tt.slOff[s]; k < tt.slOff[s + 1]; k++) seen.add(tt.slLine[k])
  for (const l of seen) {
    const line = tt.lines[l]
    const j = lastAt(line.stops, net.station[b], line.stops.length)
    if (j < 1 || (line.flags[j] & 3) === 1) continue
    const i = lastAt(line.stops, net.station[a], j)
    if (i < 0 || line.flags[i] >> 2 === 1) continue
    const route = line.route, pattern = route.patterns[line.pattern], ids = routeTripIds(route), meta = book.meta.get(route.routeId)
    // Half an hour back: a late one may still be coming
    for (let t = earliestTrip(line, i, lo - 1800); t >= 0 && t < line.n && line.start[t] + line.dep[t][i] <= hi; t++) {
      const tripId = ids[line.trip[t]], serviceDate = dateOfDay(tt.day + line.day[t])
      if (tripId === ride.tripId && serviceDate === ride.serviceDate) continue
      const r = updatedRide(
        {
          kind: 'ride',
          routeId: route.routeId,
          lineId: book.canonical(route.routeId),
          line: meta?.shortName ?? route.routeId,
          type: meta?.type ?? null,
          color: meta?.color ?? null,
          headsign: cleanHeadsign(routeString(route, pattern.stopHeadsigns[i]) ?? routeString(route, pattern.headsign)),
          tripId,
          serviceDate,
          from: ref(line.stops[i]),
          to: ref(line.stops[j]),
          dep: line.start[t] + line.dep[t][i] + shift,
          arr: line.start[t] + line.arr[t][j] + shift,
          delayS: 0,
          arrDelayS: 0,
          live: false,
          cancelled: false,
          stopsBetween: j - i - 1,
          via: Array.from(line.stops.subarray(i + 1, j), ref),
        },
        baseMs,
        rt,
      )
      const leaves = baseMs + r.dep * 1000
      if (!r.cancelled && leaves >= from && leaves <= until) out.set(`${tripId}|${serviceDate}`, r)
    }
  }
  return [...out.values()].sort((x, y) => x.dep - y.dep || (x.tripId < y.tripId ? -1 : 1))
}

/** How long after the planned vehicle others are still worth naming, and how many of them */
const AFTER_MS = 25 * 60_000, EARLIER = 3, LATER = 2

/**
 * For each ride still ahead (by its place in the legs): what else you could take there, sooner or later than planned.
 * `stops`: every stop whose real times matter to this answer.
 */
export function journeyOptions(net: Network, book: RouteBook, j: Journey, baseMs: number, now: number, rt: Realtime): { found: Map<number, RideLeg[]>; stops: string[] } {
  const found = new Map<number, RideLeg[]>(), stops = new Set<string>()
  let previous: RideLeg | null = null
  j.legs.forEach((r, i) => {
    if (r.kind !== 'ride') return
    const before: RideLeg | null = previous
    previous = r
    stops.add(r.from.stopId).add(r.to.stopId)
    const leaves = baseMs + r.dep * 1000
    if (leaves <= now) return
    // At the stop as soon as the vehicle before gets there; at the first one, now
    const all = otherRides(net, book, r, baseMs, Math.max(now, before ? baseMs + before.arr * 1000 : now), leaves + AFTER_MS, rt)
    for (const o of all) stops.add(o.from.stopId)
    // Not the ones a later vehicle overtakes by more than two minutes
    const others = r.cancelled ? all : [...all, r]
    const useful = all.filter((o) => !others.some((x) => x.dep >= o.dep && x.arr + 120 < o.arr))
    const list = [...useful.filter((o) => o.dep < r.dep).slice(-EARLIER), ...useful.filter((o) => o.dep >= r.dep).slice(0, LATER)]
    if (list.length) found.set(i, list)
  })
  return { found, stops: [...stops].sort() }
}

/** A change you won't make: less time than the walk takes at a fast pace */
export const missesChange = (l: { durationS: number; connection: { availableS: number } | null }) => !!l.connection && l.connection.availableS < l.durationS / DEFAULT_SETTINGS.hurryFactor
