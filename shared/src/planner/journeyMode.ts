import type { TFunction } from '../i18n'
import { missesChange } from './live'
import { DEFAULT_SETTINGS, journeyKey, leastS, type Connection, type Journey, type Leg, type RideLeg, type WalkLeg } from './plan'
import { clock } from './text'
import { linePhrase, minutes, stopPhrase, type PlannedJourney } from './usePlanner'

/**
 * Journey mode's rules (T-71; no state, no DOM): where you are in a started journey by the clock and the live times, what is
 * wrong further on, and putting another way on in the place of the rest. The app can't tell whether you really are on a
 * vehicle: it goes by the plan until the rest is swapped.
 */

export type Trouble = { kind: 'cancelled' | 'missed' | 'risky'; /** the ride's place in the legs */ at: number; ride: RideLeg; /** once per change of state: what a warning is sent for */ id: string }
export type JourneyStep =
  /** not yet time to go */
  | { kind: 'leave'; at: number; ride: RideLeg | null; until: number }
  /** on the way to a vehicle or waiting for it: until it leaves */
  | { kind: 'board'; at: number; ride: RideLeg; walk: WalkLeg | null; until: number }
  /** on it: until you get off; `next`: the vehicle after it */
  | { kind: 'ride'; at: number; ride: RideLeg; next: RideLeg | null; until: number }
  /** the last walk */
  | { kind: 'walk'; until: number }
  | { kind: 'there' }

const rideAt = (j: Journey, i: number) => (j.legs[i]?.kind === 'ride' ? (j.legs[i] as RideLeg) : null)
const walkBefore = (j: Journey, i: number) => (j.legs[i - 1]?.kind === 'walk' ? (j.legs[i - 1] as WalkLeg) : null)

function troubleAt(j: Journey, i: number): Trouble | null {
  const ride = rideAt(j, i), walk = walkBefore(j, i)
  // (caught against the odds: you are on it, whatever the times or the feed say)
  if (!ride || ride.caught) return null
  const of = (kind: Trouble['kind']): Trouble => ({ kind, at: i, ride, id: `${kind}|${ride.tripId}|${ride.serviceDate}` })
  if (ride.cancelled) return of('cancelled')
  if (walk && missesChange(walk)) return of('missed')
  return walk?.role === 'transfer' && (walk.connection?.fragile || walk.connection?.hurry) ? of('risky') : null
}

/** Where you are (`now`: ms). A vehicle that is cancelled or that you can't have caught is never ridden: it waits for another choice */
export function journeyStep(j: Journey, baseMs: number, now: number): { step: JourneyStep; trouble: Trouble | null } {
  const s = (now - baseMs) / 1000
  let trouble: Trouble | null = null
  let step: JourneyStep | null = null
  // On a vehicle you said you caught, those before it are behind you, even where the feed still has one on its way
  const caught = j.legs.findLastIndex((l) => l.kind === 'ride' && l.caught)
  for (let i = Math.max(0, caught); i < j.legs.length; i++) {
    const ride = rideAt(j, i)
    if (!ride) continue
    const wrong = troubleAt(j, i)
    const lost = wrong?.kind === 'cancelled' || wrong?.kind === 'missed'
    if (!step) {
      if (s >= ride.arr && !lost) continue
      const next = j.legs.slice(i + 1).find((l): l is RideLeg => l.kind === 'ride') ?? null
      if ((s >= ride.dep || ride.caught) && !lost) {
        step = { kind: 'ride', at: i, ride, next, until: ride.arr }
        continue
      }
      const first = !j.legs.slice(0, i).some((l) => l.kind === 'ride')
      step = first && s < j.departure ? { kind: 'leave', at: i, ride, until: j.departure } : { kind: 'board', at: i, ride, walk: walkBefore(j, i), until: ride.dep }
    }
    // The first thing wrong from here on; a vehicle that won't be there goes before a change that is only tight
    if (wrong && (!trouble || (trouble.kind === 'risky' && lost))) trouble = wrong
  }
  if (!step) step = !j.rides && s < j.departure ? { kind: 'leave', at: 0, ride: null, until: j.departure } : s < j.arrival ? { kind: 'walk', until: j.arrival } : { kind: 'there' }
  return { step, trouble }
}

/** The bar's two lines: what to do and by when; where, or what is wrong */
export function stepText(t: TFunction, j: Journey, baseMs: number, { step, trouble }: ReturnType<typeof journeyStep>, now: number): { title: string; detail: string; /** what is wrong, when `detail` says that */ tone: 'late' | 'risky' | null } {
  const left = step.kind === 'there' ? 0 : Math.floor((step.until - (now - baseMs) / 1000) / 60)
  const at = (s: number) => clock(baseMs, s)
  const to = j.legs[j.legs.length - 1]?.to.name ?? t('plan.destination')
  let title = '', detail = ''
  if (step.kind === 'leave') {
    title = left <= 0 ? t('plan.leaveNow') : t('plan.leaveIn', { n: left })
    detail = step.ride ? `${at(step.ride.dep)} · ${step.ride.from.name}` : to
  } else if (step.kind === 'board') {
    title = left < 0 ? t('journey.left') : left === 0 ? t('journey.departsNow') : t('journey.departsIn', { n: left })
    const walk = step.walk && step.walk.durationS >= 60 ? `${t('plan.walkMin', { n: minutes(step.walk.durationS) })} · ` : ''
    detail = `${walk}${step.ride.from.name}`
  } else if (step.kind === 'ride') {
    title = left <= 0 ? t('journey.offNow') : t('journey.offIn', { n: left })
    detail = step.next ? `${step.ride.to.name} · ${t('journey.then', { line: step.next.line, time: at(step.next.dep) })}` : step.ride.to.name
  } else {
    title = step.kind === 'there' ? t('journey.there') : t('journey.walkLeft', { n: Math.max(1, left) })
    detail = to
  }
  // A tight change is said once you are on your way to it: before that, where to board matters more
  const say = trouble && (trouble.kind !== 'risky' || step.kind === 'ride' || (step.kind === 'board' && step.at === trouble.at))
  return say ? { title, detail: troubleText(t, trouble), tone: trouble.kind === 'risky' ? 'risky' : 'late' } : { title, detail, tone: null }
}

/** `chip`: the state's own word stands beside it, so a risky change doesn't say it again (Hungarian) */
export function troubleText(t: TFunction, { kind, ride }: Trouble, chip = false) {
  const stop = stopPhrase(t.locale, ride.from.name, 'at')
  return kind === 'cancelled' ? t('journey.cancelled', { line: ride.line }) : kind === 'missed' ? t('journey.missed', { line: linePhrase(t.locale, ride.line), stop }) : t(chip ? 'plan.changeAt' : 'plan.riskyAt', { stop })
}

/** "I caught it" makes sense from this long before the vehicle leaves: the warning can come long before */
const CATCH_MS = 60_000
/** Whether the vehicle this is about may have been caught after all (T-83) */
export const canCatch = (trouble: Trouble | null, baseMs: number, now: number) => trouble?.kind === 'missed' && now >= baseMs + trouble.ride.dep * 1000 - CATCH_MS

/**
 * The journey with you on the ride at `at`, which its times called missed (T-83): it is marked, the walks up to it have no
 * connection left to miss, and you arrive with it again. Live times keep it so. Swapping the ride away drops the mark.
 */
export function caughtRide(j: Journey, at: number): Journey {
  const legs = j.legs.map((l, i): Leg => (i === at && l.kind === 'ride' ? { ...l, caught: true } : i < at && l.kind === 'walk' && (i === at - 1 || l.connection?.missed) ? { ...l, connection: null } : l))
  const last = legs[legs.length - 1], ride = legs.findLast((l): l is RideLeg => l.kind === 'ride')
  let arrival = !ride ? j.arrival : ride.arr + (last.kind === 'walk' ? last.durationS : 0)
  // (a change further on may be missed still)
  for (const l of legs) if (l.kind === 'walk' && l.connection?.missed) arrival = Math.max(arrival, l.connection.ifMissedArrival ?? 0)
  return { ...j, arrival, legs }
}

/** Whether the rest can be swapped from the ride at `at` on: from the one you are on or wait for */
export function canSwap(j: Journey, baseMs: number, at: number, now: number): boolean {
  const { step } = journeyStep(j, baseMs, now)
  return !!rideAt(j, at) && (step.kind === 'board' || step.kind === 'ride' || step.kind === 'leave') && at >= step.at
}

/**
 * Where the rest is planned from: the ride's stop, when it leaves, or now once it has left (`gone`: it can't be taken any more).
 * Never before you can be there (`there`)
 */
export function restFrom(j: Journey, baseMs: number, at: number, now: number): { from: { lat: number; lon: number; name?: string; stopId?: string }; departAt: number; there: number; gone: boolean } {
  const ride = rideAt(j, at)!, prev = rideAt(j, at - 2)
  const leaves = baseMs + ride.dep * 1000
  // (before the first vehicle: setting off now, or on the way since you were to leave)
  const there = (prev ? baseMs + prev.arr * 1000 : Math.min(now, baseMs + j.departure * 1000)) + (walkBefore(j, at)?.durationS ?? 0) * 1000
  return { from: ride.from, departAt: Math.max(now, leaves, prev ? there : 0), there, gone: leaves <= now }
}

/** What a walk leaves of the time before its vehicle, for this walk and this time, as `updatedJourney` (live.ts) has it */
function connect(w: WalkLeg, dep: number, change: boolean, ifMissedArrival: number | null): Connection {
  const S = DEFAULT_SETTINGS
  const availableS = dep - w.start, marginS = availableS - w.durationS
  const needS = change && !w.distanceM && !w.stationS && !w.minS ? 0 : Math.max(0, w.durationS + S.slackS - availableS)
  const own = w.distanceM && w.durationS > w.stationS ? (w.distanceM * 3.6) / (w.durationS - w.stationS) : S.walkKmh
  const kmh = needS && availableS - w.stationS > S.hurrySlackS ? Math.max(own, (w.distanceM * 3.6) / (availableS - w.stationS - S.hurrySlackS)) : own
  return { availableS, marginS, hurry: needS ? { needS, kmh: Math.round(kmh * 10) / 10 } : null, fragile: change && !needS && marginS < S.fragileMarginS, missed: availableS < leastS(w), ifMissedArrival }
}

/** The journey with everything from the ride at `at` on replaced by `rest` (planned from `restFrom`, or earlier.ts); seconds count from `baseMs` */
export function withRest(j: Journey, baseMs: number, at: number, rest: Pick<PlannedJourney, 'journey' | 'baseMs'>, now: number): PlannedJourney {
  const shift = (rest.baseMs - baseMs) / 1000
  const later = (s: number | null) => (s == null ? null : s + shift)
  const moved = rest.journey.legs.map((l): Leg =>
    l.kind === 'ride'
      ? { ...l, dep: l.dep + shift, arr: l.arr + shift }
      : { ...l, start: l.start + shift, connection: l.connection && { ...l.connection, ifMissedArrival: later(l.connection.ifMissedArrival) } },
  )
  const old = walkBefore(j, at), prev = rideAt(j, at - 2)
  // On a vehicle that left before the ride to it came in, or before you could have walked over even hurrying: you got there some
  // other way, and the journey starts at its stop
  const on = moved.find((l) => l.kind === 'ride')
  if (prev && on && on.dep < prev.arr + (old ? leastS(old) : 0)) {
    const journey: Journey = { ...rest.journey, labels: [], departure: rest.journey.departure + shift, arrival: rest.journey.arrival + shift, legs: moved }
    return { key: journeyKey(journey), baseMs, journey }
  }
  const head = j.legs.slice(0, old ? at - 1 : at)
  const first = moved[0], ride = moved[1]
  let departure = j.departure
  if (old && first?.kind === 'walk' && first.role === 'access' && ride?.kind === 'ride') {
    // Still at the start: a later vehicle lets you leave later
    if (!prev && (now - baseMs) / 1000 < departure) departure = Math.max(departure, first.start - old.durationS)
    // The walk to the stop, and on from there
    const walk: WalkLeg = {
      ...first,
      role: old.role,
      from: old.from,
      fromExit: old.fromExit,
      toExit: first.distanceM ? first.toExit : old.toExit,
      start: prev ? prev.arr : Math.max(old.start, departure),
      distanceM: old.distanceM + first.distanceM,
      durationS: old.durationS + first.durationS,
      stationS: old.stationS + first.stationS,
      minS: first.distanceM ? 0 : old.minS,
    }
    // A sooner vehicle: you leave sooner too, or left sooner if you are on it
    const soonest = ride.dep - walk.durationS - DEFAULT_SETTINGS.slackS, s = (now - baseMs) / 1000
    if (!prev && ride.dep < (rideAt(j, at)?.dep ?? 0) && soonest < walk.start) departure = walk.start = ride.dep <= s ? soonest : Math.max(soonest, Math.min(walk.start, s))
    // (the rest was planned from the old vehicle's time: whether you have to hurry is another matter from when you are really there)
    walk.connection = connect(walk, ride.dep, !!prev, first.connection?.ifMissedArrival ?? null)
    moved[0] = walk
  } else if (old && first?.kind === 'walk') head.push({ ...old, connection: null })
  const legs = [...head, ...moved]
  const walks = legs.filter((l): l is WalkLeg => l.kind === 'walk')
  const r = rest.journey, effortS = walks.reduce((n, l) => n + (l.connection?.hurry?.needS ?? 0), 0)
  const journey: Journey = {
    ...r,
    kind: effortS ? 'hurry' : 'safe',
    labels: [],
    departure,
    arrival: r.arrival + shift,
    rides: legs.length - walks.length,
    walkM: walks.reduce((n, l) => n + l.distanceM, 0),
    walkS: walks.reduce((n, l) => n + l.durationS, 0),
    fragile: walks.filter((l) => l.connection?.fragile).length,
    effortS,
    hurry: effortS && r.hurry ? { ...r.hurry, safeArrival: later(r.hurry.safeArrival) } : null,
    legs,
  }
  return { key: journeyKey(journey), baseMs, journey }
}

/** A stop as a place on the map, whatever the feed calls its platforms: "Astoria M" and "Budapest, Astoria (Múzeum körút)" are Astoria */
const placeName = (name: string) => name.replace(/^Budapest,\s*/i, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+(M\+H|M|H|HÉV)$/u, '').trim().toLocaleLowerCase('hu')

/** Where a journey gets on and off, ride by ride, whichever lines it takes: two journeys with one path are the same way on the map */
export const pathKey = (j: Journey) => j.legs.flatMap((l) => (l.kind === 'ride' ? [`${placeName(l.from.name)}>${placeName(l.to.name)}`] : [])).join('|') || 'walk'

/** The most ways on listed, and how many when they all go one way */
export const WAYS_MAX = 3
export const WAYS_ONE_PATH = 2

/**
 * The ways on worth choosing between (owner, 2026-12-18): one per path, the first of each, WAYS_MAX at most. A later
 * departure the same way isn't another way. Only when there is one path are WAYS_ONE_PATH of its departures listed.
 */
export function distinctWays<T>(list: T[], journey: (t: T) => Journey): T[] {
  const paths = new Set<string>()
  const firsts = list.filter((t) => {
    const k = pathKey(journey(t))
    if (paths.has(k)) return false
    paths.add(k)
    return true
  })
  return firsts.length > 1 ? firsts.slice(0, WAYS_MAX) : list.slice(0, WAYS_ONE_PATH)
}

/** What the journey does now from the ride at `at` on, as a journey of its own: shown crossed out above the other ways */
export function restNow(j: Journey, at: number): Journey | null {
  const ride = j.legs[at]
  if (ride?.kind !== 'ride') return null
  const legs = j.legs.slice(at)
  const walks = legs.filter((l) => l.kind === 'walk')
  return { ...j, kind: 'safe', labels: [], hurry: null, effortS: 0, fragile: 0, departure: ride.dep, rides: legs.length - walks.length, walkS: walks.reduce((n, w) => n + (w.kind === 'walk' ? w.durationS : 0), 0), legs }
}

/** The rides from `at` on, as a key to leave out the way the journey already goes */
export const restKey = (j: Journey, at: number) => journeyKey({ ...j, legs: j.legs.slice(at) })
