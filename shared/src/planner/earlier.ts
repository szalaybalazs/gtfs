import type { Realtime, RouteBook } from '../schedule/engine'
import { restFrom, withRest } from './journeyMode'
import { otherRides } from './live'
import type { Network } from './network'
import { DEFAULT_SETTINGS, planJourneys, type Journey, type PlanQuery, type RideLeg } from './plan'

/**
 * The vehicles before the one a started journey waits for (T-71): those that have left, for when you got on one of them, and
 * those still to leave sooner than the one chosen. Each goes on from where it is left with a plan of its own: a plan from the
 * stop would skip a vehicle that a later one makes up for, and that may be the one you are on. Mirrored by iOS
 * (Models/Planner/JourneyEarlier.swift).
 */

/** How long ago a vehicle may have left, how many are named of each kind, and how many ways off it are tried */
const BACK_MS = 20 * 60_000, EACH = 4, WAYS = 4

export type Earlier = { /** from the change on, as a plan from its stop would be; seconds count from `baseMs` */ rest: Journey; left: boolean }

/** `firsts`: the first rides of the plans at hand, for the stops worth going to; `to`: what a plan to the destination is asked with */
export function earlierRides(net: Network, book: RouteBook, j: Journey, baseMs: number, at: number, now: number, firsts: RideLeg[], to: Omit<PlanQuery, 'departAt' | 'from' | 'fromStops' | 'walks'>, rt: Realtime): Earlier[] {
  const ride = j.legs[at]
  if (ride?.kind !== 'ride') return []
  const { there, departAt } = restFrom(j, baseMs, at, now)
  const station = (id: string) => net.station[net.data.stopNumber.get(id) ?? -1]
  const ways = new Map<string, RideLeg>()
  for (const r of [ride, ...firsts]) {
    const key = `${station(r.to.stopId)}`
    if (ways.size < WAYS && !ways.has(key) && station(r.from.stopId) === station(ride.from.stopId)) ways.set(key, r)
  }
  const id = (r: RideLeg) => `${r.tripId}|${r.serviceDate}`
  /** Per vehicle: where it can be left */
  const found = new Map<string, RideLeg[]>()
  for (const way of ways.values())
    // (its own vehicle counts too, but not the one the journey has)
    for (const r of otherRides(net, book, { ...way, tripId: '' }, baseMs, now - BACK_MS, Math.max(now, departAt), rt)) {
      const leaves = baseMs + r.dep * 1000
      // (one that has left counts even if the rides before would have come too late for it: you may have got there otherwise)
      if (id(r) !== id(ride) && (leaves <= now || (leaves >= there && r.dep < ride.dep))) found.set(id(r), [...(found.get(id(r)) ?? []), r])
    }
  const all = [...found.values()].sort((a, b) => a[0].dep - b[0].dep || (a[0].tripId < b[0].tripId ? -1 : a[0].tripId > b[0].tripId ? 1 : 0))
  const left = (r: RideLeg) => baseMs + r.dep * 1000 <= now
  const out: Earlier[] = []
  // Of those that left the last ones, of those still to leave the next ones
  for (const list of [all.filter((l) => left(l[0])).slice(-EACH), all.filter((l) => !left(l[0])).slice(0, EACH)])
    for (const rides of list) {
      let best: Journey | null = null
      for (const r of rides) {
        const rest = onwardWith(net, book, r, baseMs, now, to)
        if (rest && (!best || rest.arrival < best.arrival || (rest.arrival === best.arrival && rest.rides < best.rides))) best = rest
      }
      // (one that would be there by now is no journey to go on with)
      if (best && baseMs + best.arrival * 1000 > now) out.push({ rest: best, left: left(rides[0]) })
    }
  return out
}

/** On this vehicle, and from where it is left the soonest way on */
function onwardWith(net: Network, book: RouteBook, r: RideLeg, baseMs: number, now: number, to: Omit<PlanQuery, 'departAt' | 'from' | 'fromStops' | 'walks'>): Journey | null {
  const S = DEFAULT_SETTINGS
  const still = { distanceM: 0, durationS: 0, stationS: 0, minS: 0, fromExit: null, toExit: null }
  const start = r.dep - S.slackS
  const on: Journey = {
    kind: 'safe', labels: [], departure: start, arrival: r.arr, rides: 1, walkM: 0, walkS: 0, effortS: 0, fragile: 0, hurry: null,
    legs: [
      { kind: 'walk', role: 'access', from: r.from, to: r.from, ...still, start, connection: { availableS: S.slackS, marginS: S.slackS, hurry: null, fragile: false, missed: false, ifMissedArrival: null } },
      r,
    ],
  }
  const off = { kind: 'walk' as const, from: r.to, to: r.to, ...still, start: r.arr, connection: null }
  if (to.toStops?.has(r.to.stopId)) return { ...on, legs: [...on.legs, { ...off, role: 'egress' }] }
  const plan = planJourneys(net, book, { ...to, from: r.to, fromStops: new Set([r.to.stopId]), departAt: baseMs + r.arr * 1000, settings: { ...to.settings, alternatives: false } })
  const next = plan.journeys.filter((p) => !p.legs.some((l) => l.kind === 'ride' && l.tripId === r.tripId)).sort((a, b) => a.arrival - b.arrival || a.rides - b.rides)[0]
  if (!next) return null
  const shift = (plan.baseMs - baseMs) / 1000, walk = next.legs[0]
  if (!next.rides && walk.kind === 'walk')
    return { ...on, arrival: r.arr + walk.durationS, walkM: walk.distanceM, walkS: walk.durationS, legs: [...on.legs, { ...walk, role: 'egress', start: r.arr }] }
  const whole = withRest({ ...on, legs: [...on.legs, { ...off, role: 'transfer' }, r] }, baseMs, 3, { journey: next, baseMs: plan.baseMs }, now).journey
  return { ...whole, arrival: next.arrival + shift }
}
