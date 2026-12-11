import { useCallback, useEffect, useRef, useState } from 'react'
import { localDate } from '../schedule/engine'
import { realtimeNow } from '../schedule/realtime'
import { scheduleEngine, storedScheduleLoaded, useSchedule } from '../schedule/store'
import { useStopsSnapshot, type SnapshotStation } from '../stopsSnapshot'
import { buildNetwork, stopsFromSnapshot, timetableFor, type Network, type TripDelay } from './network'
import { delaysFromRealtime, planArriveBy, planJourneys, type Connection, type Journey, type PlanResult, type RideLeg, type WalkLeg } from './plan'
import type { PlanMode } from './places'

/**
 * The journey planner wired to the app's data (web and Android; no DOM): the offline schedule and the stops snapshot give the
 * network (built once per schedule version), a query is planned from the schedule alone at once and again with /realtime
 * delays of the stops the found journeys use.
 */

/** A journey with the midnight its seconds count from (lists can hold journeys of two service days) */
export type PlannedJourney = { key: string; baseMs: number; journey: Journey }
type Point = { lat: number; lon: number; name?: string }
export type PlannerQuery = { from: Point | null; to: Point | null; mode: PlanMode; at: number | null; walkKmh: number; /** false pauses the 30 s refresh */ active: boolean }

const REFRESH_MS = 30_000
/** Live delays are asked for when leaving within this long */
const LIVE_WITHIN_MS = 90 * 60_000
const MAX_RT_STOPS = 60
const LATER_TRIES = 8

let cache: { data: unknown; stations: unknown; net: Network } | null = null
function network(stations: SnapshotStation[]) {
  const engine = scheduleEngine()
  if (!engine || !stations.length) return null
  if (cache?.data !== engine.data || cache.stations !== stations) {
    const net = buildNetwork(engine.data, stopsFromSnapshot(stations as Parameters<typeof stopsFromSnapshot>[0]))
    // Today's timetable now, not on the first query
    timetableFor(net, localDate(Date.now()))
    cache = { data: engine.data, stations, net }
  }
  return { net: cache.net, book: engine.book }
}

const rides = (j: Journey) => j.legs.filter((l): l is RideLeg => l.kind === 'ride')
const keyOf = (j: Journey) => rides(j).map((r) => `${r.tripId}@${r.serviceDate}:${r.from.stopId}`).join('>') || 'walk'
const listOf = (r: PlanResult): PlannedJourney[] => r.journeys.map((journey) => ({ key: keyOf(journey), baseMs: r.baseMs, journey }))
const stopsOf = (list: PlannedJourney[]) => [...new Set(list.flatMap((p) => rides(p.journey).flatMap((r) => [r.from.stopId, r.to.stopId])))].sort().slice(0, MAX_RT_STOPS)
const departMs = (p: PlannedJourney) => p.baseMs + p.journey.departure * 1000

type Live = { delay: TripDelay; routes: Set<string> } | null
/** The delays known now for these stops (never waits) */
function liveFor(stops: string[], list: PlannedJourney[]): Live {
  if (!stops.length) return null
  const { rt } = realtimeNow(stops, false)
  if (!rt.updates.length) return null
  const routes = new Set(list.flatMap((p) => rides(p.journey).map((r) => r.routeId)))
  for (const u of rt.updates) if (u.trip.routeId) routes.add(u.trip.routeId)
  return { delay: delaysFromRealtime(rt), routes }
}

export function usePlanner(q: PlannerQuery) {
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

  const [net, setNet] = useState<ReturnType<typeof network>>(null)
  useEffect(() => {
    if (!schedule.ready || !stations.length) return
    const id = setTimeout(() => setNet(network(stations)), 0)
    return () => clearTimeout(id)
  }, [schedule.ready, schedule.version, stations])

  const key = q.from && q.to ? [q.from.lat, q.from.lon, q.to.lat, q.to.lon, q.mode, q.mode === 'now' ? '' : q.at, q.walkKmh, schedule.version].join('|') : null
  const [found, setFound] = useState<{ key: string; first: PlannedJourney[]; extra: PlannedJourney[]; ended: boolean } | null>(null)
  const latest = useRef({ q, found, live: null as Live })
  latest.current.q = q
  latest.current.found = found

  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!q.active || q.mode !== 'now' || !key) return
    const id = setInterval(() => setTick((n) => n + 1), REFRESH_MS)
    return () => clearInterval(id)
  }, [q.active, q.mode, key])

  useEffect(() => {
    if (!net || !key) return
    let stale = false
    const id = setTimeout(() => {
      const { from, to, mode, at, walkKmh } = latest.current.q
      if (!from || !to) return
      const when = mode === 'now' || at == null ? Date.now() : at
      const ends = { from, to, settings: { walkKmh } }
      const plan = (live: Live) =>
        listOf(
          mode === 'arrive'
            ? planArriveBy(net.net, net.book, { ...ends, arriveBy: when })
            : planJourneys(net.net, net.book, { ...ends, departAt: when, delay: live?.delay, delayRoutes: live?.routes }),
        )
      const show = (first: PlannedJourney[]) => {
        const old = latest.current.found
        setFound({ key, first, extra: old?.key === key ? old.extra : [], ended: old?.key === key && old.ended })
      }
      // (arrive-by runs a dozen searches: too slow with a rebuilt timetable each)
      const wantsLive = mode !== 'arrive' && Math.abs(when - Date.now()) < LIVE_WITHIN_MS
      // A refresh starts from the delays already at hand, so times don't flip back to the schedule in between
      const old = latest.current.found
      const before = wantsLive && old?.key === key ? stopsOf(old.first) : []
      let live = liveFor(before, old?.first ?? [])
      let first = plan(live)
      latest.current.live = live
      show(first)
      if (!wantsLive) return
      const stops = stopsOf(first)
      if (!stops.length) return
      const { pending } = realtimeNow(stops)
      if (!pending && stops.join() === before.join()) return
      void (pending ?? Promise.resolve()).then(() => {
        if (stale) return
        live = liveFor(stops, first)
        if (!live) return
        first = plan(live)
        latest.current.live = live
        show(first)
      })
    }, 0)
    return () => {
      stale = true
      clearTimeout(id)
    }
  }, [net, key, tick])

  const current = found && found.key === key ? found : null
  /** The next journeys: the same search a minute after the last ones' first departure, until it gives something new */
  const later = useCallback(() => {
    const f = latest.current.found
    const { from, to, walkKmh } = latest.current.q
    if (!net || !f || !from || !to) return
    const withRides = (l: PlannedJourney[]) => l.filter((p) => p.journey.rides > 0)
    const seen = new Set([...f.first, ...f.extra].map((p) => p.key))
    const live = latest.current.live
    let batch = withRides(f.extra.length ? f.extra.slice(-6) : f.first)
    let added: PlannedJourney[] = []
    let after = 0
    for (let i = 0; i < LATER_TRIES && !added.length && batch.length; i++) {
      const next = Math.min(...batch.map(departMs)) + 60_000
      if (next <= after) break
      after = next
      batch = withRides(listOf(planJourneys(net.net, net.book, { from, to, departAt: next, settings: { walkKmh }, delay: live?.delay, delayRoutes: live?.routes })))
      added = batch.filter((p) => !seen.has(p.key))
    }
    setFound({ ...f, extra: [...f.extra, ...added], ended: !added.length })
  }, [net])

  const firstKeys = new Set(current?.first.map((p) => p.key))
  return {
    /** 'loading': the schedule is being read or downloaded; 'missing': not on the device; 'idle': an end is not set yet */
    status: !net ? (schedule.ready || !storedChecked || schedule.busy ? ('loading' as const) : ('missing' as const)) : !key ? ('idle' as const) : !current ? ('planning' as const) : ('done' as const),
    journeys: current ? [...current.first, ...current.extra.filter((p) => !firstKeys.has(p.key))] : [],
    /** Whether "Later" can still add something */
    canLater: !!current && q.mode !== 'arrive' && !current.ended && current.first.some((p) => p.journey.rides > 0),
    later,
  }
}

// ---- The journey being looked at (the details page reads it; gone after a reload)

let selected: PlannedJourney | null = null
export const selectJourney = (p: PlannedJourney | null) => (selected = p)
export const selectedJourney = () => selected

// ---- What the screens say about a journey

export const minutes = (seconds: number) => Math.max(0, Math.round(seconds / 60))
/** The leg a hurry journey asks the most of, with the stop to be at */
export function hurryLeg(j: Journey): { stop: string; needMin: number; kmh: number; gainMin: number | null; ifMissed: number | null } | null {
  let best: (WalkLeg & { connection: Connection }) | null = null
  for (const l of j.legs) if (l.kind === 'walk' && l.connection?.hurry && (!best || l.connection.hurry.needS > best.connection.hurry!.needS)) best = l as WalkLeg & { connection: Connection }
  if (!best) return null
  const h = best.connection.hurry!
  return { stop: best.to.name ?? '', needMin: Math.max(1, Math.ceil(h.needS / 60)), kmh: h.kmh, gainMin: j.hurry?.gainS == null ? null : minutes(j.hurry.gainS), ifMissed: best.connection.ifMissedArrival }
}
/** A ride's line as badges want it (the text colour comes from the route table) */
export function rideRoute(r: RideLeg) {
  const meta = scheduleEngine()?.book.meta.get(r.routeId)
  return { routeId: r.lineId, shortName: r.line, color: meta?.color ?? r.color ?? '', textColor: meta?.textColor ?? '', type: meta?.type ?? null }
}
/** Seconds late (positive) or early enough to colour a time; 0 when within a minute or nothing live is known */
export const shownDelay = (r: RideLeg | undefined) => (r && Math.abs(r.delayS) >= 60 ? r.delayS : 0)
