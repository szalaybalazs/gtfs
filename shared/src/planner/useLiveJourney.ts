import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { gql, VEHICLES_QUERY, type Vehicles } from '../api'
import { newestFixes, serviceDateOf, VEHICLES_REFRESH_MS, vehiclesBox, type PlacedVehicle } from '../mapData'
import { useActive } from '../platform'
import { KEEP_MS, realtimeNow } from '../schedule/realtime'
import { useSchedule } from '../schedule/store'
import { useStopsSnapshot } from '../stopsSnapshot'
import { journeyOptions, updatedJourney } from './live'
import type { Journey, RideLeg } from './plan'
import { networkNow, networkSoon, type PlannedJourney } from './usePlanner'

const REFRESH_MS = 10_000
/** Vehicles and delays are reported for about the next hour */
const AHEAD_MS = 60 * 60_000

export type LiveJourney = {
  baseMs: number
  journey: Journey
  /** What else goes the way of a ride, by the ride's place in the legs */
  options: Map<number, RideLeg[]>
  /** When the newest real times used were sent (ms); null: none */
  updated: number | null
  /** Where the vehicles of its rides and of the other ways on are */
  vehicles: PlacedVehicle[]
}

/** Vehicles still on their way to where you board: about 2 km around it */
const APPROACH = [[-0.01, -0.015], [0.01, 0.015]] as const

const ridesOf = (j: Journey) => j.legs.filter((l): l is RideLeg => l.kind === 'ride')
const key = (tripId: string, date: string | null | undefined) => `${tripId}|${(date ?? '').replace(/-/g, '')}`

/** The journey being looked at as it stands (web and Android): asks /realtime every 10 s while its page is in front. */
export function useLiveJourney(planned: PlannedJourney | null, walkKmh: number): LiveJourney | null {
  const active = useActive()
  const { version } = useSchedule()
  const { stations } = useStopsSnapshot()
  const baseMs = planned?.baseMs ?? 0
  const [seenNow, setNow] = useState<{ of: PlannedJourney; journey: Journey; options: Map<number, RideLeg[]>; updated: number | null } | null>(null)
  // What the feed no longer mentions keeps its last known time: each look starts from the last one's journey
  const last = useRef<Journey | null>(planned?.journey ?? null)
  // Another journey in its place (a started one whose rest was changed) starts afresh
  const of = useRef(planned)
  if (of.current !== planned) {
    of.current = planned
    last.current = planned?.journey ?? null
  }
  const now = seenNow?.of === planned ? seenNow : null
  const stops = useRef<string[]>([])

  useEffect(() => {
    if (!planned || !active) return
    let on = true
    let id: ReturnType<typeof setInterval> | undefined
    const look = () => {
      const net = networkNow(stations)
      const own = ridesOf(last.current!).flatMap((r) => [r.from.stopId, r.to.stopId])
      // (the last known for 10 min, as a stop's page; only plans drop them sooner)
      const { rt, updated } = realtimeNow([...own, ...stops.current], false, KEEP_MS)
      // (with the network: a missed change whose way on the plan didn't know takes the next vehicle's arrival)
      const journey = updatedJourney(last.current!, baseMs, walkKmh, rt, Date.now(), net ?? undefined)
      const { found, stops: wanted } = net ? journeyOptions(net.net, net.book, journey, baseMs, Date.now(), rt) : { found: new Map<number, RideLeg[]>(), stops: [...new Set(own)].sort() }
      last.current = journey
      stops.current = wanted
      setNow((old) => ({ of: planned, journey, options: found, updated: updated ?? old?.updated ?? null }))
      return wanted
    }
    const refresh = () => {
      // The first look says which stops matter
      const wanted = look()
      const j = last.current!
      // You are there
      if (baseMs + j.arrival * 1000 < Date.now()) return clearInterval(id)
      if (baseMs + j.departure * 1000 - Date.now() > AHEAD_MS) return
      void realtimeNow(wanted).pending?.then(() => on && look())
    }
    id = setInterval(refresh, REFRESH_MS)
    refresh()
    // (the times don't wait for the network; the other ways on come with it)
    if (!networkNow(stations)) void networkSoon(stations).then((net) => net && on && look(), () => {})
    return () => {
      on = false
      clearInterval(id)
    }
  }, [planned, baseMs, walkKmh, stations, version, active])

  const journey = now?.journey ?? planned?.journey ?? null
  const options = now?.options
  // The area of the rides still ahead; vehicles in it are asked for, and those of these trips are kept
  const ahead = useMemo(() => (journey ? ridesOf(journey).filter((r) => baseMs + r.arr * 1000 > Date.now()) : []), [journey, baseMs])
  const box = ahead.length
    ? vehiclesBox(null, ahead.flatMap((r) => [r.from, ...r.via, r.to, ...APPROACH.map(([dLat, dLon]) => ({ lat: r.from.lat + dLat, lon: r.from.lon + dLon }))]))
    : null
  const soon = !!journey && baseMs + journey.departure * 1000 - Date.now() < AHEAD_MS
  const query = useQuery({
    subscribed: active,
    queryKey: ['vehicles', box],
    queryFn: () => gql<Vehicles>(VEHICLES_QUERY, { bbox: box }),
    enabled: !!box && soon,
    refetchInterval: VEHICLES_REFRESH_MS,
    staleTime: 8_000,
    placeholderData: (prev) => prev,
  })
  const seen = useRef(new Map())
  const vehicles = useMemo(() => {
    if (!journey) return []
    const trips = new Set([...ridesOf(journey), ...[...(options?.values() ?? [])].flat()].map((r) => key(r.tripId, r.serviceDate)))
    return newestFixes(query.data?.vehiclePositions ?? [], seen.current).filter(
      (v): v is PlacedVehicle => !!v?.trip && v.latitude != null && v.longitude != null && trips.has(key(v.trip.tripId, serviceDateOf(v.tripStartDate) ?? v.tripStartDate)),
    )
  }, [query.data, journey, options])

  return useMemo(() => (journey ? { baseMs, journey, options: options ?? new Map(), updated: now?.updated ?? null, vehicles } : null), [baseMs, journey, options, now?.updated, vehicles])
}
