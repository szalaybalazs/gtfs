import { finish as runAll, type Steps } from '../slices'
import { routeString, routeTripIds, routeTrips } from '../schedule/decode'
import { cleanHeadsign, localDate, serviceBase, type RouteBook } from '../schedule/engine'
import { exactBounds, minGraphSteps, hubBounds, INF, type HubTable } from './bounds'
import type { ExitRef } from './exits'
import { callAt, dateOfDay, DETOUR, fpIndex, fpMetres, fpSeconds, metres, stopsNear, timetableForSteps, type Network, type PlanDelays, type Timetable, type TripReport } from './network'
import { latestTrip, raptor, workspace, type RawJourney, type RawRide, type RunInput } from './raptor'

/**
 * Offline journey planner (experimental; design and measurements: shared/docs/planner.md).
 *
 * `planJourneys` answers "leave at T from A to B" with a few genuinely different options:
 * - safe ones: every connection holds at your own walking pace with `slackS` to spare;
 * - "hurry" ones: journeys that only work if you walk faster on some leg, with how much sooner you must be at the stop,
 *   at what pace, and how much earlier you arrive than with the best safe option;
 * - fragile transfers are flagged with the arrival you fall back to when the connection is missed.
 * All times are seconds from `baseMs` (GTFS midnight of the query's service day; can pass 86 400).
 */

export type PlannerSettings = {
  /** your own walking speed */
  walkKmh: number
  /** hurrying = walking this many times faster (1.3: 5 km/h -> 6.5 km/h) */
  hurryFactor: number
  /** a walk with no known distance (OpenStreetMap's between stops, `PlanQuery.walks` at the ends) = straight line x this */
  detour: number
  /** spare seconds wanted before every boarding */
  slackS: number
  /** spare seconds a hurried walk still keeps */
  hurrySlackS: number
  /** furthest stop to start from / finish at, straight-line metres */
  maxAccessM: number
  /** longest walk between two stops when changing, straight-line metres (at most FOOTPATH_MAX_M) */
  maxTransferM: number
  maxRides: number
  /** a transfer with less spare time than this (after the walk) is flagged fragile */
  fragileMarginS: number
  /** the "robust" search wants this much spare time at every transfer */
  robustMarginS: number
  /** a hurry option is offered only if it arrives at least this much earlier than the best safe one… */
  hurryMinGainS: number
  /** …and gains at least this many times the seconds you have to make up… */
  hurryGainRatio: number
  /** …and no single leg asks for more than this many seconds made up */
  hurryMaxNeedS: number
  maxOptions: number
  /** the "less walking" search: transfers no longer than this, and only the stops closest to both ends */
  lessWalkTransferM: number
  /** walking all the way is offered up to this long */
  maxDirectWalkS: number
  /** an alternative may arrive this much later than the fastest: max(altLaterS, altLaterShare x its duration) */
  altLaterS: number
  altLaterShare: number
  /** lower bounds used for pruning: one Dijkstra per query, the hub table (net.hubs must be set), or none */
  bounds: 'exact' | 'hubs' | 'none'
  /** extra searches: off = only the plain earliest-arrival search (for measurements) */
  alternatives: boolean
}

export const DEFAULT_SETTINGS: PlannerSettings = {
  walkKmh: 5,
  hurryFactor: 1.3,
  detour: DETOUR,
  slackS: 60,
  hurrySlackS: 15,
  maxAccessM: 1500,
  maxTransferM: 400,
  maxRides: 5,
  fragileMarginS: 180,
  robustMarginS: 300,
  hurryMinGainS: 300,
  hurryGainRatio: 3,
  hurryMaxNeedS: 300,
  maxOptions: 6,
  lessWalkTransferM: 150,
  maxDirectWalkS: 2700,
  altLaterS: 900,
  altLaterShare: 0.5,
  bounds: 'exact',
  alternatives: true,
}

export type Place = { lat: number; lon: number; name?: string }
/**
 * A vehicle you are on: its route (any id of the line), trip and service date. Where it is comes from its times at `departAt`, so `departAt`
 * is now and `delays` should hold the feed's times of the stops it still has ahead.
 */
export type Aboard = { routeId: string; tripId: string; serviceDate: string }
export type PlanQuery = {
  from: Place
  /**
   * on this vehicle already (T-81): every journey begins with it, boarded at the last stop it left, and `from`, `fromStops` and
   * `walks.access` / `walks.direct` are not used. No journeys when it isn't under way then, is cancelled, or isn't in the timetable
   */
  aboard?: Aboard | null
  to: Place
  /** leave at or after this instant (ms) */
  departAt: number
  settings?: Partial<PlannerSettings>
  /** realtime: the feed's times and cancellations (`liveDelays`); pass the same object to every plan of one refresh, they share its timetable */
  delays?: PlanDelays | null
  /** real walking metres at the ends, where a router gave them (./walks.ts); the others are estimated */
  walks?: KnownWalks | null
  /** the platforms of a stop picked as an end: being at one is being there, with no walk to the middle of the stop */
  fromStops?: ReadonlySet<string>
  toStops?: ReadonlySet<string>
}

/**
 * Walking metres known for this query's ends: by stop id, from `from` to the stop and from the stop to `to`; to and from a
 * metro platform's exits by the exit's key (exits.ts `exitKey`)
 */
export type KnownWalks = {
  access?: { get(stopId: string): number | null | undefined }
  egress?: { get(stopId: string): number | null | undefined }
  direct?: number | null
}

export type StopRef = { stopId: string; name: string; lat: number; lon: number }

/** How a boarding is reached: the time you have against the time your walk takes */
export type Connection = {
  /** seconds from being free to go (leaving the origin, or the previous vehicle's arrival) to the departure */
  availableS: number
  /** availableS minus the walk at your pace */
  marginS: number
  /**
   * set when the connection fails at your pace with slackS to spare: be at the stop `needS` sooner, by walking at `kmh`
   * (which still keeps hurrySlackS; equal to your own pace when giving up part of the slack is enough)
   */
  hurry: { needS: number; kmh: number } | null
  /** a transfer with marginS under fragileMarginS */
  fragile: boolean
  /**
   * the vehicle leaves before you can be at its stop even hurrying, or has left: availableS is under the walk at the hurried
   * pace. Never so in a fresh plan: the feed's newer times make it so (./live.ts), and such a journey isn't offered (`listed`)
   */
  missed: boolean
  /** for hurry and fragile connections: when you arrive if you miss it (null: not computed, or no way found) */
  ifMissedArrival: number | null
}

export type WalkLeg = {
  kind: 'walk'
  role: 'access' | 'transfer' | 'egress' | 'direct'
  from: StopRef | Place
  to: StopRef | Place
  /** walking metres: OpenStreetMap's or a router's when known, else straight line x detour */
  distanceM: number
  /** at your pace, the seconds inside stations included */
  durationS: number
  /** of those, the seconds between a metro platform and its exit, at each end that has one: hurrying doesn't shorten them */
  stationS: number
  /** a change inside a station: its published seconds, the least it takes at any pace (0: none) */
  minS: number
  /** the exit a metro platform is left by (`from` is the platform) and the one the next is entered by (`to` is); null: none */
  fromExit: ExitRef | null
  toExit: ExitRef | null
  start: number
  /** the boarding this walk leads to (null for egress and direct walks) */
  connection: Connection | null
}
export type RideLeg = {
  kind: 'ride'
  /** the raw route id (packs, realtime) and the public line id */
  routeId: string
  lineId: string
  line: string
  type: string | null
  color: string | null
  headsign: string | null
  tripId: string
  serviceDate: string
  from: StopRef
  to: StopRef
  /** which call of the trip (1-based: the feed's stop sequence) when it calls at that stop twice, else 0 */
  fromSeq: number
  toSeq: number
  dep: number
  arr: number
  /** seconds the vehicle is late at `from` in this plan (0: as scheduled, or nothing live known); dep includes it */
  delayS: number
  /** the same at `to`; arr includes it */
  arrDelayS: number
  /** the feed says something about this trip */
  live: boolean
  cancelled: boolean
  /** in a started journey: you said you are on it although the times had it missed (journeyMode.ts `caughtRide`) */
  caught?: boolean
  /** stops passed between boarding and alighting */
  stopsBetween: number
  via: StopRef[]
  /**
   * only on the other vehicles of a ride (./live.ts `journeyOptions`): when you are at the destination taking this one, the
   * journey's walks as they are, then the first vehicle you can catch between each later ride's own two stops. null: not known
   */
  destinationArrival?: number | null
}
export type Leg = WalkLeg | RideLeg
export type Label = 'fastest' | 'hurry' | 'fewest-transfers' | 'least-walking' | 'robust' | 'walk'

export type Journey = {
  kind: 'safe' | 'hurry'
  labels: Label[]
  /** when to leave the origin (as late as the first vehicle allows) and when you are at the destination */
  departure: number
  arrival: number
  rides: number
  walkM: number
  walkS: number
  /** total seconds to make up by hurrying (0 for safe journeys) */
  effortS: number
  /** fragile transfers */
  fragile: number
  /** hurry journeys: seconds gained on the best safe journey (null when there is no safe one) and that journey's arrival */
  hurry: { gainS: number | null; safeArrival: number | null; needS: number } | null
  legs: Leg[]
}

export type PlanResult = {
  /** ms of time 0 (seconds in the journeys count from here) */
  baseMs: number
  date: string
  journeys: Journey[]
  /** searches run (RAPTOR runs), for measurements */
  runs: number
}

/** Searches spent per query on "what if this connection is missed" (options are served in order of arrival) */
const MAX_MISS_RUNS = 8

type Tier = { spm: number; walk: number; same: number }
/** `fixS`, `minS`: the walk's seconds that no pace shortens (a metro exit's), and the least it takes (a change inside a station) */
type Conn = { distM: number; walkS: number; fixS: number; minS: number; fromExit: ExitRef | null; toExit: ExitRef | null; availableS: number; marginS: number; needS: number; ifMissed: number | null }
/** The least a walk takes, hurrying */
const hurriedS = (walkS: number, fixS: number, minS: number, factor: number) => Math.max(minS, fixS + (walkS - fixS) / factor)
type J = {
  rides: RawRide[]
  accDist: number
  accStop: number
  egrDist: number
  egrStop: number
  egrAdd: number
  egrExit: ExitRef | null
  leave: number
  arr: number
  conns: Conn[]
  walkS: number
  walkM: number
  effort: number
  risk: number
  kind: 'safe' | 'hurry'
  sigLines: string
  sigStops: string
  labels: Label[]
}

/**
 * Stops to walk to or from, with the walks in estimate metres; for a metro platform with exits the walk is to its best exit,
 * `add` the seconds between that exit and the platform, `exit` the exit (0 and null for any other stop)
 */
type Near = { stops: number[]; dist: number[]; add: number[]; exit: (ExitRef | null)[] }
/** `idx`: a stop's place among them (-1: not one) */
type Ends = Near & { idx: Int32Array }

/**
 * The stops around a place. A metro platform with exits is as near as its nearest exit, and is walked to through the exit
 * where the walk (`w`: a router's metres where known, else the straight line) plus the exit's seconds (`in` when `boarding`,
 * else `out`) is least at the pace of `walk`.
 */
function around(net: Network, p: Place, radius: number, w: KnownWalks['access'], own: ReadonlySet<string> | undefined, boarding: boolean, detour: number, walk: (d: number) => number): Near {
  const x = net.exits
  const gather = (radius: number) => {
    const r = stopsNear(net, p.lat, p.lon, radius)
    if (!x) return r
    const stops: number[] = [], dist: number[] = []
    r.stops.forEach((s, i) => {
      if (x.platform[s] >= 0) return
      stops.push(s)
      dist.push(r.dist[i])
    })
    for (const pl of x.platforms) {
      let min = Infinity
      for (const l of pl.links) {
        const d = metres(p.lat, p.lon, x.refs[l.exit].lat, x.refs[l.exit].lon)
        if (d < min) min = d
      }
      if (min <= radius) {
        stops.push(pl.stop)
        dist.push(min)
      }
    }
    return { stops, dist }
  }
  let r = gather(radius)
  if (!r.stops.length) {
    // Nothing that close: the nearest stop within 6 km and those within 300 m more
    r = gather(6000)
    const min = Math.min(...r.dist)
    const keep = r.stops.map((_, i) => i).filter((i) => r.dist[i] <= min + 300)
    r = { stops: keep.map((i) => r.stops[i]), dist: keep.map((i) => r.dist[i]) }
  }
  // Distances are "estimate metres" (straight line, or a known walk / detour: network.ts fpMetres); x detour = the walk
  const out: Near = { stops: r.stops, dist: [], add: [], exit: [] }
  r.stops.forEach((s, i) => {
    if (own?.has(net.data.stops[s])) {
      out.dist.push(0)
      out.add.push(0)
      out.exit.push(null)
      return
    }
    const pl = x ? x.platform[s] : -1
    if (pl < 0) {
      const m = w ? w.get(net.data.stops[s]) : null
      out.dist.push(m != null && m > 0 ? m / detour : r.dist[i])
      out.add.push(0)
      out.exit.push(null)
      return
    }
    let best: ExitRef | null = null, bestS = Infinity, bestD = 0, bestAdd = 0
    for (const l of x!.platforms[pl].links) {
      const e = x!.refs[l.exit]
      const m = w ? w.get(e.key) : null
      const d = m != null && m > 0 ? m / detour : metres(p.lat, p.lon, e.lat, e.lon)
      const add = boarding ? l.in : l.out
      if (walk(d) + add < bestS) {
        best = e
        bestS = walk(d) + add
        bestD = d
        bestAdd = add
      }
    }
    out.dist.push(bestD)
    out.add.push(bestAdd)
    out.exit.push(best)
  })
  return out
}

const better = (a: J, b: J) => a.arr - b.arr || a.effort - b.effort || a.risk - b.risk || b.leave - a.leave || a.walkS - b.walkS
/** `a` is at least as good as `b` in arrival, rides, walking, hurry effort and fragile transfers, and better in one */
const dominates = (a: J, b: J) =>
  a.arr <= b.arr && a.rides.length <= b.rides.length && a.walkS <= b.walkS && a.effort <= b.effort && a.risk <= b.risk &&
  (a.arr < b.arr || a.rides.length < b.rides.length || a.walkS < b.walkS || a.effort < b.effort || a.risk < b.risk)

/** The trip on its lines, and the last stop it has left by `at` (seconds): null when it isn't under way, or not that day's */
function rideAboard(tt: Timetable, book: RouteBook | null, a: Aboard, at: number): RawRide | null {
  const variants = new Set([a.routeId, ...(book?.routeVariants(a.routeId) ?? [])])
  for (let l = 0; l < tt.lines.length; l++) {
    const line = tt.lines[l]
    if (!variants.has(line.route.routeId)) continue
    const ids = routeTripIds(line.route)
    for (let t = 0; t < line.n; t++) {
      if (ids[line.trip[t]] !== a.tripId || dateOfDay(tt.day + line.day[t]) !== a.serviceDate) continue
      const start = line.start[t], dep = line.dep[t], last = line.stops.length - 1
      if (start + line.arr[t][last] <= at) return null
      let board = -1
      while (board + 1 < last && start + dep[board + 1] <= at) board++
      return board < 0 ? null : { line: l, trip: t, board, alight: last }
    }
  }
  return null
}

export const planJourneys = (net: Network, book: RouteBook | null, q: PlanQuery): PlanResult => runAll(planSteps(net, book, q))
/** The same with pauses between its searches (`inSlices`): a weak phone needs seconds for a plan, and taps must get through meanwhile */
export function* planSteps(net: Network, book: RouteBook | null, q: PlanQuery): Steps<PlanResult> {
  const S: PlannerSettings = { ...DEFAULT_SETTINGS, ...q.settings }
  const date = localDate(q.departAt)
  const baseMs = serviceBase(date)
  const T = Math.ceil((q.departAt - baseMs) / 1000)
  const tt: Timetable = yield* timetableForSteps(net, date, q.delays)
  const ws = workspace(net, tt)
  const runs0 = ws.runs
  const { lines } = tt
  const spm = (S.detour * 3.6) / S.walkKmh
  const spmH = spm / S.hurryFactor
  const walk = (d: number, pace = spm) => Math.ceil(d * pace)

  const ends = (r: Near): Ends => {
    const idx = new Int32Array(net.n).fill(-1)
    r.stops.forEach((s, i) => (idx[s] = i))
    return { ...r, idx }
  }
  // On a vehicle: the one "stop near the start" is the one it left last, with no walk to it
  const aboard = q.aboard ? rideAboard(tt, book, q.aboard, T) : null
  const acc = ends(q.aboard ? { stops: aboard ? [lines[aboard.line].stops[aboard.board]] : [], dist: [0], add: [0], exit: [null] } : around(net, q.from, S.maxAccessM, q.walks?.access, q.fromStops, true, S.detour, walk)), egr = around(net, q.to, S.maxAccessM, q.walks?.egress, q.toStops, false, S.detour, walk)
  const result = (journeys: Journey[]): PlanResult => ({ baseMs, date, journeys, runs: ws.runs - runs0 })
  const direct = q.walks?.direct != null && q.walks.direct > 0 ? q.walks.direct / S.detour : metres(q.from.lat, q.from.lon, q.to.lat, q.to.lon)
  const pool: J[] = []
  if (!q.aboard && walk(direct) <= S.maxDirectWalkS)
    pool.push({ rides: [], accDist: direct, accStop: -1, egrDist: 0, egrStop: -1, egrAdd: 0, egrExit: null, leave: T, arr: T + walk(direct), conns: [], walkS: walk(direct), walkM: Math.round(direct * S.detour), effort: 0, risk: 0, kind: 'safe', sigLines: '', sigStops: '', labels: [] })

  const egress = new Int32Array(net.n).fill(INF)
  egr.stops.forEach((s, i) => (egress[s] = walk(egr.dist[i]) + egr.add[i]))
  const accSec = acc.dist.map((d, i) => walk(d) + acc.add[i])
  let lb: Int32Array | null = null
  yield* minGraphSteps(net)
  if (S.bounds === 'exact') lb = exactBounds(net, egr.stops, egr.dist.map((d) => d * spmH), spmH, S.detour, tt.quicker)
  else if (S.bounds === 'hubs' && net.hubs && !tt.quicker) {
    const table = net.hubs as HubTable
    // (the table's pace is per metre walked, spmH per estimate metre)
    if (table.secPerM <= spmH / S.detour) lb = hubBounds(net, table, egr.stops, egr.dist.map((d) => d * table.secPerM))
  }

  const base: RunInput = { tt, t0: T, accessStops: acc.stops, accessSec: accSec, egress, secPerM: spm, detour: S.detour, slackWalk: S.slackS, slackSame: S.slackS, maxTransferM: S.maxTransferM, maxRides: S.maxRides, lb, banned: null, aboard }
  const comfort: Tier = { spm, walk: Math.max(S.fragileMarginS, S.slackS), same: Math.max(S.fragileMarginS, S.slackS) }
  const plain: Tier = { spm, walk: S.slackS, same: S.slackS }
  const rush: Tier = { spm: spmH, walk: S.hurrySlackS, same: S.slackS }
  const canonical = (id: string) => book?.canonical(id) ?? id
  const depOf = (r: RawRide) => lines[r.line].start[r.trip] + lines[r.line].dep[r.trip][r.board]
  const arrivesOf = (r: RawRide) => lines[r.line].start[r.trip] + lines[r.line].arr[r.trip][r.alight]
  /** When you can be off it: standing at the stop already, that is now */
  const arrOf = (r: RawRide) => (aboard ? Math.max(T, arrivesOf(r)) : arrivesOf(r))
  const boardStop = (r: RawRide) => lines[r.line].stops[r.board]
  const alightStop = (r: RawRide) => lines[r.line].stops[r.alight]

  /**
   * A found journey, made presentable: earlier rides are moved to the latest trip that still connects (with comfortable spare
   * time if possible, else with the slack, else, for hurry searches, at the hurried pace), so the waiting happens at the
   * origin; then every connection is measured at the personal pace.
   * The search keeps only how soon you can board at a stop, so it leaves a vehicle wherever that is a few seconds sooner, even
   * if it goes on to the next vehicle's own stop, and boards the next where it can first be caught. Where you change is chosen
   * here (`change`), among all the stops the same two vehicles call at: they stay, so the arrival does too. The last ride is
   * left where the walk is shortest for the same arrival, the first boarded where you leave last (then: the shortest walk).
   */
  const finish = (raw: RawJourney, from: Ends, tiers: Tier[], egressOf: Int32Array): J => {
    const rides = raw.rides.map((r) => ({ ...r }))
    /** The change after ride i: its footpath (-1: on the spot), its estimate metres and its seconds at a pace */
    const gapAt = (i: number) => {
      const a = alightStop(rides[i]), b = boardStop(rides[i + 1])
      const j = a === b ? -1 : fpIndex(net, a, b)
      return j >= 0 && net.fpWalk[j] < 0 ? -1 : j
    }
    const gapM = (j: number) => (j < 0 ? 0 : fpMetres(net, j, S.detour))
    const gapS = (j: number, pace = spm) => (j < 0 ? 0 : fpSeconds(net, j, S.detour, pace))
    /** Nothing to walk and nothing inside a station: slack as at the same stop, and nothing to hurry */
    const onSpot = (j: number) => gapM(j) === 0 && (j < 0 || (net.fpAdd[j] === 0 && net.fpMin[j] === 0))
    /** What a change must keep to spare (or what it has, if that is less) */
    const enough = Math.max(S.slackS, tiers[tiers.length - 1].walk)
    /** Moves ride i to the latest trip that still connects */
    const later = (i: number) => {
      // (the vehicle you are on is that one)
      if (aboard && i === 0) return
      const g = gapAt(i), nextDep = depOf(rides[i + 1])
      for (const tier of tiers) {
        const t = latestTrip(lines[rides[i].line], rides[i].alight, nextDep - (onSpot(g) ? tier.same : gapS(g, tier.spm) + tier.walk))
        if (t >= rides[i].trip) {
          rides[i].trip = t
          break
        }
      }
    }
    /**
     * Where to change between rides i and i + 1, the two vehicles being what they are: a second less to walk is worth a second
     * to spare, and more than `robustMarginS` to spare is worth nothing
     */
    const change = (i: number) => {
      const r = rides[i], next = rides[i + 1], line = lines[r.line], to = lines[next.line]
      const arr = line.arr[r.trip], dep = to.dep[next.trip], ahead = to.start[next.trip] - line.start[r.trip]
      const worth = (spare: number) => Math.min(spare, S.robustMarginS)
      let walk = gapS(gapAt(i)), spare = depOf(next) - arrOf(r) - walk
      const least = Math.min(spare, enough)
      /** Per stop: where the next vehicle can be boarded there */
      const call = new Int32Array(net.n).fill(-1)
      for (let q = next.board; q < next.alight; q++) if (to.flags[q] >> 2 !== 1 && to.stops[q] !== to.stops[next.alight]) call[to.stops[q]] = q
      for (let p = r.board + 1; p < line.stops.length; p++) {
        const a = line.stops[p], j0 = net.fpOff[a]
        if ((line.flags[p] & 3) === 1 || a === line.stops[r.board]) continue
        // (the stop itself, then its footpaths)
        for (let k = j0 - 1; k < net.fpOff[a + 1]; k++) {
          const j = k < j0 ? -1 : k, q = call[j < 0 ? a : net.fpTo[j]]
          if (q < 0 || (j >= 0 && net.fpWalk[j] < 0)) continue
          const w = gapS(j), m = ahead + dep[q] - (aboard && i === 0 ? Math.max(T - line.start[r.trip], arr[p]) : arr[p]) - w, gain = worth(m) - w - (worth(spare) - walk)
          // (A longer walk is allowed: `gain` already charges for it. Refusing it kept a 0-minute change at Déli pályaudvar
          // when the same tram and metro also meet at Széll Kálmán tér with minutes to spare; owner, 2026-12-18)
          if (m < (onSpot(j) ? enough : least)) continue
          if (gain < 0 || (gain === 0 && (w > walk || (w === walk && m <= spare)))) continue
          r.alight = p
          next.board = q
          walk = w
          spare = m
        }
      }
    }
    for (let i = rides.length - 2; i >= 0; i--) {
      later(i)
      change(i)
      later(i)
    }
    // The last ride: as early at the destination with less to walk
    const last = rides[rides.length - 1], end = lines[last.line]
    for (let p = last.board + 1; p < end.stops.length; p++) {
      const s = end.stops[p], more = end.arr[last.trip][p] - end.arr[last.trip][last.alight]
      if ((end.flags[p] & 3) === 1 || s === end.stops[last.board] || egressOf[s] >= egressOf[alightStop(last)]) continue
      if (more + egressOf[s] <= egressOf[alightStop(last)]) last.alight = p
    }
    // The first: boarded where you leave last, then where the walk is shortest
    const ride0 = rides[0], { stops, flags } = lines[ride0.line], dep = lines[ride0.line].dep[ride0.trip]
    const accessS = (s: number) => (from.idx[s] < 0 ? -1 : walk(from.dist[from.idx[s]]) + from.add[from.idx[s]])
    for (let p = ride0.board + 1, w0 = accessS(stops[ride0.board]); !aboard && p < ride0.alight; p++) {
      const w = accessS(stops[p])
      if (w < 0 || flags[p] >> 2 === 1 || stops[p] === stops[ride0.alight]) continue
      const more = dep[p] - w - (dep[ride0.board] - w0)
      if (more > 0 || (more === 0 && w < w0)) {
        ride0.board = p
        w0 = w
      }
    }
    const accStop = boardStop(rides[0]), accAt = from.idx[accStop], accDist = from.dist[accAt]
    const conns: Conn[] = []
    const dep0 = depOf(rides[0])
    const accS = walk(accDist) + from.add[accAt]
    // (aboard: it was caught in time)
    const leave = aboard ? dep0 - S.slackS : Math.max(T, dep0 - accS - S.slackS)
    conns.push({ distM: accDist, walkS: accS, fixS: from.add[accAt], minS: 0, fromExit: null, toExit: from.exit[accAt], availableS: dep0 - leave, marginS: dep0 - leave - accS, needS: Math.max(0, accS + S.slackS - (dep0 - leave)), ifMissed: null })
    let walkDist = accDist, risk = 0
    for (let i = 1; i < rides.length; i++) {
      const g = gapAt(i - 1), d = gapM(g)
      const w = gapS(g), available = depOf(rides[i]) - arrOf(rides[i - 1])
      const needS = onSpot(g) ? 0 : Math.max(0, w + S.slackS - available)
      const x = net.exits
      conns.push({
        distM: d, walkS: w, fixS: g < 0 ? 0 : net.fpAdd[g], minS: g < 0 ? 0 : net.fpMin[g],
        fromExit: x && g >= 0 && net.fpFromExit[g] >= 0 ? x.refs[net.fpFromExit[g]] : null, toExit: x && g >= 0 && net.fpToExit[g] >= 0 ? x.refs[net.fpToExit[g]] : null,
        availableS: available, marginS: available - w, needS, ifMissed: null,
      })
      if (!needS && available - w < S.fragileMarginS) risk++
      walkDist += d
    }
    const egrStop = alightStop(last)
    const egrS = egressOf[egrStop]
    const egrAt = egr.stops.indexOf(egrStop)
    const egrDist = egr.dist[egrAt]
    walkDist += egrDist
    const effort = conns.reduce((n, c) => n + c.needS, 0)
    return {
      rides, accDist, accStop, egrDist, egrStop, egrAdd: egr.add[egrAt], egrExit: egr.exit[egrAt], leave, arr: arrOf(last) + egrS, conns,
      walkS: conns.reduce((n, c) => n + c.walkS, 0) + egrS, walkM: Math.round(walkDist * S.detour), effort, risk,
      kind: effort > 0 ? 'hurry' : 'safe',
      sigLines: rides.map((r) => canonical(lines[r.line].route.routeId)).join('>'),
      sigStops: rides.map((r) => `${net.station[boardStop(r)]}-${net.station[alightStop(r)]}`).join('>'),
      labels: [],
    }
  }
  /** Keeps one journey per route: the same lines in the same order, or the same boarding and alighting stations */
  const add = (j: J) => {
    for (let i = 0; i < pool.length; i++) {
      const o = pool[i]
      if (o.kind !== j.kind || !o.rides.length || (o.sigLines !== j.sigLines && o.sigStops !== j.sigStops)) continue
      if (better(j, o) < 0) pool[i] = j
      return
    }
    pool.push(j)
  }
  const bestSafe = () => pool.reduce<J | null>((b, j) => (j.kind === 'safe' && (!b || better(j, b) < 0) ? j : b), null)

  if (!acc.stops.length || !egr.stops.length) return result(pool.map((j) => publish(j, null)))

  // 1. The plain search at the personal pace
  yield
  for (const raw of raptor(net, ws, base)) add(finish(raw, acc, [comfort, plain], egress))
  const first = bestSafe()
  const window = first ? first.arr + Math.max(S.altLaterS, S.altLaterShare * (first.arr - T)) : INF

  if (S.alternatives) {
    // 2. Hurrying: walks at the faster pace with less to spare. Only journeys gaining enough are wanted, which bounds the search
    yield
    const hurried = raptor(net, ws, { ...base, accessSec: acc.dist.map((d, i) => walk(d, spmH) + acc.add[i]), secPerM: spmH, slackWalk: S.hurrySlackS, bound: first ? first.arr - S.hurryMinGainS + 1 : undefined })
    for (const raw of hurried) add(finish(raw, acc, [comfort, plain, rush], egress))
    if (first && first.rides.length) {
      const bound = window + 1
      // 3. Robust: plenty of spare time at every change
      const robust: Tier = { spm, walk: S.robustMarginS, same: S.robustMarginS }
      yield
      if (first.risk) for (const raw of raptor(net, ws, { ...base, slackWalk: S.robustMarginS, slackSame: S.robustMarginS, bound })) add(finish(raw, acc, [robust], egress))
      // 4. Less walking: the closest stops at both ends, short changes
      const near = (r: Near): Near => {
        const limit = Math.max(300, Math.min(...r.dist) + 150)
        const keep = r.stops.map((_, i) => i).filter((i) => r.dist[i] <= limit)
        return { stops: keep.map((i) => r.stops[i]), dist: keep.map((i) => r.dist[i]), add: keep.map((i) => r.add[i]), exit: keep.map((i) => r.exit[i]) }
      }
      const accNear = ends(near(acc)), egrNear = near(egr)
      const egressNear = new Int32Array(net.n).fill(INF)
      egrNear.stops.forEach((s, i) => (egressNear[s] = walk(egrNear.dist[i]) + egrNear.add[i]))
      yield
      for (const raw of raptor(net, ws, { ...base, accessStops: accNear.stops, accessSec: accNear.dist.map((d, i) => walk(d) + accNear.add[i]), egress: egressNear, maxTransferM: Math.min(S.maxTransferM, S.lessWalkTransferM), bound }))
        add(finish(raw, accNear, [comfort, plain], egressNear))
      // 5. Different routes: the fastest journey again, each time without every line that runs one of its rides' corridor
      for (const ride of first.rides.slice(aboard ? 1 : 0, 3)) {
        const a = net.station[boardStop(ride)], b = net.station[alightStop(ride)]
        const banned = new Uint8Array(lines.length)
        for (let l = 0; l < lines.length; l++) {
          const st = lines[l].stops
          let seen = false
          for (let i = 0; i < st.length; i++) {
            const g = net.station[st[i]]
            if (g === a) seen = true
            else if (seen && g === b) {
              banned[l] = 1
              break
            }
          }
        }
        yield
        for (const raw of raptor(net, ws, { ...base, banned, bound })) add(finish(raw, acc, [comfort, plain], egress))
      }
    }
  }

  // Selection: relevant, worthwhile, not dominated (the top may have been replaced by an equally fast, calmer variant)
  const top = bestSafe()
  let list = pool.filter((j) => {
    if (j.kind === 'safe') return j === top || j.arr <= window
    if (!top) return true
    const gain = top.arr - j.arr
    return gain >= S.hurryMinGainS && gain >= S.hurryGainRatio * j.effort && j.conns.every((c) => c.needS <= S.hurryMaxNeedS)
  })
  list = list.filter((j) => !list.some((o) => o !== j && dominates(o, j)))
  list.sort(better)
  const safe = list.filter((j) => j.kind === 'safe')
  // (an equally early journey with less walking or fewer rides may have displaced `top`)
  const fastest = safe[0] ?? null
  if (fastest) fastest.labels.push('fastest')
  for (const j of list) {
    if (j.kind === 'hurry') j.labels.push('hurry')
    if (!j.rides.length) j.labels.push('walk')
  }
  const pick = (label: Label, score: (j: J) => number, enough: (best: number, quickest: number) => boolean) => {
    if (!fastest) return
    const best = safe.filter((j) => j.rides.length).reduce<J | null>((b, j) => (!b || score(j) < score(b) ? j : b), null)
    if (best && best !== fastest && enough(score(best), score(fastest))) best.labels.push(label)
  }
  pick('fewest-transfers', (j) => j.rides.length, (b, f) => b < f)
  pick('least-walking', (j) => j.walkS, (b, f) => b <= f - 120)
  if (fastest?.risk) {
    const calm = safe.find((j) => j.rides.length > 0 && j.risk === 0 && j.conns.slice(1).every((c) => c.marginS >= S.robustMarginS))
    if (calm) calm.labels.push('robust')
  }
  if (list.length > S.maxOptions) {
    const keep = list.filter((j) => j.labels.length)
    for (const j of list) if (keep.length < S.maxOptions && !keep.includes(j)) keep.push(j)
    list = keep.slice(0, Math.max(S.maxOptions, 1)).sort(better)
  }

  // What a missed connection costs: the best safe journey onward from where you would be standing, once it has left
  let missRuns = 0
  for (const j of list) {
    for (let i = 0; i < j.conns.length; i++) {
      const c = j.conns[i]
      if (!c.needS && (i === 0 || c.marginS >= S.fragileMarginS)) continue
      if (i === 0) {
        c.ifMissed = top ? top.arr : null
        continue
      }
      if (missRuns >= MAX_MISS_RUNS) continue
      missRuns++
      const prev = j.rides[i - 1], stop = alightStop(prev)
      const t0 = Math.max(arrOf(prev), depOf(j.rides[i]) + 1 - c.walkS - S.slackS)
      const stops = [stop], sec = [0]
      for (let k = net.fpOff[stop]; k < net.fpOff[stop + 1]; k++)
        if (net.fpDist[k] <= S.maxTransferM && fpMetres(net, k, S.detour) >= 0) {
          stops.push(net.fpTo[k])
          sec.push(fpSeconds(net, k, S.detour, spm))
        }
      let best = egress[stop] < INF ? t0 + egress[stop] : INF
      yield
      for (const raw of raptor(net, ws, { ...base, aboard: null, t0, accessStops: stops, accessSec: sec, bound: best })) best = Math.min(best, raw.arr)
      // (an alternative's own continuation may not be the best way on from there: then missing it costs nothing)
      c.ifMissed = best < INF ? Math.max(best, j.arr) : null
    }
  }
  return result(list.map((j) => publish(j, top)))

  function publish(j: J, safeBest: J | null): Journey {
    const stopRef = (s: number): StopRef => ({ stopId: net.data.stops[s], name: net.name[s], lat: net.lat[s], lon: net.lon[s] })
    const legs: Leg[] = []
    const connection = (i: number): Connection => {
      const c = j.conns[i]
      // (when giving up some of the slack is enough, the pace stays your own)
      // (the seconds inside a station are not walked any faster)
      const pace = c.needS && c.availableS - c.fixS > S.hurrySlackS ? Math.max(S.walkKmh, (c.distM * S.detour * 3.6) / (c.availableS - c.fixS - S.hurrySlackS)) : S.walkKmh
      return {
        availableS: c.availableS,
        marginS: c.marginS,
        hurry: c.needS ? { needS: c.needS, kmh: Math.round(pace * 10) / 10 } : null,
        fragile: i > 0 && !c.needS && c.marginS < S.fragileMarginS,
        missed: c.availableS < hurriedS(c.walkS, c.fixS, c.minS, S.hurryFactor),
        ifMissedArrival: c.ifMissed,
      }
    }
    if (!j.rides.length) legs.push({ kind: 'walk', role: 'direct', from: q.from, to: q.to, distanceM: j.walkM, durationS: j.walkS, stationS: 0, minS: 0, fromExit: null, toExit: null, start: j.leave, connection: null })
    // (at a platform of the stop picked, the platform is the end)
    const end = (s: number, own: ReadonlySet<string> | undefined, place: Place) => (own?.has(net.data.stops[s]) ? stopRef(s) : place)
    j.rides.forEach((r, i) => {
      const c = j.conns[i]
      const line = lines[r.line]
      if (i === 0) legs.push({ kind: 'walk', role: 'access', from: aboard ? stopRef(j.accStop) : end(j.accStop, q.fromStops, q.from), to: stopRef(j.accStop), distanceM: Math.round(c.distM * S.detour), durationS: c.walkS, stationS: c.fixS, minS: 0, fromExit: null, toExit: c.toExit, start: j.leave, connection: connection(0) })
      else legs.push({ kind: 'walk', role: 'transfer', from: stopRef(alightStop(j.rides[i - 1])), to: stopRef(boardStop(r)), distanceM: Math.round(c.distM * S.detour), durationS: c.walkS, stationS: c.fixS, minS: c.minS, fromExit: c.fromExit, toExit: c.toExit, start: arrOf(j.rides[i - 1]), connection: connection(i) })
      const route = line.route, pattern = route.patterns[line.pattern]
      const meta = book?.meta.get(route.routeId)
      const tripId = routeTripIds(route)[line.trip[r.trip]], serviceDate = dateOfDay(tt.day + line.day[r.trip])
      // Against the timetable's own times: the feed may move the two stops differently
      const { profiles, trips } = routeTrips(route)
      const start = trips.start[line.trip[r.trip]] + tt.starts[line.day[r.trip] + 1], profile = trips.profile[line.trip[r.trip]]
      legs.push({
        kind: 'ride',
        routeId: route.routeId,
        lineId: canonical(route.routeId),
        line: meta?.shortName ?? route.routeId,
        type: meta?.type ?? null,
        color: meta?.color ?? null,
        headsign: cleanHeadsign(routeString(route, pattern.stopHeadsigns[r.board]) ?? routeString(route, pattern.headsign)),
        tripId,
        serviceDate,
        from: stopRef(boardStop(r)),
        to: stopRef(alightStop(r)),
        fromSeq: callAt(line.stops, r.board),
        toSeq: callAt(line.stops, r.alight),
        dep: depOf(r),
        arr: arrivesOf(r),
        delayS: depOf(r) - (start + profiles.dep[profile][r.board]),
        arrDelayS: arrivesOf(r) - (start + profiles.arr[profile][r.alight]),
        live: q.delays?.of(tripId, serviceDate) != null,
        cancelled: false,
        stopsBetween: r.alight - r.board - 1,
        via: Array.from(pattern.stops.subarray(r.board + 1, r.alight), stopRef),
      })
    })
    if (j.rides.length) {
      const last = j.rides[j.rides.length - 1]
      legs.push({ kind: 'walk', role: 'egress', from: stopRef(j.egrStop), to: end(j.egrStop, q.toStops, q.to), distanceM: Math.round(j.egrDist * S.detour), durationS: j.arr - arrOf(last), stationS: j.egrAdd, minS: 0, fromExit: j.egrExit, toExit: null, start: arrOf(last), connection: null })
    }
    return {
      kind: j.kind,
      labels: j.labels,
      departure: j.leave,
      arrival: j.arr,
      rides: j.rides.length,
      walkM: j.walkM,
      walkS: j.walkS,
      effortS: j.effort,
      fragile: j.risk,
      hurry: j.kind === 'hurry' ? { gainS: safeBest ? safeBest.arr - j.arr : null, safeArrival: safeBest ? safeBest.arr : null, needS: j.effort } : null,
      legs,
    }
  }
}

/** How far before the wanted arrival a departure is looked for, and how much earlier the extra searches leave */
const ARRIVE_LOOKBACK_S = 5 * 3600
const ARRIVE_EARLIER_S = [600, 1500]

/**
 * "Be there by `arriveBy`" (ms): the latest departure whose plain search still arrives in time (a bisection, to the minute:
 * leaving later never arrives earlier), planned in full there and a little earlier. Only journeys in time are kept, one per
 * route (its latest departure) and, when hurrying lets you leave later still, that one beside it; latest departure first.
 * `now` (ms): those that have left by then are dropped, unless the wanted arrival itself has passed.
 */
type ArriveQuery = Omit<PlanQuery, 'departAt' | 'aboard'> & { arriveBy: number; now?: number }
export const planArriveBy = (net: Network, book: RouteBook | null, q: ArriveQuery): PlanResult => runAll(arriveBySteps(net, book, q))
export function* arriveBySteps(net: Network, book: RouteBook | null, q: ArriveQuery): Steps<PlanResult> {
  const at = (departAt: number, alternatives: boolean) => planSteps(net, book, { ...q, departAt, settings: { ...q.settings, alternatives } })
  const inTime = (r: PlanResult, j: Journey) => r.baseMs + j.arrival * 1000 <= q.arriveBy
  let lo = 0, hi = ARRIVE_LOOKBACK_S / 60, runs = 0 // minutes before arriveBy: hi is assumed to work
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    const r = yield* at(q.arriveBy - mid * 60_000, false)
    runs += r.runs
    if (r.journeys.some((j) => inTime(r, j))) hi = mid
    else lo = mid + 1
  }
  const latest = q.arriveBy - hi * 60_000
  const base = yield* at(latest, true)
  const earlier: PlanResult[] = []
  for (const s of ARRIVE_EARLIER_S) earlier.push(yield* at(latest - s * 1000, true))
  const found = new Map<string, { safe?: Journey; hurry?: Journey }>()
  for (const r of [base, ...earlier]) {
    runs += r.runs
    const shift = Math.round((r.baseMs - base.baseMs) / 1000)
    for (const j0 of r.journeys) {
      if (!inTime(r, j0) || (q.now != null && q.arriveBy > q.now && r.baseMs + j0.departure * 1000 < q.now)) continue
      const j = shift ? shifted(j0, shift) : j0
      const key = j.legs.map((l) => (l.kind === 'ride' ? l.lineId : '')).join('>')
      let route = found.get(key)
      if (!route) found.set(key, (route = {}))
      const old = route[j.kind]
      if (!old || j.departure > old.departure) route[j.kind] = j
    }
  }
  // A route's hurry journey is listed only when it leaves after the safe one, and never instead of it
  const twin = new Map<Journey, Journey>()
  const all: Journey[] = []
  for (const { safe, hurry } of found.values()) {
    if (hurry && (!safe || hurry.departure > safe.departure)) {
      all.push(hurry)
      if (safe) twin.set(hurry, safe)
    }
    if (safe) all.push(safe)
  }
  const order = (a: Journey, b: Journey) => b.departure - a.departure || a.arrival - b.arrival
  all.sort(order)
  const max = q.settings?.maxOptions ?? DEFAULT_SETTINGS.maxOptions
  const journeys: Journey[] = []
  for (const j of all) {
    if (journeys.length >= max) break
    if (journeys.includes(j)) continue
    const safe = twin.get(j)
    if (!safe || journeys.includes(safe)) journeys.push(j)
    else if (journeys.length + 2 <= max) journeys.push(j, safe)
  }
  return { baseMs: base.baseMs, date: base.date, journeys: relabelled(journeys.sort(order)), runs }
}

/** The least a walk leg takes, hurrying: the seconds inside stations stay, a change inside a station keeps its own */
export const leastS = (l: Pick<WalkLeg, 'durationS' | 'stationS' | 'minS'>, factor = DEFAULT_SETTINGS.hurryFactor) => hurriedS(l.durationS, l.stationS, l.minS, factor)

/** The vehicles a journey takes: the same while their times change */
export const journeyKey = (j: Journey) => j.legs.flatMap((l) => (l.kind === 'ride' ? [`${l.tripId}@${l.serviceDate}:${l.from.stopId}`] : [])).join('>') || 'walk'

/**
 * Where "Later" goes on from: when the last search left (ms) and when each of its journeys with rides does (all it found,
 * listed or not; not the hurry ones, which a search a moment later finds again)
 */
export type LaterFrom = { at: number; departures: number[] }
const LATER_TRIES = 8
/**
 * How long after the soonest journey the next search leaves (ms). A second, not a minute: the fastest journey changes the
 * moment the soonest one has left, and a minute's step skipped what left within it (13 such journeys in 197 lists).
 */
const LATER_STEP_MS = 1000

/**
 * The next journeys of a list ("Later"): the same search a second after the soonest of the last search's journeys (all of
 * them, not only those it added: another line may leave in between), until one finds something not `seen` (`journeyKey`).
 * Hurrying is for what leaves now, and the labels are one search's: neither is kept. `last` goes into the next call;
 * `ended`: nothing more was found.
 */
type LaterResult = PlanResult & { last: LaterFrom; ended: boolean }
export const planLater = (net: Network, book: RouteBook | null, q: Omit<PlanQuery, 'departAt' | 'aboard'>, last: LaterFrom, seen: ReadonlySet<string>): LaterResult => runAll(laterSteps(net, book, q, last, seen))
export function* laterSteps(net: Network, book: RouteBook | null, q: Omit<PlanQuery, 'departAt' | 'aboard'>, last: LaterFrom, seen: ReadonlySet<string>): Steps<LaterResult> {
  let { at, departures } = last
  let runs = 0
  for (let i = 0; i < LATER_TRIES && departures.length; i++) {
    const next = Math.min(...departures) + LATER_STEP_MS
    if (next <= at) break
    at = next
    const r = yield* planSteps(net, book, { ...q, departAt: at })
    runs += r.runs
    const riding = r.journeys.filter((j) => j.rides > 0 && j.kind !== 'hurry')
    departures = riding.map((j) => r.baseMs + j.departure * 1000)
    const journeys = riding.filter((j) => !seen.has(journeyKey(j))).map((j) => ({ ...j, labels: [] }))
    if (journeys.length) return { baseMs: r.baseMs, date: r.date, journeys, runs, last: { at, departures }, ended: false }
  }
  return { baseMs: 0, date: '', journeys: [], runs, last: { at, departures }, ended: true }
}

/** Each search named its own fastest and so on: of them all only one is. Here the fastest is the shortest trip. */
function relabelled(journeys: Journey[]): Journey[] {
  const least = (list: Journey[], score: (j: Journey) => number) => list.reduce<Journey | null>((b, j) => (!b || score(j) < score(b) ? j : b), null)
  const fastest = least(journeys, (j) => j.arrival - j.departure)
  if (!fastest) return journeys
  const riding = journeys.filter((j) => j.rides > 0)
  const few = least(riding, (j) => j.rides), near = least(riding, (j) => j.walkS)
  return journeys.map((j) => {
    const labels: Label[] = j.labels.filter((l) => l !== 'fastest' && l !== 'fewest-transfers' && l !== 'least-walking')
    if (j === fastest) labels.unshift('fastest')
    if (j === few && j !== fastest && j.rides < fastest.rides) labels.push('fewest-transfers')
    if (j === near && j !== fastest && j.walkS <= fastest.walkS - 120) labels.push('least-walking')
    return { ...j, labels }
  })
}

/** The same journey counted from another day's midnight */
function shifted(j: Journey, s: number): Journey {
  return {
    ...j,
    departure: j.departure + s,
    arrival: j.arrival + s,
    hurry: j.hurry && { ...j.hurry, safeArrival: j.hurry.safeArrival == null ? null : j.hurry.safeArrival + s },
    legs: j.legs.map((l) =>
      l.kind === 'ride'
        ? { ...l, dep: l.dep + s, arr: l.arr + s }
        : { ...l, start: l.start + s, connection: l.connection && { ...l.connection, ifMissedArrival: l.connection.ifMissedArrival == null ? null : l.connection.ifMissedArrival + s } },
    ),
  }
}

/**
 * Realtime for plans from the departures engine's deltas (`Realtime`, schedule/engine.ts): every trip gets the feed's times at
 * the stops it reports (the same reading as the journey's page, ./live.ts, so a plan and its page agree on when a vehicle
 * leaves, early ones too) and its other stops move along (network.ts `liveProfile`); cancelled trips are dropped. Skipped stops
 * and trips the timetable doesn't have are not modelled. `routes`: the routes the updates can be of (`PlanDelays`).
 */
export function liveDelays(
  rt: { updates: (TripReport & { skipped?: boolean; trip: { tripId: string; startDate: string | null; routeId?: string | null } })[]; cancelled: Map<string, (string | null)[]> },
  routes: Set<string> | null,
): PlanDelays {
  const reports = new Map<string, TripReport[]>()
  const live = routes && new Set(routes)
  for (const u of rt.updates) {
    if (u.skipped || (u.departureDelay == null && u.arrivalDelay == null && u.departureTime == null && u.arrivalTime == null)) continue
    const key = `${u.trip.tripId}|${(u.trip.startDate ?? '').replace(/-/g, '')}`
    const list = reports.get(key)
    if (list) list.push(u)
    else reports.set(key, [u])
    if (live && u.trip.routeId) live.add(u.trip.routeId)
  }
  const of = (tripId: string, date: string) => {
    const dates = rt.cancelled.get(tripId)
    const ymd = date.replace(/-/g, '')
    if (dates && dates.some((d) => d == null || d.replace(/-/g, '') === ymd)) return null
    return reports.get(`${tripId}|${ymd}`) ?? reports.get(`${tripId}|`)
  }
  return { of, routes: live, days: new Map() }
}
