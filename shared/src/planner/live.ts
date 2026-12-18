import { routeString, routeTripIds } from '../schedule/decode'
import { cleanHeadsign, localDate, serviceBase, type Realtime, type RouteBook, type RtUpdate } from '../schedule/engine'
import { callAt, dateOfDay, reportedDelay, timetableFor, type Network } from './network'
import { DEFAULT_SETTINGS, leastS, type Journey, type Leg, type RideLeg, type StopRef } from './plan'
import { earliestTrip } from './raptor'

/**
 * A journey being looked at, kept true: its rides' real times, what that does to the walks and changes between them, and the
 * other vehicles that go the same way. Mirrored by iOS (Models/Planner/JourneyLive.swift).
 */

const compact = (date: string) => date.replace(/-/g, '')
const forTrip = (u: RtUpdate, date: string) => !u.skipped && (u.trip.startDate == null || compact(u.trip.startDate) === date)
// `seq`: which call, when the trip calls at the stop twice (the update's stop sequence says which it is for, as in the departures engine)
const look = (rt: Realtime, tripId: string, date: string, stopId: string, seq: number) =>
  rt.byTripStop.get(`${tripId}|${stopId}`)?.find((u) => forTrip(u, date) && (!seq || u.seq == null || u.seq === seq))
const isCancelled = (rt: Realtime, tripId: string, date: string) => !!rt.cancelled.get(tripId)?.some((d) => d == null || compact(d) === date)

const delay = (u: RtUpdate | undefined, scheduledS: number, departing: boolean) => (u ? reportedDelay(u, scheduledS, departing) : null)

/** The ride with the feed's times. Where it says nothing any more (the vehicle has passed the stop), the last known ones stay. */
export function updatedRide(ride: RideLeg, baseMs: number, rt: Realtime): RideLeg {
  const date = compact(ride.serviceDate), base = baseMs / 1000
  const cancelled = isCancelled(rt, ride.tripId, date)
  const schedDep = ride.dep - ride.delayS, schedArr = ride.arr - ride.arrDelayS
  const dep = delay(look(rt, ride.tripId, date, ride.from.stopId, ride.fromSeq), base + schedDep, true)
  const arr = delay(look(rt, ride.tripId, date, ride.to.stopId, ride.toSeq), base + schedArr, false)
  if (dep == null && arr == null) return cancelled === ride.cancelled ? ride : { ...ride, cancelled }
  const delayS = dep ?? ride.delayS
  const newDep = schedDep + delayS
  const newArr = Math.max(newDep, schedArr + (arr ?? dep ?? ride.arrDelayS))
  return { ...ride, cancelled, live: true, delayS, dep: newDep, arr: newArr, arrDelayS: newArr - schedArr }
}

/**
 * The whole journey around its rides' new times: when to leave, what each change leaves, when you arrive. `world`: with the
 * network at hand, a change you won't make whose next way on the plan didn't work out (`ifMissedArrival` unknown) moves the
 * arrival to that of the next vehicle between the same two stops, carried on as `arriveWith` does. Only the arrival: the
 * connection keeps what the plan knew, so a journey passed in again is worked out afresh.
 */
export function updatedJourney(j: Journey, baseMs: number, walkKmh: number, rt: Realtime, nowMs = Date.now(), world?: { net: Network; book: RouteBook }): Journey {
  const S = DEFAULT_SETTINGS
  const rides = j.legs.map((l) => (l.kind === 'ride' ? updatedRide(l, baseMs, rt) : null))
  // (a missed change stays worth another look while the feed is silent about the journey's own rides: the next vehicle moves)
  const open = !!world && j.legs.some((l) => l.kind === 'walk' && l.role !== 'access' && !!l.connection?.missed && l.connection.ifMissedArrival == null)
  if (!open && rides.every((r, i) => !r || r === j.legs[i])) return j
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
    const needS = previous && leg.distanceM === 0 && !leg.stationS && !leg.minS ? 0 : Math.max(0, leg.durationS + S.slackS - availableS)
    // (the seconds inside a station are not walked any faster)
    const pace = needS && availableS - leg.stationS > S.hurrySlackS ? Math.max(walkKmh, (leg.distanceM * 3.6) / (availableS - leg.stationS - S.hurrySlackS)) : walkKmh
    // Not even hurrying: the first vehicle as well as one after a change
    const missed = availableS < leastS(leg, S.hurryFactor)
    if (missed) {
      const known = c.ifMissedArrival ?? (previous && world ? onwardFrom(world.net, world.book, j.legs.map((l, k) => rides[k] ?? l), baseMs, i, [previous.arr], rt, i + 1)[0] : null)
      ifMissed = Math.max(ifMissed ?? 0, known ?? 0) || null
    }
    return {
      ...leg,
      start,
      connection: {
        availableS,
        marginS,
        hurry: needS ? { needS, kmh: Math.round(pace * 10) / 10 } : null,
        fragile: !!previous && !needS && marginS < S.fragileMarginS,
        missed,
        ifMissedArrival: c.ifMissedArrival,
      },
    }
  })
  // A vehicle you won't catch: you arrive with what comes after it, where that is known
  return { ...j, departure, arrival: Math.max(arrival, ifMissed ?? arrival), legs }
}

/**
 * The other vehicles from a ride's stop group to the one it ends at, leaving in this time (ms): soonest first. Times count
 * from `baseMs`. `same`: only those between the ride's own two stops (the same platforms), so the walks around it stay true.
 */
export function otherRides(net: Network, book: RouteBook, ride: RideLeg, baseMs: number, from: number, until: number, rt: Realtime, same = false): RideLeg[] {
  const a = net.data.stopNumber.get(ride.from.stopId), b = net.data.stopNumber.get(ride.to.stopId)
  if (a === undefined || b === undefined || net.station[a] === net.station[b] || until <= from) return []
  const at = (s: number, end: number) => (same ? s === end : net.station[s] === net.station[end])
  const date = localDate(from), dayMs = serviceBase(date)
  const tt = timetableFor(net, date)
  const lo = (from - dayMs) / 1000, hi = (until - dayMs) / 1000, shift = (dayMs - baseMs) / 1000
  const ref = (s: number): StopRef => ({ stopId: net.data.stops[s], name: net.name[s], lat: net.lat[s], lon: net.lon[s] })
  const lastAt = (stops: Int32Array, end: number, before: number) => {
    for (let i = before - 1; i >= 0; i--) if (at(stops[i], end)) return i
    return -1
  }
  const out = new Map<string, RideLeg>()
  // Only lines through this stop group can do
  const seen = new Set<number>()
  for (let s = 0; s < net.n; s++) if (at(s, a)) for (let k = tt.slOff[s]; k < tt.slOff[s + 1]; k++) seen.add(tt.slLine[k])
  for (const l of seen) {
    const line = tt.lines[l]
    const j = lastAt(line.stops, b, line.stops.length)
    if (j < 1 || (line.flags[j] & 3) === 1) continue
    const i = lastAt(line.stops, a, j)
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
          fromSeq: callAt(line.stops, i),
          toSeq: callAt(line.stops, j),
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
const AFTER_MS = 25 * 60_000, EARLIER = 1, LATER = 1
/** No further back than this before a ride (iOS: `JourneyLive.back`): a plan for another day is not looked up from now. */
const BACK_MS = 4 * 3600_000
/** How long after you could be at a later ride's stop its vehicles are looked for, to say when another choice gets you there */
const ONWARD_MS = 30 * 60_000

/**
 * For each ride still ahead (by its place in the legs): what else you could take there, sooner or later than planned, each
 * with when it gets you to the destination (`destinationArrival`). `stops`: every stop whose real times matter to this answer.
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
    const all = otherRides(net, book, r, baseMs, Math.max(now, before ? baseMs + before.arr * 1000 : now, leaves - BACK_MS), leaves + AFTER_MS, rt)
    for (const o of all) stops.add(o.from.stopId)
    // Not the ones a later vehicle overtakes by more than two minutes
    const others = r.cancelled ? all : [...all, r]
    const useful = all.filter((o) => !others.some((x) => x.dep >= o.dep && x.arr + 120 < o.arr))
    const list = [...useful.filter((o) => o.dep < r.dep).slice(-EARLIER), ...useful.filter((o) => o.dep >= r.dep).slice(0, LATER)]
    if (list.length) found.set(i, list)
  })
  for (const [i, list] of found) arriveWith(net, book, j, baseMs, i, list, rt)
  return { found, stops: [...stops].sort() }
}

/**
 * When each of a ride's other vehicles gets you to the destination: no new plan, the journey's walks as they are, and at every
 * later ride the vehicle that gets you on soonest between that ride's own two stops (on any line; the planned one counts),
 * caught as a change is in a plan: the walk and the slack after you arrive. Later rides are looked up from when the first of
 * these vehicles could have you there until ONWARD_MS after the last; with nothing to catch in that time it stays unknown.
 */
function arriveWith(net: Network, book: RouteBook, j: Journey, baseMs: number, i: number, options: RideLeg[], rt: Realtime) {
  const at = onwardFrom(net, book, j.legs, baseMs, i + 1, options.map((o) => o.arr), rt)
  options.forEach((o, x) => (o.destinationArrival = at[x]))
}

/**
 * Where being at the start of leg `k0` at each of these times gets you to the destination, as `arriveWith` tells it (null:
 * unknown). `skip`: a ride that can't be taken itself (the vehicle of a change you won't make).
 */
function onwardFrom(net: Network, book: RouteBook, legs: Leg[], baseMs: number, k0: number, start: (number | null)[], rt: Realtime, skip = -1): (number | null)[] {
  const S = DEFAULT_SETTINGS
  const at = [...start]
  let walkS = 0
  for (let k = k0; k < legs.length; k++) {
    const leg = legs[k]
    if (leg.kind === 'walk') {
      walkS = leg.durationS
      continue
    }
    const ready = at.map((t) => (t == null ? null : t + walkS + S.slackS))
    const known = ready.filter((t): t is number => t != null)
    if (!known.length) break
    const onward = otherRides(net, book, leg, baseMs, baseMs + Math.min(...known) * 1000, baseMs + Math.max(...known) * 1000 + ONWARD_MS, rt, true)
    if (!leg.cancelled && k !== skip) onward.push(leg)
    for (let x = 0; x < at.length; x++) {
      const t = ready[x]
      let best: number | null = null
      if (t != null) for (const r of onward) if (r.dep >= t && (best == null || r.arr < best)) best = r.arr
      at[x] = best
    }
    walkS = 0
  }
  // (after the last ride `walkS` is the walk to the destination)
  return at.map((t) => (t == null ? null : t + walkS))
}

/** The first vehicle has left, or leaves before you can be at its stop even hurrying */
export const missesFirst = (j: Journey) => j.legs.some((l) => l.kind === 'walk' && l.role === 'access' && !!l.connection?.missed)
const hurriesFirst = (j: Journey) => j.legs.some((l) => l.kind === 'walk' && l.role === 'access' && !!l.connection?.hurry)

/**
 * A list's journeys with the feed's times (`rt`; null: as they are), without those not worth offering any more: the first
 * vehicle can't be caught (it left early), or it now takes hurrying while another one listed gets there as soon without.
 * `atMs`: the earliest you leave (now, or the "leave at" time).
 */
export function listed<T extends { baseMs: number; journey: Journey }>(list: T[], walkKmh: number, rt: Realtime | null, atMs: number): T[] {
  const now = rt ? list.map((p) => ({ ...p, journey: updatedJourney(p.journey, p.baseMs, walkKmh, rt, atMs) })) : list
  const open = now.filter((p) => !missesFirst(p.journey))
  const arrives = (p: T) => p.baseMs + p.journey.arrival * 1000
  const calm = open.filter((p) => !hurriesFirst(p.journey))
  return open.filter((p) => !hurriesFirst(p.journey) || !calm.some((o) => arrives(o) <= arrives(p)))
}

/** A change you won't make: less time than the walk takes at a fast pace */
export const missesChange = (l: { durationS: number; stationS: number; minS: number; connection: { availableS: number } | null }) => !!l.connection && l.connection.availableS < leastS(l)
