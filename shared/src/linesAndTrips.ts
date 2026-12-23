import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { gql, ROUTE_QUERY, TRIP_PATH_QUERY, TRIP_QUERY, type RouteDetails, type RouteFlags, type RouteSummary, type TripDetails, type TripPath } from './api'
import { storage, useActive } from './platform'
import { pathLines, ridePath, type LngLat, type PathLine } from './planner/ridePath'
import { tripKey, tripPathKey } from './prefetch'
import { localDate } from './schedule/engine'
import { KEEP_MS, realtimeNow } from './schedule/realtime'
import { scheduleDirections, scheduleTrip, type StopPlace } from './schedule/routes'
import { scheduleEngine, scheduleRoutesList, useSchedule, useScheduleLines } from './schedule/store'
import { snapshotStation, useStopsSnapshot } from './stopsSnapshot'
import { TRIP_REFRESH_MS } from './useTimetable'

/**
 * A line's page and a trip's page start from the offline schedule (at once, also offline) and take the API's answer when it
 * comes: description and marks, vehicle, exact path. As iOS (RouteDetailsViewModel, TripViewModel).
 */

const platformOf = (stopId: string) => snapshotStation(stopId)?.stops?.find((s) => s.stopId === stopId)
function placeOf(stopId: string): StopPlace | null {
  const s = platformOf(stopId)
  // (the feed's own name, as the API has it: "Fővám tér M", so nothing changes when its answer comes)
  return s && s.lat != null && s.lon != null ? { name: s.feedName ?? s.name ?? stopId, lat: s.lat, lon: s.lon } : null
}

// ---- a line

type Route = NonNullable<RouteDetails['route']>

/** What only the API knows of a line changes rarely: kept for the next time */
type Extras = { longName: string | null; desc: string | null; flags: RouteFlags | null }
const EXTRAS_KEY = 'line-extras-v1'
function extras(): Record<string, Extras> {
  return { ...listed(), ...kept() }
}
/** The same from the stored Routes list, for a line never opened with a connection */
let listedFor: { list: RouteSummary[]; map: Record<string, Extras> } | null = null
function listed(): Record<string, Extras> {
  const list = scheduleRoutesList()
  if (!list) return {}
  if (listedFor?.list !== list) listedFor = { list, map: Object.fromEntries(list.map((r) => [r.routeId, { longName: r.longName, desc: r.desc, flags: r.flags ?? null }])) }
  return listedFor.map
}
function kept(): Record<string, Extras> {
  try {
    return (JSON.parse(storage.getItem(EXTRAS_KEY) ?? '{}') as Record<string, Extras> | null) ?? {}
  } catch {
    return {}
  }
}

async function fetchLine(routeId: string): Promise<RouteDetails> {
  const answer = await gql<RouteDetails>(ROUTE_QUERY, { routeId })
  const r = answer.route
  if (r) {
    try {
      storage.setItem(EXTRAS_KEY, JSON.stringify({ ...kept(), [routeId]: { longName: r.longName, desc: r.desc, flags: r.flags ?? null } satisfies Extras }))
    } catch {
      // No room: asked again the next time
    }
  }
  return answer
}

/** The line as the offline schedule has it; null without a schedule, or for a line it lacks. */
export function storedLine(routeId: string): Route | null {
  const engine = scheduleEngine()
  const line = engine?.book.meta.get(routeId) ?? engine?.book.routeVariants(routeId).map((id) => engine.book.meta.get(id)).find(Boolean)
  if (!engine || !line) return null
  const directions = scheduleDirections(engine.data, engine.book, routeId, placeOf).map((d) => ({
    ...d,
    stops: d.stops.map((stopId) => ({ stopId, name: stopId, ...placeOf(stopId) })),
  }))
  if (!directions.length) return null
  const known = extras()[routeId]
  // As BKK writes its descriptions, "Jászai Mari tér / Keleti pályaudvar M": the way back's end first
  const ends = [...directions].sort((a, b) => b.directionId - a.directionId).flatMap((d) => d.headsign || [])
  const { stops } = directions[0]
  const title = ends.length === 2 ? ends.join(' / ') : [stops[0].name, stops[stops.length - 1].name].join(' / ')
  return { routeId: line.routeId, shortName: line.shortName, color: line.color, textColor: line.textColor, type: line.type ?? null, longName: known?.longName ?? null, desc: known ? known.desc : title, flags: known?.flags ?? null, directions }
}

export const lineKey = (routeId: string) => ['route', routeId] as const

/** A line's page: `route` is undefined while nothing is known, null when there is no such line. */
export function useLine(routeId: string) {
  const query = useQuery({ queryKey: lineKey(routeId), queryFn: () => fetchLine(routeId), staleTime: 60 * 60_000 })
  const { version } = useSchedule()
  const { ready } = useStopsSnapshot()
  // (a line the API doesn't know stays as the schedule has it, as a trip does)
  const answered = !!query.data?.route
  // (the stops' names come with the snapshot: without it the stops would be ids)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const local = useMemo(() => (ready ? storedLine(routeId) : null), [routeId, version, ready])
  // The stops are the schedule's, the same data the departures come from: the API's answer doesn't replace them
  const route = useMemo(() => (answered && local ? { ...query.data!.route!, directions: local.directions } : null), [answered, local, query.data])
  return { query, route: route ?? query.data?.route ?? local ?? query.data?.route }
}

// ---- a trip

type Trip = NonNullable<TripDetails['trip']>
export type TripAsk = { tripId: string; date?: string; /** the line it was listed under, a stop it calls at: to find it at once */ routeId?: string | null; stopId?: string | null }

/** The trip as the offline schedule has it, with the real times at hand; null when it doesn't have it or it doesn't run that day. */
export function storedTrip({ tripId, date, routeId, stopId }: TripAsk): Trip | null {
  const engine = scheduleEngine()
  if (!engine) return null
  const serviceDate = date ?? localDate(Date.now())
  const ask = { tripId, serviceDate, routeId, stopId }
  const plain = scheduleTrip(engine.data, engine.book, { updates: [], byTripStop: new Map(), cancelled: new Map(), stops: new Set() }, ask)
  if (!plain) return null
  const { rt } = realtimeNow(plain.calls.map((c) => c.stopId), false, KEEP_MS)
  const t = rt.byTripStop.size ? (scheduleTrip(engine.data, engine.book, rt, ask) ?? plain) : plain
  const iso = (ms: number) => new Date(ms).toISOString()
  const stops = t.calls.map((c) => {
    const station = snapshotStation(c.stopId), at = placeOf(c.stopId)
    return {
      stop: { stopId: c.stopId, name: at?.name ?? c.stopId, lat: at?.lat ?? null, lon: at?.lon ?? null, station: station && { stationId: station.stationId, routes: station.routes } },
      stopSequence: c.sequence, arrival: iso(c.arrival), departure: iso(c.departure), arrivalDelay: c.arrivalDelay, departureDelay: c.departureDelay, realtime: c.realtime,
    }
  })
  return { tripId, serviceDate, headsign: t.headsign || (stops[stops.length - 1]?.stop.name ?? null), route: t.route, stops, vehicle: null }
}

/** After this long without the API's answer (its server may take 15 s to start) the stops' real times come from /realtime */
const SLOW_MS = 1_500
const FOLLOW_MS = 10_000

/**
 * A trip's page: `trip` is undefined while nothing is known, null when neither the API nor the schedule has it. `updatedAt`:
 * when the API last answered (ms), null before. A trip the API no longer knows stays as the schedule has it.
 */
export function useTrip(ask: TripAsk) {
  const { tripId, date, routeId, stopId } = ask
  const active = useActive()
  const query = useQuery({
    subscribed: active,
    queryKey: tripKey(tripId, date),
    queryFn: () => gql<TripDetails>(TRIP_QUERY, { id: tripId, serviceDate: date }),
    refetchInterval: TRIP_REFRESH_MS,
    // A page left and opened again shows its last answer at once, for as long as live times are kept (iOS: LastAnswers)
    gcTime: KEEP_MS,
  })
  const { version } = useSchedule()
  const { ready } = useStopsSnapshot()
  // An answer older than live times are kept (back from a long while in the background) is no longer shown as live: the
  // timetable with what /realtime still holds, until the new answer comes
  const answered = !!query.data?.trip && Date.now() - query.dataUpdatedAt <= KEEP_MS
  const [tick, setTick] = useState(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const local = useMemo(() => (answered || !ready ? null : storedTrip(ask)), [answered, tripId, date, routeId, stopId, version, ready, tick])
  const follow = !!local && active
  const stops = local?.stops.map((s) => s.stop.stopId).join(',')
  useEffect(() => {
    if (!follow || !stops) return
    let on = true
    const look = () => void realtimeNow(stops.split(','), true, KEEP_MS).pending?.then(() => on && setTick((n) => n + 1))
    let every: ReturnType<typeof setInterval> | undefined
    const start = setTimeout(() => {
      look()
      every = setInterval(look, FOLLOW_MS)
    }, SLOW_MS)
    return () => {
      on = false
      clearTimeout(start)
      clearInterval(every)
    }
  }, [follow, stops])
  return { query, trip: (answered ? query.data?.trip : null) ?? local ?? query.data?.trip, updatedAt: answered ? query.dataUpdatedAt : null }
}

/** Parsed once per stored file, whichever page draws a way */
let parsed: { text: string; lines: PathLine[] } | null = null

/**
 * A trip's way on the map: along the stored line shapes at once (not Volán's, whose shapes are a download), the API's exact one
 * when it comes. Empty while neither is known: straight lines between the stops then.
 */
export function useTripPath(trip: Trip | null | undefined, tripId: string, date?: string): { path: LngLat[]; pending: boolean } {
  const query = useQuery({ queryKey: tripPathKey(tripId, date), queryFn: () => gql<TripPath>(TRIP_PATH_QUERY, { id: tripId, serviceDate: date }), staleTime: Infinity })
  const exact = query.data?.trip?.path?.coordinates
  const text = useScheduleLines()
  const way = trip?.stops.map((s) => s.stop.stopId).join(',')
  const local = useMemo((): LngLat[] => {
    const route = trip?.route, book = scheduleEngine()?.book
    if (exact?.length || !text || !trip || !route || !book || route.routeId.startsWith('hkir_V')) return []
    const at = trip.stops.flatMap((s): LngLat[] => (s.stop.lat != null && s.stop.lon != null ? [[s.stop.lon, s.stop.lat]] : []))
    if (at.length !== trip.stops.length || at.length < 2) return []
    if (parsed?.text !== text) parsed = { text, lines: pathLines([text]) }
    return ridePath(parsed.lines, book.routeVariants(route.routeId), route.type ?? undefined, at)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exact, text, way, trip?.route?.routeId])
  return { path: exact?.length ? exact : local, pending: query.isPending && !local.length }
}
