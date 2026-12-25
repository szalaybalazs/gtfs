// A followed trip as an ongoing notification (iOS: TripFollower.swift and its Live Activity). The notification itself is
// native (modules/trip-follow): it counts down, warns and ends without this code; here it gets its words and fresh times.
import { gql, TRIP_QUERY, type TripDetails } from '@gone/shared/api'
import { latestDelay } from '@gone/shared/delay'
import { hex } from '@gone/shared/geo'
import { getLocale, translate, type MessageKey } from '@gone/shared/i18n'
import { activeJourney, catchRide, journeyNow, lookAtActive } from '@gone/shared/planner/activeJourney'
import { canCatch, journeyStep, troubleText } from '@gone/shared/planner/journeyMode'
import type { Journey, RideLeg } from '@gone/shared/planner/plan'
import { walkKmhNow } from '@gone/shared/planner/places'
import { clock } from '@gone/shared/planner/text'
import { rideRoute, stopPhrase } from '@gone/shared/planner/usePlanner'
import { storage } from '@gone/shared/platform'
import { formatTime } from '@gone/shared/time'
import { realtimeStatus } from '@gone/shared/realtimeStatus'
import { requireOptionalNativeModule, type NativeModule } from 'expo'
import { useSyncExternalStore } from 'react'
import { PermissionsAndroid, Platform } from 'react-native'

type Trip = NonNullable<TripDetails['trip']>
/** `to`: the stop to get off at; the trip's last one unless chosen */
export type Followed = { tripId: string; serviceDate: string; from: string | null; to: string | null }

declare class Native extends NativeModule<{ refresh(): void; ended(): void; caught(): void }> {
  allowed(): boolean
  running(): boolean
  show(trip: Record<string, unknown>): void
  update(trip: Record<string, unknown>): void
  stop(): void
}
const native = requireOptionalNativeModule<Native>('TripFollow')

const KEY = 'followed-trip'
const listeners = new Set<() => void>()
let followed: Followed | null = null

function save(next: Followed | null) {
  followed = next
  if (next) storage.setItem(KEY, JSON.stringify(next))
  else storage.removeItem(KEY)
  listeners.forEach((l) => l())
}

/** As the app starts: goes on with a trip whose notification is still there */
export function restoreFollowed() {
  if (!native) return
  native.addListener('refresh', () => void (journeyShown ? lookAtJourney() : refresh()))
  native.addListener('caught', () => void caughtFromNotification())
  native.addListener('ended', () => {
    if (journeyShown) journeyShown = false
    else save(null)
  })
  try {
    journeyShown = !!activeJourney() && native.running() && !storage.getItem(KEY)
    // A journey whose notification is gone (the app was ended or installed again): it comes back with the app open
    journeyWaits = !!activeJourney() && !native.running() && !storage.getItem(KEY)
    const saved = JSON.parse(storage.getItem(KEY) ?? 'null') as Followed | null
    save(saved && native.running() ? saved : null)
  } catch {
    save(null)
  }
  void refresh()
}

/** Boarding and getting off, as indexes of the trip's stops; null when there is nothing to ride */
function ends(trip: Trip, f: Followed): [number, number] | null {
  const at = Math.max(0, trip.stops.findIndex((s) => s.stop.stopId === f.from))
  const off = f.to == null ? -1 : trip.stops.findLastIndex((s) => s.stop.stopId === f.to)
  const to = off < 0 ? trip.stops.length - 1 : off
  return to > at ? [at, to] : null
}

/** What the notification shows now; null when the trip is over for you */
function content(trip: Trip, f: Followed) {
  const range = ends(trip, f)
  if (!range) return null
  const [from, to] = range
  const t = (key: MessageKey, vars?: Record<string, string | number>) => translate(getLocale(), key, vars)
  const board = trip.stops[from]
  const alight = trip.stops[to]
  const boardAt = Date.parse(board.departure)
  const alightAt = Math.max(Date.parse(alight.arrival), boardAt + 1000)
  if (alightAt <= Date.now()) return null
  const name = (s: typeof board) => s.stop.name ?? s.stop.stopId
  const delay = latestDelay(trip.stops, Date.now())
  const minutes = Math.round(Math.abs(delay ?? 0) / 60)
  const times = `${formatTime(new Date(boardAt))} – ${formatTime(new Date(alightAt))} · ${t('common.towards', { to: trip.headsign ?? name(trip.stops.at(-1)!) })}`
  const status = delay == null ? t('trip.scheduled') : realtimeStatus(true, delay) === 'onTime' ? t('trip.onTime') : t(delay > 0 ? 'trip.late' : 'trip.early', { n: minutes })
  return {
    line: trip.route?.shortName ?? '',
    lineColor: hex(trip.route?.color, '#6b7280'),
    lineTextColor: hex(trip.route?.textColor, '#ffffff'),
    detail: `${status} · ${times}`,
    // Once these times are old: no word on how late it runs
    oldDetail: times,
    knownAt: Date.now(),
    boardAt,
    alightAt,
    // As it leaves the stop before yours (the two can have the same minute)
    warnAt: to - from > 1 ? Math.min(Date.parse(trip.stops[to - 1].departure), alightAt - 20_000) : 0,
    alightId: alight.stop.stopId,
    alight: name(alight),
    waiting: t('follow.leaves', { stop: name(board) }),
    riding: t('follow.getOff', { stop: name(alight) }),
    arrived: t('follow.there', { stop: stopPhrase(getLocale(), name(alight), 'to') }),
    warning: t('follow.next'),
    stop: t('follow.stop'),
    channel: t('follow.channel'),
    warningChannel: t('follow.warningChannel'),
    url: `budapestgone://trip/${encodeURIComponent(f.tripId)}?date=${f.serviceDate}${f.from ? `&from=${encodeURIComponent(f.from)}` : ''}${f.to ? `&to=${encodeURIComponent(f.to)}` : ''}`,
  }
}

/** It is followed from this long before it leaves: the phone stays awake for it */
const AHEAD_MS = 60 * 60_000
/** Whether there is anything to follow: a ride from that stop that leaves soon or is under way */
export function canFollow(trip: Trip, from: string | null, to: string | null) {
  const shown = content(trip, { tripId: trip.tripId, serviceDate: trip.serviceDate, from, to })
  return !!shown && shown.boardAt < Date.now() + AHEAD_MS
}

async function refresh() {
  const f = followed
  if (!f || !native) return
  try {
    const { trip } = await gql<TripDetails>(TRIP_QUERY, { id: f.tripId, serviceDate: f.serviceDate })
    if (trip && followed === f) push(trip)
  } catch {
    // No connection: the notification goes on with the times it has
  }
}

/** The trip's newest times onto the notification. A trip that is over ends there by itself. */
function push(trip: Trip) {
  const next = followed && content(trip, followed)
  if (next) native?.update(next)
}

export const tripFollow = {
  available: !!native,
  /** 'refused': notifications are switched off for the app */
  async start(trip: Trip, serviceDate: string, from: string | null, to: string | null): Promise<'ok' | 'refused' | 'over'> {
    if (!native) return 'over'
    if (Number(Platform.Version) >= 33) await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS')
    if (!native.allowed()) return 'refused'
    const f: Followed = { tripId: trip.tripId, serviceDate, from, to }
    const shown = content(trip, f)
    if (!shown) return 'over'
    // One notification: a trip followed now takes it over from the started journey
    journeyShown = false
    native.show(shown)
    save(f)
    return 'ok'
  },
  getOffAt(stopId: string, trip: Trip) {
    if (!followed) return
    save({ ...followed, to: stopId })
    push(trip)
  },
  stop() {
    native?.stop()
    save(null)
  },
}

/** The trip being followed, if any */
export const useFollowed = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => followed,
  )

// ---- The started journey (T-71): the same notification, one vehicle after the other

/** The notification is the started journey's, not a followed trip's */
let journeyShown = false
/** Started too early for a notification (AHEAD_MS): it comes when it is time, with the app open */
let journeyWaits = false
/** The vehicle it shows */
let journeyRide: string | null = null
const rideId = (r: RideLeg) => `${r.tripId}|${r.serviceDate}`
/** The last thing that went wrong and when it was warned about: sent once, and shown for this long */
let warned: { id: string; at: number } | null = null
const WARNED_MS = 90_000
/** The opened notification's rows */
const MAX_ROWS = 8

/**
 * The vehicle you are on or the next one to board; null: none left, or it is too early. A change that goes wrong uses the
 * native warning ("get off at the next stop"): due at once, for a "stop" of its own, so it sounds one time.
 */
function journeyContent(j: Journey, baseMs: number, now = Date.now()) {
  const { step, trouble } = journeyStep(j, baseMs, now)
  if (step.kind === 'walk' || step.kind === 'there' || !step.ride) return null
  const ride: RideLeg = step.ride
  const t = (key: MessageKey, vars?: Record<string, string | number>) => translate(getLocale(), key, vars)
  const tf = Object.assign(t, { locale: getLocale() }) as Parameters<typeof troubleText>[0]
  const boardAt = baseMs + ride.dep * 1000, alightAt = Math.max(baseMs + ride.arr * 1000, boardAt + 1000)
  if (boardAt - now > AHEAD_MS) return null
  const route = rideRoute(ride)
  const next = step.kind === 'ride' ? step.next : null
  const plan = [next && t('journey.then', { line: next.line, time: clock(baseMs, next.dep) }), t('plan.optionArrives', { time: clock(baseMs, j.arrival) })].filter(Boolean).join(' · ')
  const wrong = trouble && troubleText(tf, trouble)
  // About the last stop before yours (the plan has no times of the stops between)
  const offAt = ride.stopsBetween > 0 ? alightAt - Math.max(45_000, Math.min(120_000, (alightAt - boardAt) / (ride.stopsBetween + 1))) : 0
  // What is up front (iOS: JourneyActivity.swift): where it goes (BKK's "via ► destination": the destination only), then where to
  // get off; the line is the badge beside it
  // The rest of the way, a row per leg, from the vehicle it shows (and the walk to it), then arriving; the native side drops what is over
  type Row = { kind: 'ride' | 'walk' | 'more' | 'arrive'; line: string; lineColor: string; lineTextColor: string; text: string; time: string; endAt: number }
  const legs: Row[] = []
  j.legs.forEach((l, i) => {
    if (i < step.at - (step.kind === 'ride' ? 0 : 1)) return
    if (l.kind === 'ride') {
      const r = rideRoute(l)
      legs.push({ kind: 'ride', line: l.line, lineColor: hex(r.color, '#6b7280'), lineTextColor: hex(r.textColor, '#ffffff'), text: `${l.from.name} → ${l.to.name}`, time: clock(baseMs, l.dep), endAt: baseMs + l.arr * 1000 })
    // (a walk between two vehicles is left out: every vehicle must fit, and the next row's time says it)
    } else if (l.durationS >= 60 && l.role !== 'transfer') {
      const after = j.legs[i + 1]
      legs.push({ kind: 'walk', line: '', lineColor: '', lineTextColor: '', text: t('plan.walkMin', { n: Math.round(l.durationS / 60) }), time: clock(baseMs, l.start), endAt: baseMs + (after?.kind === 'ride' ? after.dep : j.arrival) * 1000 })
    }
  })
  // (what fits in the height Android gives an opened notification: the next legs, how many changes are left out, arriving)
  const fits = legs.length > MAX_ROWS - 1 ? legs.slice(0, MAX_ROWS - 2) : legs
  const out = legs.slice(fits.length)
  const rows: Row[] = [...fits]
  if (out.length) rows.push({ kind: 'more', line: '', lineColor: '', lineTextColor: '', text: t('journey.note.more', { n: out.filter((r) => r.kind === 'ride').length }), time: '', endAt: out.at(-1)!.endAt })
  rows.push({ kind: 'arrive', line: '', lineColor: '', lineTextColor: '', text: j.legs.at(-1)?.to.name ?? '', time: clock(baseMs, j.arrival), endAt: 0 })
  if (trouble && warned?.id !== trouble.id) warned = { id: trouble.id, at: now }
  if (!trouble) warned = null
  const alarm = !!trouble && now - warned!.at < WARNED_MS
  return {
    line: ride.line,
    lineColor: hex(route.color, '#6b7280'),
    lineTextColor: hex(route.textColor, '#ffffff'),
    // (closed, its chip stands beside it)
    detail: trouble ? troubleText(tf, trouble, true) : plan,
    oldDetail: plan,
    knownAt: now,
    boardAt,
    alightAt,
    warnAt: alarm ? 1 : offAt,
    alightId: alarm ? trouble.id : `${ride.tripId}|${ride.to.stopId}`,
    alight: alarm ? t('journey.others') : ride.to.name,
    // The title before it leaves and on the way; the line is the badge beside it
    // One sentence with the badge and the minutes (as iOS): "Leaves from" / "Get off at" small, the stop under it. What is
    // wrong has its own line above them when opened, and takes the small line when closed
    waiting: `${t('journey.note.leaves')} ${ride.from.name}`,
    riding: ride.to.name,
    arrived: t('follow.there', { stop: stopPhrase(getLocale(), ride.to.name, 'to') }),
    // (before boarding: where it is headed, BKK's "via ► destination" cut to the destination, above where it leaves from)
    waitingText: ride.headsign?.split('►').at(-1)?.trim() || ride.to.name,
    ridingText: t('journey.note.off'),
    alert: wrong ?? '',
    alertWord: trouble ? t(`journey.word.${trouble.kind}`) : '',
    alertLost: !!trouble && trouble.kind !== 'risky',
    caught: canCatch(trouble, baseMs, now) ? t('journey.caught') : '',
    // The countdown beside them: minutes, or the time on the clock from an hour up
    journey: true,
    minutes: t('unit.min'),
    boardTime: clock(baseMs, ride.dep),
    alightTime: clock(baseMs, ride.arr),
    rows,
    warning: alarm ? wrong! : t('follow.next'),
    stop: t('follow.stop'),
    channel: t('follow.channel'),
    warningChannel: t('follow.warningChannel'),
    url: 'budapestgone://active-journey',
  }
}

/** The vehicle you are on or the next one to board */
function rideOf(j: Journey, baseMs: number) {
  const { step } = journeyStep(j, baseMs, Date.now())
  return step.kind === 'walk' || step.kind === 'there' || !step.ride ? null : rideId(step.ride)
}

/** In the background: the notification's clock asks every 30 s, JavaScript's own timers sleep */
async function lookAtJourney() {
  const now = await lookAtActive(walkKmhNow()).catch(() => null)
  if (now) journeyFollow.update(now.journey, now.baseMs)
  else if (!activeJourney()) journeyFollow.stop()
}

/** "I caught it" on the notification */
async function caughtFromNotification() {
  // From what the notification said, at once (offline too); the newest times come after
  const caught = () => {
    const a = activeJourney(), j = journeyNow()
    if (!a || !j) return
    const { trouble } = journeyStep(j, a.planned.baseMs, Date.now())
    if (trouble && canCatch(trouble, a.planned.baseMs, Date.now())) catchRide(trouble.ride)
    journeyFollow.update(journeyNow() ?? j, a.planned.baseMs)
  }
  caught()
  await lookAtActive(walkKmhNow()).catch(() => null)
  const a = activeJourney(), j = journeyNow()
  if (a && j) journeyFollow.update(j, a.planned.baseMs)
}

export const journeyFollow = {
  /** With the app in front, after "Start journey". What is already tight then is on the screen: no warning for it */
  async start() {
    const a = activeJourney()
    if (!native || !a) return
    const { trouble } = journeyStep(a.planned.journey, a.planned.baseMs, Date.now())
    warned = trouble && { id: trouble.id, at: 0 }
    if (Number(Platform.Version) >= 33) await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS')
    if (!native.allowed() || activeJourney() !== a) return
    const shown = journeyContent(a.planned.journey, a.planned.baseMs)
    journeyWaits = !shown
    if (!shown) return
    save(null)
    journeyShown = true
    journeyRide = rideOf(a.planned.journey, a.planned.baseMs)
    native.show(shown)
  },
  /** New times. Nothing if its notification was stopped or a trip is followed instead */
  update(j: Journey, baseMs: number) {
    if (!native) return
    if (journeyWaits) {
      if (journeyContent(j, baseMs)) void journeyFollow.start()
      return
    }
    if (!journeyShown) return
    const next = journeyContent(j, baseMs), ride = rideOf(j, baseMs)
    if (next) {
      journeyRide = ride
      return native.update(next)
    }
    // Another way on without the vehicle it shows: on foot, or with one much later (then it comes back in time). After the last
    // vehicle it ends by itself.
    if (ride || !j.legs.some((l) => l.kind === 'ride' && rideId(l) === journeyRide)) {
      journeyFollow.stop()
      journeyWaits = !!ride
    }
  },
  stop() {
    journeyWaits = false
    if (!journeyShown) return
    journeyShown = false
    native?.stop()
  },
}
