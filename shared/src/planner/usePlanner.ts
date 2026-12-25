import { useCallback, useEffect, useRef, useState } from 'react'
import { EMPTY_REALTIME, localDate } from '../schedule/engine'
import { realtimeNow } from '../schedule/realtime'
import { scheduleEngine, scheduleExits, scheduleWalks, storedScheduleLoaded, useSchedule } from '../schedule/store'
import { snapshotStation, useStopsSnapshot, type SnapshotStation } from '../stopsSnapshot'
import { hungarianLine, hungarianStop, shortened, type Case } from '../hungarian'
import type { TFunction } from '../i18n'
import { shortNames } from '../shortNames'
import { realtimeStatus } from '../realtimeStatus'
import { inSlices, type Steps } from '../slices'
import { minGraphSteps } from './bounds'
import { daySteps, networkSteps, stopsFromSnapshot, type Network, type PlanDelays } from './network'
import { journeyKey, leastS, liveDelays, arriveBySteps, laterSteps, planSteps, type Connection, type Journey, type LaterFrom, type PlanResult, type RideLeg, type WalkLeg } from './plan'
import { listed, missesChange } from './live'
import { decodeExits, type ExitsTable } from './exits'
import type { ExitRef } from './exits'
import { decodeWalksSteps, fetchWalks, knownWalks, missingWalks, walkSteps, type WalkTable } from './walks'
import type { PlanMode, PlanVehicle } from './places'
import { caughtRide } from './journeyMode'
import { scheduleTrip } from '../schedule/routes'

/**
 * The journey planner wired to the app's data (web and Android; no DOM): the offline schedule and the stops snapshot give the
 * network (built once per schedule version, with the schedule's walks between stops), a query is planned from the schedule
 * alone at once and again with /realtime times of the stops the found journeys use (and once more when that plan uses other
 * stops), and again when a walk router (./walks.ts) has measured the walks at its ends. While it leaves within 90 min ("now",
 * or "leave at" then) it is planned again every 30 s, as on iOS (PlannerViewModel.swift). Whatever is listed has the feed's
 * times laid over it first, and a journey whose first vehicle can't be caught any more is never listed (live.ts `listed`).
 */

/** A journey with the midnight its seconds count from (lists can hold journeys of two service days) */
export type PlannedJourney = { key: string; baseMs: number; journey: Journey }
/** `stationId`: a stop picked as an end; any of its platforms is there */
export type Point = { lat: number; lon: number; name?: string; stationId?: string; /** one platform: you stand there */ stopId?: string }
export type PlannerQuery = { /** the vehicle you are on, in place of `from` (T-81) */ vehicle?: PlanVehicle | null; from: Point | null; to: Point | null; mode: PlanMode; at: number | null; walkKmh: number; /** false pauses the 30 s refresh */ active: boolean }

const REFRESH_MS = 30_000
/** Live delays are asked for when leaving within this long */
const LIVE_WITHIN_MS = 90 * 60_000
/** Found without asking for "Later": not everyone leaves this minute */
const AT_LEAST = 4
/** They are looked for once the first list has been drawn */
const FILL_AFTER_MS = 50

/** The network, whole or (`steps`) being built by `useWarmPlanner` */
let cache: { data: unknown; stations: unknown; net: Network | null; steps: Steps<Network>; building?: Promise<Network | null>; /** Someone waits for it: no resting */ awaited?: boolean } | null = null
function planned(engine: NonNullable<ReturnType<typeof scheduleEngine>>, stations: SnapshotStation[]) {
  if (cache?.data !== engine.data || cache.stations !== stations) cache = { data: engine.data, stations, net: null, steps: plannerSteps(engine.data, stations) }
  return cache
}
export type Planner = { net: Network; book: NonNullable<ReturnType<typeof scheduleEngine>>['book'] }
/** The network if it is there already; never waits */
export function networkNow(stations: SnapshotStation[]): Planner | null {
  const engine = scheduleEngine()
  const net = engine && stations.length ? planned(engine, stations).net : null
  return net && { net, book: engine!.book }
}
/** `ahead`: made for later, nobody waits. The network, built in slices when it isn't there: 7 s of work on a weak phone, and done in one go it froze every tap (2026-12-24) */
export async function networkSoon(stations: SnapshotStation[], ahead = false): Promise<Planner | null> {
  const engine = scheduleEngine()
  if (!engine || !stations.length) return null
  const c = planned(engine, stations)
  if (!c.net) {
    // (given up once newer data has taken its place: whoever waits then gets that one's)
    if (!ahead) c.awaited = true
    c.building ??= inSlices(c.steps, () => cache === c, () => !c.awaited).then((net) => (c.net ??= net))
    try {
      await c.building
    } catch (e) {
      if (cache === c) cache = null
      throw e
    }
  }
  return c.net && { net: c.net, book: engine.book }
}

function* plannerSteps(data: Network['data'], stations: SnapshotStation[]): Steps<Network> {
  const stops = stopsFromSnapshot(stations as Parameters<typeof stopsFromSnapshot>[0])
  yield
  let net = yield* networkSteps(data, stops)
  // An unreadable walks file: every walk stays estimated; unreadable exits: every stop is a point, as without them
  let walks: WalkTable | null = null, exits: ExitsTable | null = null
  try {
    const file = scheduleWalks()
    if (file) walks = yield* decodeWalksSteps(new Uint8Array(file))
  } catch {
    walks = null
  }
  try {
    const file = scheduleExits()
    if (file) exits = decodeExits(new TextDecoder().decode(file))
    yield
  } catch {
    exits = null
  }
  try {
    yield* walkSteps(net, walks, exits)
  } catch {
    // (exits that don't fit the schedule: without them)
    net = yield* networkSteps(data, stops)
    if (walks) yield* walkSteps(net, walks)
  }
  // Today's timetable now, not on the first query
  yield* daySteps(net, localDate(Date.now()))
  yield* minGraphSteps(net)
  return net
}

const platforms = (p: Point) => (p.stopId ? new Set([p.stopId]) : p.stationId ? new Set(snapshotStation(p.stationId)?.stops?.map((s) => s.stopId)) : undefined)
/** What every search of a question is given */
export const endsOf = (net: Network, from: Point, to: Point, walkKmh: number) => ({ from, to, settings: { walkKmh }, walks: knownWalks(net, from, to), fromStops: platforms(from), toStops: platforms(to) })

const rides = (j: Journey) => j.legs.filter((l): l is RideLeg => l.kind === 'ride')
export const listOf = (r: PlanResult): PlannedJourney[] => r.journeys.map((journey) => ({ key: journeyKey(journey), baseMs: r.baseMs, journey }))
export const stopsOf = (list: PlannedJourney[]) => [...new Set(list.flatMap((p) => rides(p.journey).flatMap((r) => [r.from.stopId, r.to.stopId])))].sort()
const departMs = (p: PlannedJourney) => p.baseMs + p.journey.departure * 1000

/** The delays plans are made with, and what they were read from: the stops' answers (`sig`) */
export type Live = (PlanDelays & { sig: string }) | null
/**
 * The delays known now for these stops (never waits). `held`, the ones in use, are kept while nothing newer has come: plans
 * made with the same object share its timetable.
 */
export function liveFor(stops: string[], list: PlannedJourney[], held: Live): Live {
  if (!stops.length) return null
  const { rt, at } = realtimeNow(stops, false)
  if (!rt.updates.length && !rt.cancelled.size) return null
  const routes = new Set(list.flatMap((p) => rides(p.journey).map((r) => r.routeId)))
  for (const u of rt.updates) if (u.trip.routeId) routes.add(u.trip.routeId)
  const sig = `${at}|${rt.updates.length}|${rt.cancelled.size}|${stops.join()}`
  if (held && held.sig === sig && [...routes].every((r) => held.routes?.has(r))) return held
  return { ...liveDelays(rt, routes), sig }
}

/**
 * Builds the planner's network a while after the schedule and the stops are on the device, with the app at rest: the Plan
 * tab's first answer then doesn't wait for it (about 0.1 s on a Mac, 7 s on a weak phone: in slices, so taps get through;
 * a search made meanwhile runs the rest at once). Android calls it once,
 * at its root; `network` keeps what it built.
 */
export function useWarmPlanner(afterMs = 4_000) {
  const schedule = useSchedule()
  const { stations } = useStopsSnapshot()
  useEffect(() => {
    if (!schedule.ready || !stations.length) return
    const id = setTimeout(() => void networkSoon(stations, true).catch(() => {}), afterMs)
    return () => clearTimeout(id)
  }, [schedule.ready, schedule.version, stations, afterMs])
}

/** `at`: when the first list leaves from (ms); `later`: where "Later" got to (null: nowhere yet) */
export type Found = { key: string; at: number; first: PlannedJourney[]; extra: PlannedJourney[]; later: LaterFrom | null; ended: boolean }
const withRides = (l: PlannedJourney[]) => l.filter((p) => p.journey.rides > 0)

/** The next journeys ("Later", plan.ts `planLater`): on from the last such search, or from the first list */
export function* moreSteps(net: Planner, { from, to, walkKmh }: PlannerQuery, f: Found, live: PlanDelays | null): Steps<Found> {
  if (!from || !to) return f
  const seen = new Set([...f.first, ...f.extra].map((p) => p.key))
  // (a first list that has moved on past it, as "now" does with time, starts it again)
  const last = f.later && f.later.at >= f.at ? f.later : { at: f.at, departures: withRides(f.first).filter((p) => p.journey.kind !== 'hurry').map(departMs) }
  const more = yield* laterSteps(net.net, net.book, { ...endsOf(net.net, from, to, walkKmh), delays: live }, last, seen)
  return { ...f, extra: [...f.extra, ...listOf(more)], later: more.last, ended: more.ended }
}

/** The stops a vehicle calls at. Not those passed over an hour ago: they say nothing of where it is */
function stopsAhead(net: Planner, v: PlanVehicle): string[] {
  const trip = scheduleTrip(net.net.data, net.book, EMPTY_REALTIME, { tripId: v.tripId, serviceDate: v.serviceDate, routeId: v.route.routeId, stopId: null })
  return (trip?.calls ?? []).filter((c) => c.departure > Date.now() - 3_600_000).map((c) => c.stopId)
}
/** You are on its first ride, whatever the feed says of the stop it left; and it starts there, with no minute to spare before */
function riding(p: PlannedJourney): PlannedJourney {
  const journey = caughtRide(p.journey, 1), ride = journey.legs[1]
  return { ...p, journey: ride?.kind === 'ride' ? { ...journey, departure: ride.dep } : journey }
}
/** The first plan from a vehicle doesn't wait longer than this for its real times: it is made again with them */
const ABOARD_WAIT_MS = 2_500

export function usePlanner(given: PlannerQuery) {
  // (from a vehicle the start isn't used: the plan begins at the stop it left last)
  const q = given.vehicle ? { ...given, from: { lat: 0, lon: 0 }, mode: 'now' as const, at: null } : given
  const schedule = useSchedule()
  const { stations } = useStopsSnapshot()
  const [storedChecked, setStoredChecked] = useState(false)
  useEffect(() => {
    let on = true
    void storedScheduleLoaded().then(() => on && setStoredChecked(true))
    return () => {
      on = false
    }
  }, [])

  const [net, setNet] = useState<Planner | null>(null)
  useEffect(() => {
    if (!schedule.ready || !stations.length) return
    let on = true
    // (a page made ahead, not in front yet, is in no hurry; the same network again is no new one)
    void networkSoon(stations, !q.active).then((n) => on && setNet((old) => (old && old.net === n?.net ? old : n)), () => {})
    return () => void (on = false)
  }, [schedule.ready, schedule.version, stations, q.active])

  // Rounded to about 10 m: a new GPS fix a few steps away ("My location" as an end) is the same question, not a new plan
  const near = (n: number) => Math.round(n * 1e4)
  const key = q.from && q.to ? [q.vehicle?.tripId, q.vehicle?.serviceDate, near(q.from.lat), near(q.from.lon), near(q.to.lat), near(q.to.lon), q.from.stationId, q.to.stationId, q.mode, q.mode === 'now' ? '' : q.at, q.walkKmh, schedule.version].join('|') : null
  const [found, setFound] = useState<Found | null>(null)
  const latest = useRef({ q, found, live: null as Live })
  latest.current.q = q
  latest.current.found = found

  /** When it was last planned (ms) */
  const plannedAt = useRef(0)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!q.active || q.mode === 'arrive' || !key) return
    // "Leave at" too, while it is within the time delays are known for
    const soon = () => q.mode === 'now' || (q.at != null && Math.abs(q.at - Date.now()) < LIVE_WITHIN_MS)
    // Back on the page after a while: at once, or what has left meanwhile stands there for another 30 s
    const last = latest.current.found
    if (last?.key === key && Date.now() - plannedAt.current > REFRESH_MS && soon()) setTick((n) => n + 1)
    const id = setInterval(() => soon() && setTick((n) => n + 1), REFRESH_MS)
    return () => clearInterval(id)
  }, [q.active, q.mode, q.at, key])

  useEffect(() => {
    if (!net || !key) return
    let stale = false
    let filling: ReturnType<typeof setTimeout> | undefined
    const start = () => {
      if (stale) return
      const { vehicle, from, to, mode, at, walkKmh } = latest.current.q
      if (!from || !to) return
      const ahead = vehicle ? stopsAhead(net, vehicle) : []
      plannedAt.current = Date.now()
      const when = mode === 'now' || at == null ? Date.now() : at
      // One search at a time, each in slices: the sheet closes and the placeholders are drawn while it runs
      let last: Promise<void> = Promise.resolve()
      const inTurn = (job: () => Promise<void>) => void (last = last.then(() => (stale ? undefined : job())).catch(() => {}))
      const plan = async (live: Live) => {
        const ends = endsOf(net.net, from, to, walkKmh)
        const found = await inSlices(
          mode === 'arrive'
            ? arriveBySteps(net.net, net.book, { ...ends, arriveBy: when, now: Date.now() })
            : planSteps(net.net, net.book, { ...ends, departAt: when, delays: live, aboard: vehicle && { routeId: vehicle.route.routeId, tripId: vehicle.tripId, serviceDate: vehicle.serviceDate } }),
          () => !stale,
        )
        return found && listOf(found).map((p) => (vehicle ? riding(p) : p))
      }
      // (arrive-by is planned from the timetable alone)
      const wantsLive = mode !== 'arrive' && Math.abs(when - Date.now()) < LIVE_WITHIN_MS
      // What is listed has the times known now, and nothing whose first vehicle has gone. Those added by "Later" aren't
      // searched for again: this is all that keeps them up to date
      const fresh = (list: PlannedJourney[]) => {
        if (!wantsLive) return list
        const { rt } = realtimeNow(stopsOf(list), false)
        return listed(list, walkKmh, rt.updates.length || rt.cancelled.size ? rt : null, Math.max(Date.now(), when))
      }
      const put = (f: Found) => {
        latest.current.found = f
        setFound(f)
      }
      // Not everyone leaves this minute: a few more without asking, one search at a time, the first list being on the screen
      // (from a vehicle there is no later: it is this one)
      const wantsMore = (f: Found) => !vehicle && mode !== 'arrive' && !f.ended && withRides(f.first).length > 0 && f.first.length + f.extra.length < AT_LEAST
      const fill = () => {
        clearTimeout(filling)
        filling = setTimeout(
          () =>
            inTurn(async () => {
              const f = latest.current.found
              if (!f || f.key !== key || !wantsMore(f)) return
              const more = await inSlices(moreSteps(net, latest.current.q, f, latest.current.live), () => !stale)
              // (changed meanwhile, by "Later": that has its own)
              if (!more || latest.current.found !== f) return
              put({ ...more, extra: fresh(more.extra) })
              if (wantsMore(more)) return fill()
              // The real times of those added, when they come
              const added = stopsOf(more.extra)
              if (wantsLive && added.length)
                void realtimeNow(added).pending?.then(() => {
                  const now = latest.current.found
                  if (!stale && now?.key === key) put({ ...now, extra: fresh(now.extra) })
                })
            }),
          FILL_AFTER_MS,
        )
      }
      const show = (planned: PlannedJourney[]) => {
        const old = latest.current.found?.key === key ? latest.current.found : null
        const keys = new Set(planned.map((p) => p.key))
        const all = fresh([...planned, ...(old ? old.extra.filter((p) => !keys.has(p.key)) : [])])
        // Not those that have left meanwhile, nor those now among the first
        const first = all.filter((p) => keys.has(p.key)), extra = all.filter((p) => !keys.has(p.key) && (mode !== 'now' || departMs(p) > Date.now()))
        const next: Found = { key, at: when, first, extra, later: old?.later ?? null, ended: !!old?.ended }
        put(next)
        if (wantsMore(next)) fill()
        return [...next.first, ...next.extra]
      }
      // A refresh starts from the times already at hand, so they don't flip back to the schedule in between
      const old = latest.current.found
      const before = [...new Set([...ahead, ...(wantsLive && old?.key === key ? stopsOf([...old.first, ...old.extra]) : [])])].sort()
      latest.current.live = liveFor(before, old?.first ?? [], latest.current.live)
      // The walks at the ends, measured: planned again with them (twice at most: the second plan may use other stops)
      const measure = (list: PlannedJourney[], rounds: number) => {
        const need = missingWalks(list.map((p) => p.journey), net?.net)
        if (!need.length) return
        void fetchWalks(need).then((learnt) => {
          if (stale || !learnt) return
          inTurn(async () => {
            const again = await plan(latest.current.live)
            if (again && rounds > 1) measure(show(again), rounds - 1)
            else if (again) show(again)
          })
        })
      }
      // The real times at the stops the list uses, then planned with them: a vehicle running early or late changes what can
      // be caught. That plan may use other stops, whose times are asked for in turn (those already known stay in)
      const follow = (list: PlannedJourney[], asked: string[], rounds: number) => {
        const stops = [...new Set([...asked, ...stopsOf(list)])].sort()
        if (!stops.length) return
        const { pending } = realtimeNow(stops)
        if (!pending && stops.join() === asked.join()) return
        void (pending ?? Promise.resolve()).then(() =>
          inTurn(async () => {
            const live = liveFor(stops, list, latest.current.live)
            // (nothing newer than what the list was planned with)
            if (!live || live === latest.current.live) return
            latest.current.live = live
            const again = await plan(live)
            if (!again) return
            const shown = show(again)
            if (rounds > 1) follow(shown, stops, rounds - 1)
          }),
        )
      }
      inTurn(async () => {
        const found = await plan(latest.current.live)
        if (!found) return
        const shown = show(found)
        measure(shown, 2)
        if (wantsLive) follow(shown, before, 3)
      })
    }
    const id = setTimeout(() => {
      const { vehicle } = latest.current.q
      // On a vehicle its own real times come first: where it is, and when it gets to each stop ahead, decide everything
      const pending = vehicle && latest.current.found?.key !== key ? realtimeNow(stopsAhead(net, vehicle).sort()).pending : null
      if (pending) void Promise.race([pending, new Promise((r) => setTimeout(r, ABOARD_WAIT_MS))]).then(start, start)
      else start()
    }, 0)
    return () => {
      stale = true
      clearTimeout(id)
      clearTimeout(filling)
    }
  }, [net, key, tick])

  const current = found && found.key === key ? found : null
  const looking = useRef(false)
  const later = useCallback(() => {
    const f = latest.current.found
    if (!net || !f || looking.current) return
    looking.current = true
    void inSlices(moreSteps(net, latest.current.q, f, latest.current.live), () => latest.current.found?.key === f.key)
      .then((more) => {
        if (!more || latest.current.found?.key !== f.key) return
        // (the first list may have been brought up to date meanwhile)
        const first = latest.current.found.first
        setFound((latest.current.found = { ...more, first }))
        // For the real times of those added
        setTick((n) => n + 1)
      })
      .finally(() => (looking.current = false))
  }, [net])

  const firstKeys = new Set(current?.first.map((p) => p.key))
  return {
    /** 'loading': the schedule is being read or downloaded; 'missing': not on the device; 'idle': an end is not set yet */
    status: !net ? (schedule.ready || !storedChecked || schedule.busy ? ('loading' as const) : ('missing' as const)) : !key ? ('idle' as const) : !current ? ('planning' as const) : ('done' as const),
    journeys: current ? [...current.first, ...current.extra.filter((p) => !firstKeys.has(p.key))] : [],
    /** Whether "Later" can still add something */
    canLater: !!current && !q.vehicle && q.mode !== 'arrive' && !current.ended && current.first.some((p) => p.journey.rides > 0),
    later,
  }
}

// ---- The journey being looked at (the details page reads it; gone after a reload)

let selected: { planned: PlannedJourney; to: Point } | null = null
/** `to`: where it was planned to, for starting it (activeJourney.ts) */
export const selectJourney = (planned: PlannedJourney, to: Point) => (selected = { planned, to })
export const selectedJourney = () => selected

// ---- What the screens say about a journey

export const minutes = (seconds: number) => Math.max(0, Math.round(seconds / 60))
/**
 * The one warning a journey gets. 'missed': the first vehicle has left, or leaves before you can be at its stop even hurrying
 * (only a journey already being looked at: the list never offers one). 'hurry': right now, to catch the first vehicle.
 * 'risky': a change later on that may not work out (nothing to hurry for yet).
 */
export function journeyWarning(j: Journey): JourneyWarning | null {
  const of = (l: WalkLeg, kind: JourneyWarning['kind']) => {
    const ride = rides(j).find((r) => r.from.stopId === (l.to as { stopId?: string }).stopId)
    return { kind, stop: l.to.name ?? '', dep: ride?.dep ?? 0, line: ride?.line ?? '', gainS: j.hurry?.gainS ?? null, ifMissed: l.connection!.ifMissedArrival }
  }
  const walks = j.legs.filter((l): l is WalkLeg => l.kind === 'walk')
  const gone = walks.find((l) => l.role === 'access' && l.connection?.missed)
  if (gone) return of(gone, 'missed')
  const first = walks.find((l) => l.role === 'access' && l.connection?.hurry)
  if (first) return of(first, 'hurry')
  const change = walks.find((l) => l.role === 'transfer' && isRisky(l.connection))
  return change ? of(change, 'risky') : null
}
export type JourneyWarning = { kind: 'missed' | 'hurry' | 'risky'; stop: string; /** the vehicle's departure, as the feed has it, and its line */ dep: number; line: string; gainS: number | null; ifMissed: number | null }

/**
 * Until when (ms) walking faster can still catch the first vehicle from where you start. After that the hurry notice goes: you
 * are on your way, or you won't make it, and counting on to 0 helps neither. iOS: `hurryUntil` (PlannerView.swift)
 */
export function hurryUntil({ journey: j, baseMs }: Pick<PlannedJourney, 'journey' | 'baseMs'>): number {
  const walk = j.legs[0], ride = j.legs[1]
  return walk?.kind === 'walk' && ride?.kind === 'ride' ? baseMs + (ride.dep - leastS(walk)) * 1000 : 0
}

/**
 * "Normally a 7 min walk, but you have 5 min to reach the stop. That gets you there 5 min earlier. Miss it and you arrive at 18:34."
 * The walk is left out when there is time for it (only the minute's slack is short); a start later than now says from when the
 * minutes count (owner, 2026-12-23)
 */
export function hurryText(t: TFunction, { journey: j, baseMs }: Pick<PlannedJourney, 'journey' | 'baseMs'>, w: JourneyWarning, now: number, clock: (seconds: number) => string) {
  // (at least 1: "be there in 0 minutes" says nothing; the notice goes when it can't be made, `hurryUntil`)
  const n = Math.max(1, Math.floor(w.dep / 60 - Math.max((now - baseMs) / 1000, j.departure) / 60))
  const gain = w.gainS == null ? 0 : Math.round(w.gainS / 60)
  const stop = stopPhrase(t.locale, w.stop, 'reach')
  const leg = j.legs[0], walk = leg?.kind === 'walk' ? minutes(leg.durationS) : 0
  const later = baseMs + j.departure * 1000 - now > 60_000, time = clock(j.departure)
  const first = walk > n ? t(later ? 'plan.reachWalkAt' : 'plan.reachWalk', { walk, n, stop, time }) : t(later ? 'plan.reachAt' : 'plan.reach', { n, stop, time })
  return [first, gain > 0 && t('plan.reachGain', { gain }), w.ifMissed != null && t('plan.miss', { time: clock(w.ifMissed) })].filter(Boolean).map((s) => `${s}.`).join(' ')
}

/** "You can no longer catch it at Astoria. You arrive at 18:34 instead." */
export function goneText(t: TFunction, w: JourneyWarning, clock: (seconds: number) => string) {
  return [t('plan.gone', { stop: stopPhrase(t.locale, w.stop, 'at') }), w.ifMissed != null && t('plan.instead', { time: clock(w.ifMissed) })].filter(Boolean).map((s) => `${s}.`).join(' ')
}
/**
 * When one of a ride's other vehicles gets you to the destination (null: not known). Only this is shown beside its departure,
 * not when it reaches the ride's last stop: at a change that time is not where you are going.
 */
export function optionArrival(o: RideLeg) {
  return o.destinationArrival ?? null
}

/**
 * Whether a ride's other vehicles fold into one line: only the next vehicle to board lists them, unless a later one's are the
 * ones needed now (the change to it is missed, or it is cancelled). iOS: `brief` in JourneyView.swift.
 */
export function othersFolded(j: Journey, i: number, baseMs: number, now = Date.now()) {
  const leg = j.legs[i], before = j.legs[i - 1]
  if (leg.kind !== 'ride' || leg.cancelled || (before?.kind === 'walk' && missesChange(before))) return false
  return j.legs.slice(0, i).some((l) => l.kind === 'ride' && baseMs + l.dep * 1000 > now)
}

/**
 * A stop's name inside a sentence, without the metro and HÉV letters some names end in. In Hungarian the whole phrase, with its
 * article and ending: "a Batthyány térnél" (`../hungarian.ts`). A landmark added to it is left off, unless the setting is off (T-87).
 */
export function stopPhrase(locale: string, name: string, form: Case) {
  const short = shortNames()
  return locale === 'hu' && name ? hungarianStop(name, form, short) : (short ? shortened(name) : name).replace(/\s+[MH](\s*\+\s*[MH])*$/, '')
}
/** A line as what you catch or miss: "M2", in Hungarian "az M2-est" */
export const linePhrase = (locale: string, line: string) => (locale === 'hu' && line ? hungarianLine(line) : line)
/** "Other ways from Astoria"; without a stop, from where you are */
export const othersFrom = (t: TFunction, stop: string | undefined) =>
  t('journey.othersFrom', { stop: stop ? stopPhrase(t.locale, stop, 'from') : t.locale === 'hu' ? 'innen' : t('plan.myLocation') })

/**
 * What a walk says of the metro exits it uses: "Exit C" where it leaves a platform, "Entrance A" where it goes down to one
 * (the same letters name both), "by lift" for a lift; nothing for an exit without a letter. null: nothing to say.
 */
export function exitText(t: TFunction, l: WalkLeg): string | null {
  const say = (e: ExitRef | null, entering: boolean) => (e && (e.lift || e.label || e.name) ? exitName(t, e, entering) : null)
  return [say(l.fromExit, false), say(l.toExit, true)].filter(Boolean).join(' · ') || null
}
/** One exit, as the map names it: "Exit C", "Exit: Sütő utca", "Exit by lift", or just "Exit" */
export const exitName = (t: TFunction, e: ExitRef, entering: boolean) =>
  e.lift ? t(entering ? 'plan.entranceLift' : 'plan.exitLift')
    : e.label ? t(entering ? 'plan.entrance' : 'plan.exit', { letter: e.label })
    : e.name ? t(entering ? 'plan.entranceAt' : 'plan.exitAt', { place: e.name })
    : t(entering ? 'plan.entrancePlain' : 'plan.exitPlain')

export const isRisky = (c: Connection | null) => !!c && (!!c.hurry || c.fragile)
/** A ride's line as badges want it (the text colour comes from the route table) */
export function rideRoute(r: RideLeg) {
  const meta = scheduleEngine()?.book.meta.get(r.routeId)
  return { routeId: r.lineId, shortName: r.line, color: meta?.color ?? r.color ?? '', textColor: meta?.textColor ?? '', type: meta?.type ?? null }
}
/** How a ride's times stand against the timetable, at its first or last stop */
export const rideStatus = (r: RideLeg, end: 'dep' | 'arr' = 'dep') => realtimeStatus(r.live, end === 'dep' ? r.delayS : r.arrDelayS)
/** The timetable's time of a ride that runs late or early, to cross out beside the real one; null when they are the same */
export function plannedTime(r: RideLeg, end: 'dep' | 'arr') {
  const s = rideStatus(r, end)
  return s === 'late' || s === 'early' ? (end === 'dep' ? r.dep - r.delayS : r.arr - r.arrDelayS) : null
}
/** Where a planned ride's own page is: the trip, from the stop you board at */
export const rideTrip = (r: RideLeg) => ({ tripId: r.tripId, date: r.serviceDate, from: r.from.stopId, to: r.to.stopId })
/** The line a journey changes to after its leg `i` (null: none, you go out) */
export const nextLine = (j: Journey, i: number): string | null => {
  const next = j.legs.slice(i + 1).find((l): l is RideLeg => l.kind === 'ride')
  return next ? (rideRoute(next).shortName ?? '') : null
}
