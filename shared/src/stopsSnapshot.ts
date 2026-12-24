import { useSyncExternalStore } from 'react'
import type { RouteRef, RouteType, Station } from './api'
import { track } from './platform'
import { distance } from './geo'
import { score } from './search'
import { inSlices, type Steps } from './slices'
import { rank } from './usage'

/**
 * Every stop group kept on the device, so lists and search need no API call. The file is part of the offline schedule
 * (schedule/stations/<hash>.br, built at import): the schedule store downloads and stores it with the rest and installs it here.
 */

type Raw = {
  v: number
  routes: [string, string, string | null, string | null, string | null][]
  headsigns: string[]
  stations: [string, string, number, number, number[], [string, string | null, number, number, number[], number[], string?][]][]
}

export type SnapshotStation = Station
type State = { stations: SnapshotStation[]; ready: boolean; hasRoutes: boolean; version: string | null; pending: boolean }

let state: State = { stations: [], ready: false, hasRoutes: false, version: null, pending: false }
const listeners = new Set<() => void>()
const set = (s: State) => {
  state = s
  listeners.forEach((l) => l())
}

function* parse(text: () => string, version: string): Steps<Omit<State, 'pending'>> {
  const t = text()
  yield
  const raw = JSON.parse(t) as Raw
  yield
  if (raw.v !== 3) throw new Error('unsupported snapshot version')
  const routes: RouteRef[] = raw.routes.map(([routeId, shortName, color, textColor, type]) => ({
    routeId,
    shortName,
    color: color ?? '',
    textColor: textColor ?? '',
    type: type as RouteType | null,
  })) as RouteRef[]
  const pick = (idx: number[]) => idx.map((i) => routes[i]).filter(Boolean)
  const stations: SnapshotStation[] = []
  for (const [stationId, name, lat, lon, idx, stops] of raw.stations) {
    if (stations.length % 50 === 0) yield
    stations.push({
      stationId,
      name,
      lat,
      lon,
      routes: pick(idx),
      stops: stops.map(([stopId, code, dLat, dLon, hs, rs, own]) => ({
        stopId,
        name,
        ...(own ? { feedName: own } : {}),
        code,
        lat: lat + dLat / 1e5,
        lon: lon + dLon / 1e5,
        headsigns: hs.map((i) => raw.headsigns[i]),
        routes: pick(rs),
      })),
    })
  }
  // hasRoutes=false (old timetable): no lines in the snapshot, so lists keep using the API
  return { stations, ready: true, hasRoutes: stations.some((s) => s.routes.length > 0), version }
}

/**
 * Installs a stored or downloaded snapshot (`key`: its content key; the same key is not parsed twice), in slices: it is the
 * longest single piece of work at start. Throws if unreadable.
 */
export async function installStopsSnapshot(text: () => string, key: string) {
  if (state.ready && state.version === key) return
  const parsed = await inSlices(parse(text, key))
  if (parsed) set({ ...parsed, pending: false })
}

/**
 * The schedule store says a stored snapshot is on its way (app start), or that none is coming after all: lists wait for it
 * instead of asking the API for what the device is about to hand them.
 */
export function expectStopsSnapshot(coming: boolean) {
  if (state.pending !== coming && !(coming && state.ready)) set({ ...state, pending: coming })
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
let names: { stations: SnapshotStation[]; map: Map<string, string> } | null = null
/** A stop's name (its stop group's), null until the snapshot is loaded: names a live-only trip's destination */
export function snapshotStopName(stopId: string): string | null {
  if (names?.stations !== state.stations) {
    const map = new Map<string, string>()
    for (const st of state.stations) for (const s of st.stops ?? []) if (s.name) map.set(s.stopId, s.name)
    names = { stations: state.stations, map }
  }
  return names.map.get(stopId) ?? null
}

let groups: { stations: SnapshotStation[]; map: Map<string, SnapshotStation> } | null = null
/**
 * A stop group as the snapshot has it now (its platforms and lines), by its id or a member stop's (as the API accepts);
 * null until loaded or when unknown.
 */
export function snapshotStation(id: string): SnapshotStation | null {
  if (groups?.stations !== state.stations) {
    const map = new Map<string, SnapshotStation>()
    for (const st of state.stations) for (const s of st.stops ?? []) map.set(s.stopId, st)
    for (const st of state.stations) map.set(st.stationId, st)
    groups = { stations: state.stations, map }
  }
  return groups.map.get(id) ?? null
}

/** `ready` = loaded and carrying lines (usable for lists); otherwise keep using the API, unless one is `pending` (see above). */
export function useStopsSnapshot() {
  const s = useSyncExternalStore(subscribe, () => state)
  return { stations: s.stations, ready: s.ready && s.hasRoutes, pending: s.pending && !s.ready }
}

let usedTracked = false
function markUsed() {
  if (usedTracked) return
  usedTracked = true
  track('stops_snapshot_used')
}

let lined: { stations: SnapshotStation[]; list: SnapshotStation[] } | null = null
const withLines = () => {
  if (lined?.stations !== state.stations) lined = { stations: state.stations, list: state.stations.filter((s) => s.routes.length > 0) }
  return lined.list
}

/** Stop groups matching `query`, best first (text match plus how often you open them); no query = all, as stored. */
export function searchStations(query: string): SnapshotStation[] {
  markUsed()
  const q = query.trim()
  const list = withLines()
  return q ? rank(list, q, (s) => [s.name], (s) => `station:${s.stationId}`, score) : list
}

/** Stop groups within `radiusM` metres, closest first. */
export function stationsNear(lat: number, lon: number, radiusM: number): { station: SnapshotStation; distance: number }[] {
  markUsed()
  const here = { lat, lon }
  // A box around the circle first (a little wide): the map asks on every move, and most of the country's stops are far away
  const dLat = (radiusM / 111_000) * 1.01
  const dLon = dLat / Math.max(0.2, Math.cos((lat * Math.PI) / 180))
  const out: { station: SnapshotStation; distance: number }[] = []
  for (const station of withLines()) {
    if (Math.abs(station.lat - lat) > dLat || Math.abs(station.lon - lon) > dLon) continue
    const d = distance(here, station)
    if (d <= radiusM) out.push({ station, distance: d })
  }
  return out.sort((a, b) => a.distance - b.distance)
}

/** How many stop groups there are to list */
export const stationCount = () => withLines().length
/**
 * The nearest `count` of all, closest first: looked for in a circle that grows until it holds enough. Sorting all 24 000 for the
 * first 30 took a weak phone over a second.
 */
export function nearestStations(lat: number, lon: number, count: number): { station: SnapshotStation; distance: number }[] {
  const all = stationCount()
  for (let radius = 1_000; radius < 200_000; radius *= 2.5) {
    const near = stationsNear(lat, lon, radius)
    if (near.length >= Math.min(count, all)) return near.slice(0, count)
  }
  return stationsNear(lat, lon, Infinity).slice(0, count)
}
