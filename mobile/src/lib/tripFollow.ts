// A followed trip as an ongoing notification (iOS: TripFollower.swift and its Live Activity). The notification itself is
// native (modules/trip-follow): it counts down, warns and ends without this code; here it gets its words and fresh times.
import { gql, TRIP_QUERY, type TripDetails } from '@gone/shared/api'
import { latestDelay } from '@gone/shared/delay'
import { hex } from '@gone/shared/geo'
import { getLocale, translate, type MessageKey } from '@gone/shared/i18n'
import { storage } from '@gone/shared/platform'
import { formatTime } from '@gone/shared/time'
import { requireOptionalNativeModule, type NativeModule } from 'expo'
import { useSyncExternalStore } from 'react'
import { PermissionsAndroid, Platform } from 'react-native'

type Trip = NonNullable<TripDetails['trip']>
/** `to`: the stop to get off at; the trip's last one unless chosen */
export type Followed = { tripId: string; serviceDate: string; from: string | null; to: string | null }

declare class Native extends NativeModule<{ refresh(): void; ended(): void }> {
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
  native.addListener('refresh', () => void refresh())
  native.addListener('ended', () => save(null))
  try {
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
  const status = delay == null ? t('trip.scheduled') : minutes === 0 ? t('trip.onTime') : t(delay > 0 ? 'trip.late' : 'trip.early', { n: minutes })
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
    arrived: t('follow.there', { stop: name(alight) }),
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
