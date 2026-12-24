import { gql, VEHICLES_QUERY, type VehiclePosition, type Vehicles } from '@gone/shared/api'
import { categoryOf } from '@gone/shared/categories'
import { storedTrip } from '@gone/shared/linesAndTrips'
import { fixTime, serviceDateOf } from '@gone/shared/mapData'
import type { PlanVehicle } from '@gone/shared/planner/places'
import { isSure, rankVehicles, type PhoneFix, type VehicleFix } from '@gone/shared/planner/vehicleMatch'
import { offlinePartNow } from '@gone/shared/schedule/departures'
import { stationsNear } from '@gone/shared/stopsSnapshot'
import * as Location from 'expo-location'
import { useEffect, useState } from 'react'

/** `known`: the timetable has its trip, so it can be planned from */
export type Candidate = { id: string; vehicle: PlanVehicle; metres: number; known: boolean }
export type Train = { vehicle: PlanVehicle; stop: string; left: number }
type State = { found: Candidate[]; /** the first one fits and no other does nearly as well */ sure: boolean; trains: Train[]; refused: boolean; failed: boolean; /** asked at least once, with a position */ looked: boolean }

const EVERY_MS = 5_000
/** Around the phone, in metres: further than any report can be from a vehicle it is on */
const AROUND_M = 700
/** Fixes and reports older than this are forgotten: you may have changed since */
const KEEP_S = 90
/** Metro stations within this, and trains that left them up to so long ago */
const METRO_M = 800, METRO_AGO_MS = 6 * 60_000

/** The metro trains that left the stations nearby a moment ago, the last two each way: down there is no GPS, and they send no positions */
function metroTrains(lat: number, lon: number): Train[] {
  const metro = (r: Parameters<typeof categoryOf>[0]) => categoryOf(r).key === 'metro'
  const names = new Map<string, string>()
  for (const { station } of stationsNear(lat, lon, METRO_M))
    for (const s of station.stops ?? []) if (s.routes?.some((r) => r && metro(r))) names.set(s.stopId, station.name ?? '')
  if (!names.size) return []
  const now = Date.now()
  const list = offlinePartNow({ stopIds: [...names.keys()].sort(), limit: 200, after: new Date(now - METRO_AGO_MS).toISOString(), hours: 1 })?.data.departures ?? []
  // Per train the stop it left last, then per way the last two
  const last = new Map<string, (typeof list)[number]>()
  for (const d of list) if (d.route && metro(d.route) && !d.terminates && Date.parse(d.departure) <= now && !(Date.parse(last.get(d.tripId)?.departure ?? '') >= Date.parse(d.departure))) last.set(d.tripId, d)
  const ways = new Map<string, number>()
  return [...last.values()]
    .sort((a, b) => Date.parse(b.departure) - Date.parse(a.departure))
    .filter((d) => {
      const way = `${d.route!.routeId}|${d.headsign ?? ''}`, n = (ways.get(way) ?? 0) + 1
      ways.set(way, n)
      return n <= 2
    })
    .sort((a, b) => (a.route!.shortName ?? '').localeCompare(b.route!.shortName ?? '') || (a.headsign ?? '').localeCompare(b.headsign ?? '') || Date.parse(b.departure) - Date.parse(a.departure))
    .map((d) => ({ vehicle: { tripId: d.tripId, serviceDate: d.serviceDate, route: d.route!, headsign: d.headsign }, stop: names.get(d.stopId) ?? '', left: Date.parse(d.departure) }))
}

/**
 * "The vehicle I'm on" as a journey's start (T-82): the vehicles around the phone, those that move with it first (shared vehicleMatch.ts),
 * and the metro trains that left the stations nearby. Only while its page is open (iOS: VehicleFinder.swift).
 */
export function useVehicleFinder(): State {
  const [state, setState] = useState<State>({ found: [], sure: false, trains: [], refused: false, failed: false, looked: false })
  useEffect(() => {
    let gone = false
    let watch: Location.LocationSubscription | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let track: PhoneFix[] = [], place: string[] = []
    const vehicles = new Map<string, VehiclePosition>(), reports = new Map<string, VehicleFix[]>(), known = new Map<string, boolean>()
    const put = (patch: Partial<State>) => !gone && setState((s) => ({ ...s, ...patch }))

    const look = async () => {
      const here = track[track.length - 1]
      if (!here) return
      const dLat = AROUND_M / 111_000, dLon = dLat / Math.cos((here.lat * Math.PI) / 180)
      const answer = await gql<Vehicles>(VEHICLES_QUERY, { bbox: { minLat: here.lat - dLat, minLon: here.lon - dLon, maxLat: here.lat + dLat, maxLon: here.lon + dLon } }).catch(() => null)
      if (gone) return
      for (const v of answer?.vehiclePositions ?? []) {
        if (!v?.trip?.route || v.latitude == null || v.longitude == null || !serviceDateOf(v.tripStartDate)) continue
        const time = fixTime(v) / 1000
        if (!time) continue
        // Another trip of the same vehicle is another candidate
        if (vehicles.get(v.id)?.trip?.tripId !== v.trip.tripId) reports.set(v.id, [])
        vehicles.set(v.id, v)
        const list = reports.get(v.id)!
        if (!list.length || list[list.length - 1].time < time) list.push({ time, lat: v.latitude, lon: v.longitude, bearing: v.bearing })
      }
      const old = Date.now() / 1000 - KEEP_S
      for (const [id, list] of reports) {
        const kept = list.filter((f) => f.time > old)
        if (kept.length) reports.set(id, kept)
        else (reports.delete(id), vehicles.delete(id))
      }
      const ranked = rankVehicles(track, reports)
      // One listed above another stays there until that fits clearly better: rows must not change places under a finger
      const steady = [...ranked].sort((a, b) => {
        const x = place.indexOf(a.id), y = place.indexOf(b.id)
        return Math.abs(a.cost - b.cost) < 1 && x >= 0 && y >= 0 ? x - y : a.cost - b.cost
      })
      const found = steady.slice(0, 5).map((m): Candidate => {
        const v = vehicles.get(m.id)!, trip = v.trip!, serviceDate = serviceDateOf(v.tripStartDate)!
        if (!known.has(trip.tripId)) known.set(trip.tripId, !!storedTrip({ tripId: trip.tripId, date: serviceDate, routeId: trip.route!.routeId }))
        return { id: m.id, vehicle: { tripId: trip.tripId, serviceDate, route: trip.route!, headsign: trip.headsign }, metres: Math.round(m.metres), known: known.get(trip.tripId)! }
      })
      place = found.map((f) => f.id)
      put({ found, sure: isSure(ranked) && place[0] === ranked[0]?.id, failed: !answer, looked: true, trains: metroTrains(here.lat, here.lon) })
    }
    const run = async () => {
      const at = Date.now(), had = track.length > 0
      await look()
      if (!gone) timer = setTimeout(run, had ? Math.max(1_000, EVERY_MS - (Date.now() - at)) : 300)
    }
    void (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync()
      if (status !== 'granted') return put({ refused: true })
      // (down in the metro no fix comes: the last known position still says which stations are near)
      const last = await Location.getLastKnownPositionAsync().catch(() => null)
      if (last) put({ trains: metroTrains(last.coords.latitude, last.coords.longitude) })
      if (gone) return
      const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1_000, distanceInterval: 0 }, ({ coords: p, timestamp }) => {
        const time = timestamp / 1000
        if ((p.accuracy ?? 999) >= 200 || Date.now() / 1000 - time > 20 || (track.length && time <= track[track.length - 1].time)) return
        const speed = p.speed != null && p.speed >= 0 ? p.speed : null
        track.push({ time, lat: p.latitude, lon: p.longitude, accuracy: p.accuracy ?? 50, speed, course: p.heading != null && p.heading >= 0 && (speed ?? 0) > 0.5 ? p.heading : null })
        track = track.filter((f) => f.time > Date.now() / 1000 - KEEP_S)
      })
      if (gone) return sub.remove()
      watch = sub
      void run()
    })().catch(() => put({ failed: true, looked: true }))
    return () => {
      gone = true
      watch?.remove()
      clearTimeout(timer)
    }
  }, [])
  return state
}
