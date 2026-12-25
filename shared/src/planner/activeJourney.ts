import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { storage } from '../platform'
import { KEEP_MS, realtimeNow } from '../schedule/realtime'
import { useSchedule } from '../schedule/store'
import { inSlices } from '../slices'
import { useStopsSnapshot } from '../stopsSnapshot'
import { EARLIER_PAGE, earlierRides } from './earlier'
import { caughtRide, distinctWays, restFrom, restKey, withRest } from './journeyMode'
import { listed, updatedJourney } from './live'
import type { PlanDelays } from './network'
import { journeyKey, planSteps, type Journey, type RideLeg } from './plan'
import { useWalkKmh } from './places'
import { endsOf, listOf, liveFor, moreSteps, networkSoon, stopsOf, type Found, type Live, type PlannedJourney, type Point } from './usePlanner'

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
/** Whether this journey is the one under way */
export const isStarted = (a: ActiveJourney | null, j: Journey) => !!a && journeyKey(a.planned.journey) === journeyKey(j)
export const startJourney = (planned: PlannedJourney, to: Point) => put({ planned, to, startedAt: Date.now() })
export function endJourney() {
  put(null)
}
/** Another way on from a change; the destination stays */
export const changeJourney = (planned: PlannedJourney) => {
  const a = activeJourney()
  if (a) put({ ...a, planned })
}
/** You are on this vehicle although its change was called missed (T-83) */
export function catchRide(ride: RideLeg) {
  const a = activeJourney()
  if (!a) return
  const j = latest ?? a.planned.journey
  const at = j.legs.findIndex((l) => l.kind === 'ride' && l.tripId === ride.tripId && l.serviceDate === ride.serviceDate && l.from.stopId === ride.from.stopId)
  if (at >= 0) put({ ...a, planned: { ...a.planned, journey: caughtRide(j, at) } })
}
/** The journey as it now stands: what a restart goes on from */
export function keepProgress(of: PlannedJourney, journey: Journey) {
  if (active?.planned !== of || latest === journey) return
  latest = journey
  write(active)
}
/** The started journey as it was last known */
export const journeyNow = () => latest ?? active?.planned.journey ?? null
/** A look from outside the screen (Android's notification, in the background): the newest times, laid over the last ones */
export async function lookAtActive(walkKmh: number): Promise<{ baseMs: number; journey: Journey } | null> {
  const a = activeJourney()
  if (!a) return null
  const now = () => latest ?? a.planned.journey
  const stops = stopsOf([{ ...a.planned, journey: now() }])
  await realtimeNow(stops, 'now').pending
  if (active !== a) return null
  keepProgress(a.planned, updatedJourney(now(), a.planned.baseMs, walkKmh, realtimeNow(stops, false, KEEP_MS).rt))
  return { baseMs: a.planned.baseMs, journey: now() }
}

const compact = (date: string) => date.replace(/-/g, '')
/** The same delays, with one vehicle gone: it has left */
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
export function useRest(a: ActiveJourney, journey: Journey, at: number): { status: 'loading' | 'done'; list: { rest: PlannedJourney; whole: PlannedJourney }[] } {
  const walkKmh = useWalkKmh()
  const { version } = useSchedule()
  const { stations } = useStopsSnapshot()
  const [list, setList] = useState<{ rest: PlannedJourney; whole: PlannedJourney }[] | null>(null)
  const j = useRef(journey)
  j.current = journey
  useEffect(() => {
    let on = true
    const plan = async (held: Live, stops: string[]) => {
      const net = await networkSoon(stations)
      const ride = j.current.legs[at]
      if (!on || !net || ride?.kind !== 'ride') return null
      const { baseMs } = a.planned
      const { from, departAt, gone } = restFrom(j.current, baseMs, at, Date.now())
      const live = liveFor(stops, [{ ...a.planned, journey: j.current }], held)
      const delays = gone ? without(live, ride) : live
      const plans = await inSlices(planSteps(net.net, net.book, { ...endsOf(net.net, from, a.to, walkKmh), departAt, delays }), () => on)
      if (!plans) return null
      const first = listOf(plans)
      let found: Found = { key: '', at: departAt, first, extra: [], later: null, ended: false }
      // (the way it already goes may be among them, and isn't listed)
      for (let n = 0; n <= AT_LEAST && !found.ended && found.first.length + found.extra.length <= AT_LEAST; n++) {
        const more: Found | null = await inSlices(moreSteps(net, { from, to: a.to, mode: 'depart', at: departAt, walkKmh, active: true }, found, delays), () => on)
        if (!more) return null
        found = more
      }
      const same = restKey(j.current, at)
      const all = listed([...found.first, ...found.extra], walkKmh, live ? realtimeNow(stops, false).rt : null, departAt).filter((p) => p.key !== same)
      setList(distinctWays(all, (p) => p.journey).map((rest) => ({ rest, whole: withRest(j.current, baseMs, at, rest, Date.now()) })))
      return { live, stops: [...new Set([...stops, ...stopsOf(all)])].sort() }
    }
    const id = setTimeout(() => {
      void plan(null, stopsOf([{ ...a.planned, journey: j.current }])).then((got) => {
        if (got) void realtimeNow(got.stops).pending?.then(() => void (on && plan(got.live, got.stops)))
      })
    }, 0)
    return () => {
      on = false
      clearTimeout(id)
    }
  }, [a, at, walkKmh, stations, version])
  return { status: list ? 'done' : 'loading', list: list ?? [] }
}

export type Way = { rest: PlannedJourney; whole: PlannedJourney }
/**
 * The vehicles before the one at `at` (earlier.ts), counted back from it, `pages` times a few (0: not asked for): those that
 * have left, and those that haven't yet; `more`: there are sooner ones. `others`: the ways on already listed, for where else
 * is worth going.
 */
export type EarlierWays = { left: Way[]; ahead: Way[]; more: boolean }
export function useEarlier(a: ActiveJourney, journey: Journey, at: number, others: Way[], pages: number): EarlierWays | null {
  const walkKmh = useWalkKmh()
  const { version } = useSchedule()
  const { stations } = useStopsSnapshot()
  const [found, setFound] = useState<EarlierWays | null>(null)
  const now = useRef({ journey, others })
  now.current = { journey, others }
  useEffect(() => {
    if (!pages) return
    let here = true
    const look = async (stops: string[]) => {
      const net = await networkSoon(stations)
      const { journey: j, others } = now.current, ride = j.legs[at]
      if (!here || !net || ride?.kind !== 'ride') return []
      const { baseMs } = a.planned, t = Date.now()
      const live = liveFor(stops, [a.planned, ...others.map((o) => o.rest)], null)
      const { to, settings, toStops } = endsOf(net.net, ride.from, a.to, walkKmh)
      // (what was best a while ago may go another way than what is best now)
      const plans = await inSlices(planSteps(net.net, net.book, { ...endsOf(net.net, ride.from, a.to, walkKmh), departAt: t - 20 * 60_000, delays: live }), () => here)
      if (!plans) return []
      const then = listOf(plans)
      const firsts = [...others.map((o) => o.rest), ...then].flatMap((p) => p.journey.legs.find((l): l is RideLeg => l.kind === 'ride') ?? [])
      const { list, more } = earlierRides(net.net, net.book, j, baseMs, at, t, firsts, { to, settings, toStops, delays: live }, realtimeNow(stops, false).rt, pages * EARLIER_PAGE)
      const ways = (left: boolean) => list.filter((e) => e.left === left).map(({ rest }): Way => ({ rest: { key: journeyKey(rest), baseMs, journey: rest }, whole: withRest(j, baseMs, at, { journey: rest, baseMs }, t) }))
      const all = { left: ways(true), ahead: ways(false), more }
      setFound(all)
      return [...new Set([...stops, ...stopsOf([...all.left, ...all.ahead].map((w) => w.rest))])].sort()
    }
    const id = setTimeout(() => {
      void look(stopsOf([{ ...a.planned, journey: now.current.journey }])).then((stops) => {
        if (stops.length) void realtimeNow(stops).pending?.then(() => void (here && look(stops)))
      })
    }, 0)
    return () => {
      here = false
      clearTimeout(id)
    }
  }, [a, at, pages, walkKmh, stations, version])
  return found
}
