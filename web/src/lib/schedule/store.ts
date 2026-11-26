import { useMemo, useSyncExternalStore } from 'react'
import { API_URL } from '../api'
import { track } from '../analytics'
import { installStopsSnapshot, snapshotStopName } from '../stopsSnapshot'
import { viaOf } from '../via'
import { decodeShard, FORMAT, routeString, routeTripIds, routeTrips, type Calendar, type ScheduleRoute } from './decode'
import { indexSchedule, localDate, RouteBook, routeMeta, serviceBase, type RouteTableRow, type ScheduleData } from './engine'

/**
 * The offline schedule (server/docs/schedule-format.md), kept in IndexedDB.
 * - On start the stored copy is used at once; then `schedule/manifest.json` (~6 KB, cached 30 s) is checked, and again when
 *   the tab comes back, at most every 30 min.
 * - Only files whose content key we don't hold are downloaded; everything of a version is written in one transaction
 *   (old files dropped in the same one), so a half-downloaded version is never used.
 * - A version that failed to decode is remembered and never downloaded again; a failed download waits for the next check.
 */

type Manifest = {
  format: number
  version: string
  builtAt: string
  stops: { key: string; count: number }
  calendar: { key: string }
  routes: { key: string; count: number }
  stations: { key: string }
  /** Line shapes for the map (absent in manifests published before it) */
  lines?: { key: string }
  shards: Record<string, { key: string; bytes: number }>
}

const DB = 'offline-schedule'
const CHECK_EVERY = 30 * 60_000
/** Same origin as the API (VITE_API_URL may point the dev build at another host) */
const ORIGIN = new URL(API_URL, typeof location === 'undefined' ? 'http://localhost' : location.href).origin

type State = {
  data: ScheduleData | null
  book: RouteBook | null
  /** bytes stored (shards, stops, calendar, routes, stations; decoded) */
  bytes: number
  builtAt: string | null
  busy: boolean
  /** The line shapes file, decoded by whoever draws it */
  lines: ArrayBuffer | null
}
let state: State = { data: null, book: null, bytes: 0, builtAt: null, busy: false, lines: null }
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

// ---- IndexedDB: 'files' holds file key -> ArrayBuffer, 'kv' the installed manifest, rejected version and route names

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('files')
      req.result.createObjectStore('kv')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
let dbPromise: Promise<IDBDatabase> | null = null
const db = () => (dbPromise ??= openDb())
const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
async function kvGet<T>(key: string): Promise<T | undefined> {
  try {
    return await req((await db()).transaction('kv').objectStore('kv').get(key))
  } catch {
    return undefined
  }
}
async function kvPut(key: string, value: unknown) {
  try {
    const tx = (await db()).transaction('kv', 'readwrite')
    tx.objectStore('kv').put(value, key)
    await done(tx)
  } catch {
    // Storage unavailable: it just won't be remembered
  }
}

const MAX_TRIES = 3
const filesOf = (m: Manifest) => [m.stops.key, m.calendar.key, m.routes.key, m.stations.key, ...(m.lines ? [m.lines.key] : []), ...Object.values(m.shards).map((s) => s.key)]

// ---- decoding a version

const json = <T>(b: ArrayBuffer) => JSON.parse(new TextDecoder().decode(b)) as T
function build(m: Manifest, files: Map<string, ArrayBuffer>): { data: ScheduleData; book: RouteBook; lines: ArrayBuffer | null } {
  const stops = json<string[]>(files.get(m.stops.key)!)
  const calendar = json<Calendar>(files.get(m.calendar.key)!)
  const table = json<RouteTableRow[]>(files.get(m.routes.key)!)
  const routes: ScheduleRoute[] = []
  for (const s of Object.values(m.shards)) routes.push(...decodeShard(new Uint8Array(files.get(s.key)!)))
  const data = indexSchedule(m.version, m.builtAt, stops, calendar, routes)
  // The stop groups for lists, search and nearby (same download, same lifetime)
  installStopsSnapshot(new TextDecoder().decode(files.get(m.stations.key)!), m.stations.key)
  return { data, book: new RouteBook(routeMeta(table), routes.map((r) => r.routeId)), lines: m.lines ? files.get(m.lines.key)! : null }
}
const sizeOf = (files: Map<string, ArrayBuffer>) => [...files.values()].reduce((n, b) => n + b.byteLength, 0)

// ---- update

let lastCheck = 0
let checking: Promise<void> | null = null

async function check() {
  lastCheck = Date.now()
  let m: Manifest
  try {
    const res = await fetch(`${ORIGIN}/schedule/manifest.json`)
    if (!res.ok) return
    m = await res.json()
  } catch {
    return // offline: keep what we have
  }
  if (m.format !== FORMAT || m.version === state.data?.version) return
  // A version that failed to decode is tried again with everything downloaded anew; after MAX_TRIES it waits for the next one
  const rejected = await kvGet<{ version: string; tries: number }>('rejected')
  const tries = rejected?.version === m.version ? rejected.tries : 0
  if (tries >= MAX_TRIES) return
  set({ busy: true })
  try {
    const store = await db()
    const have = new Set((await req(store.transaction('files').objectStore('files').getAllKeys())).map(String))
    const files = new Map<string, ArrayBuffer>()
    // Files we already hold (same content key) are read back, the rest downloaded (the browser undoes the brotli encoding)
    let downloaded = 0
    for (const key of filesOf(m)) {
      if (have.has(key) && !tries) {
        const b = await req(store.transaction('files').objectStore('files').get(key))
        if (b instanceof ArrayBuffer) {
          files.set(key, b)
          continue
        }
      }
      const res = await fetch(`${ORIGIN}/${key}`)
      // (An HTML page with status 200 is the web app answering for a missing file)
      if (!res.ok || res.headers.get('content-type')?.startsWith('text/html')) throw new Error(`schedule: ${key} HTTP ${res.status}`)
      const b = await res.arrayBuffer()
      downloaded += b.byteLength
      files.set(key, b)
    }
    let built: ReturnType<typeof build>
    try {
      built = build(m, files)
    } catch (err) {
      void kvPut('rejected', { version: m.version, tries: tries + 1 })
      throw err
    }
    // One transaction: the new files, the manifest, and dropping files no longer referenced
    const tx = store.transaction(['files', 'kv'], 'readwrite')
    const fileStore = tx.objectStore('files')
    for (const [key, b] of files) if (!have.has(key) || tries) fileStore.put(b, key)
    for (const key of have) if (!files.has(key)) fileStore.delete(key)
    tx.objectStore('kv').put(m, 'manifest')
    await done(tx)
    set({ ...built, bytes: sizeOf(files), builtAt: m.builtAt })
    track('schedule_downloaded', { version: m.version, kb: Math.round(downloaded / 1024) })
  } catch {
    // A failed download is retried at the next check (at most every 30 min)
  } finally {
    set({ busy: false })
  }
}

function checkVersion() {
  if (checking) return checking
  checking = check().finally(() => (checking = null))
  return checking
}

async function loadStored() {
  try {
    const m = await kvGet<Manifest>('manifest')
    if (!m || m.format !== FORMAT) return
    const store = (await db()).transaction('files').objectStore('files')
    const files = new Map<string, ArrayBuffer>()
    for (const key of filesOf(m)) {
      const b = await req(store.get(key))
      if (!(b instanceof ArrayBuffer)) return // incomplete: the check downloads it again
      files.set(key, b)
    }
    set({ ...build(m, files), bytes: sizeOf(files), builtAt: m.builtAt })
  } catch {
    // corrupt copy: the check below replaces it
  }
}

let started = false
let stored: Promise<unknown> = Promise.resolve()
/**
 * Settles once the stored copy is loaded, or there is none (a download is not waited for). Departures wait for this, so
 * opening the app doesn't ask the API for what the device already has. Gives up after STORED_WAIT should storage hang.
 */
export const storedScheduleLoaded = () => stored
const STORED_WAIT = 3_000
/** Load the stored schedule, then check for a newer one. Safe to call repeatedly. */
export function startSchedule() {
  if (started || typeof window === 'undefined' || typeof indexedDB === 'undefined') return
  started = true
  const loading = loadStored()
  stored = Promise.race([loading, new Promise((r) => setTimeout(r, STORED_WAIT))])
  void loading.then(checkVersion)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > CHECK_EVERY) void checkVersion()
  })
}

/** Delete everything stored and download the current version again (Settings) */
export async function resetSchedule() {
  set({ data: null, book: null, bytes: 0, builtAt: null, lines: null })
  try {
    const tx = (await db()).transaction(['files', 'kv'], 'readwrite')
    tx.objectStore('files').clear()
    tx.objectStore('kv').clear()
    await done(tx)
  } catch {
    // nothing stored
  }
  await checkVersion()
}

/** The stored line shapes (GeoJSON text); null while there is no stored schedule that has them */
export function useScheduleLines(): string | null {
  const lines = useSyncExternalStore(subscribe, () => state.lines)
  return useMemo(() => (lines ? new TextDecoder().decode(lines) : null), [lines])
}

/**
 * BKK's via for a run, as of the stop the vehicle last left: from the live stop times when given, else from the timetable.
 * Undefined while the stored schedule isn't loaded, null when there is none (or it doesn't know the trip).
 */
export function useScheduleVia(tripId: string | null, date: string | null | undefined, live?: { departure: string; stop: { stopId: string } }[]): string | null | undefined {
  const data = useSyncExternalStore(subscribe, () => state.data)
  const found = useMemo(() => {
    if (!data || !tripId) return null
    for (const route of data.routes) {
      const t = routeTripIds(route).indexOf(tripId)
      if (t < 0) continue
      const { trips, profiles } = routeTrips(route)
      const pattern = route.patterns[trips.pattern[t]]
      return {
        stopIds: Array.from(pattern.stops, (n) => data.stops[n]),
        vias: Array.from(pattern.stopHeadsigns, (n) => viaOf(routeString(route, n))),
        departures: Array.from(profiles.dep[trips.profile[t]], (d) => trips.start[t] + d),
      }
    }
    return null
  }, [data, tripId])
  if (!data) return undefined
  if (!found) return null
  const now = Date.now()
  const base = serviceBase(date ?? localDate(now))
  const times = live?.length ? live.map((s) => new Date(s.departure).getTime()) : found.departures.map((d) => base + d * 1000)
  const next = times.findIndex((time) => time > now)
  if (next < 0) return null
  const at = Math.max(0, next - 1)
  // Live stop lists can differ from the timetable's (skipped or added stops): match by stop id
  const stopId = live?.[at]?.stop.stopId
  const k = stopId && found.stopIds[at] !== stopId ? found.stopIds.indexOf(stopId) : at
  return found.vias[k] ?? null
}

/** What departures need: null until a schedule and its line names are loaded (callers then use the API) */
export function scheduleEngine() {
  // A live-only trip's destination is named from the stops snapshot (null until it is loaded)
  return state.data && state.book ? { data: state.data, book: state.book, stopName: snapshotStopName } : null
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export function useSchedule() {
  const s = useSyncExternalStore(subscribe, () => state)
  return { ready: !!(s.data && s.book), version: s.data?.version ?? null, bytes: s.bytes, builtAt: s.builtAt, busy: s.busy }
}
