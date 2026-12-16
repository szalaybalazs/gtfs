import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { storage } from '../platform'
import { realtimeNow } from '../schedule/realtime'
import { useSchedule } from '../schedule/store'
import { useStopsSnapshot } from '../stopsSnapshot'
import { restFrom, restKey, withRest } from './journeyMode'
import { listed, updatedJourney } from './live'
import type { PlanDelays } from './network'
import { planJourneys, type Journey, type RideLeg } from './plan'
import { useWalkKmh } from './places'
import { endsOf, listOf, liveFor, moreJourneys, network, stopsOf, type Found, type Live, type PlannedJourney, type Point } from './usePlanner'

/**
 * The journey that was started (web and Android): one at a time, kept on the device so that it survives a restart, with the
 * times it last had (the feed forgets a vehicle's past stops). Its rules are in journeyMode.ts.
 */
export type ActiveJourney = { planned: PlannedJourney; /** where it goes: for planning the rest again */ to: Point; startedAt: number }

const KEY = 'active-journey-v1'
/** Over this long after the arrival */
export const OVER_MS = 10 * 60_000
let active: ActiveJourney | null | undefined
let latest: Journey | null = null
let sheet = false
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

const arrives = (a: ActiveJourney) => a.planned.baseMs + (latest ?? a.planned.journey).arrival * 1000
function read(): ActiveJourney | null {
  try {
    const a = JSON.parse(storage.getItem(KEY) ?? 'null') as ActiveJourney | null
    if (a && Array.isArray(a.planned?.journey?.legs) && Number.isFinite(a.planned.baseMs) && arrives(a) + OVER_MS > Date.now()) return a
  } catch {
    // Unreadable: none
  }
  return null
}
function write(a: ActiveJourney | null) {
  try {
    if (a) storage.setItem(KEY, JSON.stringify(latest ? { ...a, planned: { ...a.planned, journey: latest } } : a))
    else storage.removeItem(KEY)
  } catch {
    // Storage unavailable: kept for this visit only
  }
}
function put(a: ActiveJourney | null) {
  active = a
  latest = null
  write(a)
  listeners.forEach((l) => l())
}

export const activeJourney = () => (active === undefined ? (active = read()) : active)
export const useActiveJourney = () => useSyncExternalStore(subscribe, activeJourney, activeJourney)
export const startJourney = (planned: PlannedJourney, to: Point) => put({ planned, to, startedAt: Date.now() })
export function endJourney() {
  sheet = false
  put(null)
}
/** Another way on from a change; the destination stays */
export const changeJourney = (planned: PlannedJourney) => {
  const a = activeJourney()
  if (a) put({ ...a, planned })
}
/** The journey as it now stands: what a restart goes on from */
export function keepProgress(of: PlannedJourney, journey: Journey) {
  if (active?.planned !== of || latest === journey) return
  latest = journey
  write(active)
}
/** A look from outside the screen (Android's notification, in the background): the newest times, laid over the last ones */
export async function lookAtActive(walkKmh: number): Promise<{ baseMs: number; journey: Journey } | null> {
  const a = activeJourney()
  if (!a) return null
  const now = () => latest ?? a.planned.journey
  const stops = stopsOf([{ ...a.planned, journey: now() }])
  await realtimeNow(stops).pending
  if (active !== a) return null
  keepProgress(a.planned, updatedJourney(now(), a.planned.baseMs, walkKmh, realtimeNow(stops, false).rt))
  return { baseMs: a.planned.baseMs, journey: now() }
}

/** Whether the whole journey is open over the page (the bar slid up) */
export const useJourneySheet = () => useSyncExternalStore(subscribe, () => sheet, () => sheet)
export function openJourneySheet(open: boolean) {
  sheet = open && !!activeJourney()
  listeners.forEach((l) => l())
}

const compact = (date: string) => date.replace(/-/g, '')
/** The same delays, with one vehicle gone: you missed it */
function without(live: Live, ride: RideLeg): PlanDelays {
  return {
    of: (tripId, date) => (tripId === ride.tripId && compact(date) === compact(ride.serviceDate) ? null : live?.of(tripId, date)),
    routes: live && !live.routes ? null : new Set([...(live?.routes ?? []), ride.routeId]),
    days: new Map(),
  }
}

/** Fewer ways on than this: later departures are looked for too */
const AT_LEAST = 3

/**
 * Other ways on from the ride at `at` (see journeyMode.ts `restFrom`), each with the whole journey it would make. Planned at
 * once with the times known, again when the real times of the stops it found have come.
 */
export function useRest(a: ActiveJourney, journey: Journey, at: number, missed: boolean): { status: 'loading' | 'done'; list: { rest: PlannedJourney; whole: PlannedJourney }[] } {
  const walkKmh = useWalkKmh()
  const { version } = useSchedule()
  const { stations } = useStopsSnapshot()
  const [list, setList] = useState<{ rest: PlannedJourney; whole: PlannedJourney }[] | null>(null)
  const j = useRef(journey)
  j.current = journey
  useEffect(() => {
    let on = true
    const plan = (held: Live, stops: string[]) => {
      const net = network(stations)
      const ride = j.current.legs[at]
      if (!net || ride?.kind !== 'ride') return null
      const { baseMs } = a.planned
      const { from, departAt } = restFrom(j.current, baseMs, at, missed, Date.now())
      const live = liveFor(stops, [{ ...a.planned, journey: j.current }], held)
      const delays = missed ? without(live, ride) : live
      const first = listOf(planJourneys(net.net, net.book, { ...endsOf(net.net, from, a.to, walkKmh), departAt, delays }))
      let found: Found = { key: '', at: departAt, first, extra: [], later: null, ended: false }
      // (the way it already goes may be among them, and isn't listed)
      for (let n = 0; n <= AT_LEAST && !found.ended && found.first.length + found.extra.length <= AT_LEAST; n++)
        found = moreJourneys(net, { from, to: a.to, mode: 'depart', at: departAt, walkKmh, active: true }, found, delays)
      const same = restKey(j.current, at)
      const all = listed([...found.first, ...found.extra], walkKmh, live ? realtimeNow(stops, false).rt : null, departAt).filter((p) => p.key !== same)
      setList(all.map((rest) => ({ rest, whole: withRest(j.current, baseMs, at, missed, rest) })))
      return { live, stops: [...new Set([...stops, ...stopsOf(all)])].sort() }
    }
    const id = setTimeout(() => {
      const got = plan(null, stopsOf([{ ...a.planned, journey: j.current }]))
      if (got) void realtimeNow(got.stops).pending?.then(() => on && plan(got.live, got.stops))
    }, 0)
    return () => {
      on = false
      clearTimeout(id)
    }
  }, [a, at, missed, walkKmh, stations, version])
  return { status: list ? 'done' : 'loading', list: list ?? [] }
}
