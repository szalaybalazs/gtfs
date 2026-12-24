import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { platform, track } from '../platform'
import { expectStopsSnapshot, installStopsSnapshot, snapshotStopName } from '../stopsSnapshot'
import { viaOf } from '../via'
import { decodePack, FORMAT, newTables, routeString, routeTripIds, routeTrips } from './decode'
import { indexSchedule, localDate, realtimeStops, RouteBook, serviceBase, type ScheduleData } from './engine'
import { limitRealtime } from './realtime'
import { inSlices, type Steps } from '../slices'
import type { RouteRef, RouteSummary } from '../api'

/**
 * The offline schedule (server/docs/schedule-format.md), kept by the platform (`ScheduleFiles`: IndexedDB on web, files on
 * mobile).
 * - On start the stored copy is used at once; then `schedule/manifest.json` (under 1 KB, cached 30 s) is checked, and again when
 *   the app comes back to the foreground, at most every 30 min.
 * - Only files whose content key we don't hold are downloaded (a pack that changed comes whole); everything of a version
 *   is committed together
 *   (old files dropped with it), so a half-downloaded version is never used.
 * - A version that failed to decode is remembered and never downloaded again; a failed download waits for the next check.
 */

type Manifest = {
  format: number
  version: string
  builtAt: string
  /** The timetable itself, one self-contained file per pack: bkk (BKK + HÉV), rail, volan (around Budapest) */
  packs: Record<string, { key: string; bytes: number }>
  stations: { key: string }
  /** Line shapes for the map */
  lines?: { key: string }
  /** The same for Volán buses: big, so loaded only when that layer is drawn */
  regionalLines?: { key: string }
  /** Walking metres between nearby stops, for the planner (absent: walks are estimated) */
  walks?: { key: string }
  /** Metro exits, for the planner (absent: every stop is a point) */
  exits?: { key: string }
  /** The Routes page's lines with descriptions and marks (absent: asked from the API) */
  routes?: { key: string }
}

const CHECK_EVERY = 30 * 60_000

type State = {
  data: ScheduleData | null
  book: RouteBook | null
  /** bytes stored (packs, stations, lines; decoded) */
  bytes: number
  builtAt: string | null
  busy: boolean
  /** The line shapes file, decoded by whoever draws it */
  lines: ArrayBuffer | null
  /** The walks file (planner/walks.ts decodes it) */
  walks: ArrayBuffer | null
  /** The metro exits file (planner/exits.ts decodes it) */
  exits: ArrayBuffer | null
  /** The Routes page's lines as the API lists them, in its order (null: the schedule has no such file) */
  routesList: RouteSummary[] | null
}
let state: State = { data: null, book: null, bytes: 0, builtAt: null, busy: false, lines: null, walks: null, exits: null, routesList: null }
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  if ('data' in patch) {
    const data = patch.data
    limitRealtime(data ? (stopIds) => realtimeStops(data, stopIds) : (stopIds) => stopIds)
  }
  listeners.forEach((l) => l())
}

const files = () => platform().scheduleFiles
async function kvGet<T>(key: string): Promise<T | undefined> {
  try {
    return await files()?.kvGet<T>(key)
  } catch {
    return undefined
  }
}
async function kvPut(key: string, value: unknown) {
  try {
    await files()?.kvPut(key, value)
  } catch {
    // Storage unavailable: it just won't be remembered
  }
}

const MAX_TRIES = 3
const packsOf = (m: Manifest) => Object.keys(m.packs).sort().map((name) => m.packs[name].key)
const filesOf = (m: Manifest) => [m.stations.key, ...(m.lines ? [m.lines.key] : []), ...(m.walks ? [m.walks.key] : []), ...(m.exits ? [m.exits.key] : []), ...(m.routes ? [m.routes.key] : []), ...packsOf(m)]

// ---- decoding a version

const json = <T>(b: ArrayBuffer) => JSON.parse(new TextDecoder().decode(b)) as T
const FLAGS = ['lowFloor', 'circular', 'demandResponsive', 'frontDoor', 'replacement'] as const
/** schedule/routes: `{v: 1, routes: [[lineId, shortName, color, textColor, type, longName, desc, flags]]}` (docs/schedule-format.md); null if unreadable */
function routesList(b: ArrayBuffer): RouteSummary[] | null {
  try {
    const doc = json<{ v: number; routes: [string, string | null, string | null, string | null, string | null, string | null, string | null, number | null][] }>(b)
    if (doc.v !== 1) return null
    return doc.routes.map(([routeId, shortName, color, textColor, type, longName, desc, bits]) => ({
      routeId, shortName, color, textColor, type: type as RouteSummary['type'], longName, desc,
      flags: bits == null ? null : (Object.fromEntries(FLAGS.map((k, i) => [k, (bits & (1 << i)) !== 0])) as RouteSummary['flags']),
    }))
  } catch {
    return null
  }
}
type Built = { data: ScheduleData; book: RouteBook; lines: ArrayBuffer | null; walks: ArrayBuffer | null; exits: ArrayBuffer | null; routesList: RouteSummary[] | null }
function* build(m: Manifest, files: Map<string, ArrayBuffer>): Steps<Built> {
  // Every pack into the same tables: one schedule for the departures engine, the timetable and the planner
  const tables = newTables()
  for (const key of packsOf(m)) {
    decodePack(new Uint8Array(files.get(key)!), tables)
    yield
  }
  const data = indexSchedule(m.version, m.builtAt, tables)
  yield
  const book = new RouteBook(tables.meta, tables.routes.map((r) => r.routeId))
  yield
  return { data, book, lines: m.lines ? files.get(m.lines.key)! : null, walks: m.walks ? files.get(m.walks.key)! : null, exits: m.exits ? files.get(m.exits.key)! : null, routesList: m.routes ? routesList(files.get(m.routes.key)!) : null }
}
/** The stop groups for lists, search and nearby (same download, same lifetime as the packs). Throws if unreadable. */
const installStops = (m: Manifest, files: Map<string, ArrayBuffer>) =>
  installStopsSnapshot(() => new TextDecoder().decode(files.get(m.stations.key)!), m.stations.key)
const sizeOf = (files: Map<string, ArrayBuffer>) => [...files.values()].reduce((n, b) => n + b.byteLength, 0)

// ---- update

let lastCheck = 0
let checking: Promise<void> | null = null

/**
 * A download that hasn't finished by now is given up, so a stalled connection ends the check instead of holding `checking`
 * for good (no later check would run, and "Delete and re-download" would wait on it for ever).
 */
const MANIFEST_WAIT = 15_000
const FILE_WAIT = 180_000
async function download(url: string, wait: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('schedule: timed out')), wait)))
  const answer = platform().fetchBytes(url)
  answer.catch(() => {})
  try {
    return await Promise.race([answer, late])
  } finally {
    clearTimeout(timer)
  }
}

async function check(retry = false): Promise<void> {
  let m: Manifest
  try {
    const res = await download(`${platform().origin}/schedule/manifest.json`, MANIFEST_WAIT)
    if (!res.ok) return
    m = json<Manifest>(res.bytes)
  } catch {
    return // offline: keep what we have (and look again when the app next comes to the front)
  }
  lastCheck = Date.now()
  if (m.format !== FORMAT || m.version === state.data?.version) return
  // A version that failed to decode is tried again with everything downloaded anew; after MAX_TRIES it waits for the next one
  const rejected = await kvGet<{ version: string; tries: number }>('rejected')
  const tries = rejected?.version === m.version ? rejected.tries : 0
  if (tries >= MAX_TRIES) return
  set({ busy: true })
  let again = false
  try {
    const store = files()!
    const have = new Set(await store.keys())
    const got = new Map<string, ArrayBuffer>()
    // Files we already hold (same content key) are read back, the rest downloaded (fetchBytes undoes the brotli encoding)
    let downloaded = 0
    for (const key of filesOf(m)) {
      if (have.has(key) && !tries) {
        const b = await store.get(key)
        if (b) {
          got.set(key, b)
          continue
        }
      }
      const res = await download(`${platform().origin}/${key}`, FILE_WAIT)
      // (An HTML page with status 200 is the web app answering for a missing file)
      if (!res.ok || res.html) throw new Error(`schedule: ${key} HTTP ${res.status}`)
      downloaded += res.bytes.byteLength
      got.set(key, res.bytes)
    }
    let built: Built
    try {
      built = (await inSlices(build(m, got)))!
      await installStops(m, got)
    } catch (err) {
      await kvPut('rejected', { version: m.version, tries: tries + 1 })
      // The first try read the files already held: one of those may be the broken one, so everything is downloaded now
      // (not at the next check, half an hour or a restart away, with the API answering until then)
      again = tries === 0 && !retry
      throw err
    }
    // In use even if it can't be stored (no space): the version decoded, and the next start downloads it again
    set({ ...built, bytes: sizeOf(got), builtAt: m.builtAt })
    // Together: the new files, dropping files no longer referenced, and the manifest
    const put = new Map([...got].filter(([key]) => !have.has(key) || tries))
    await store.commit(put, [...have].filter((key) => !got.has(key)), m)
    track('schedule_downloaded', { version: m.version, kb: Math.round(downloaded / 1024) })
  } catch {
    // A failed download is retried at the next check (at most every 30 min)
  } finally {
    set({ busy: false })
  }
  if (again) return check(true)
}

function checkVersion() {
  if (checking) return checking
  checking = check().finally(() => (checking = null))
  return checking
}

/**
 * The stops file is by far the slowest to read (5.9 MB of JSON), and only lists, search and names need it: at start it waits
 * until the departures that the packs allow have been drawn (a few frames).
 */
const STOPS_AFTER_MS = 60
const NOTHING: Partial<State> = { data: null, book: null, bytes: 0, builtAt: null, lines: null, walks: null, exits: null, routesList: null }

/** Makes the stored packs usable; what it returns reads the stored stops after them (nothing when there is no whole copy). */
async function loadStored(): Promise<(() => Promise<void>) | undefined> {
  try {
    const m = await kvGet<Manifest>('manifest')
    if (!m || m.format !== FORMAT) return
    const store = files()!
    const got = new Map<string, ArrayBuffer>()
    for (const key of filesOf(m)) {
      const b = await store.get(key)
      if (!b) return // incomplete: the check downloads it again
      got.set(key, b)
    }
    set({ ...(await inSlices(build(m, got)))!, bytes: sizeOf(got), builtAt: m.builtAt })
    return async () => {
      await new Promise((r) => setTimeout(r, STOPS_AFTER_MS))
      try {
        await installStops(m, got)
      } catch {
        // A copy without readable stops is no copy: the check replaces it
        if (state.data?.version === m.version) set(NOTHING)
      }
    }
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
let storedStops: Promise<unknown> = Promise.resolve()
/** Settles a little later, once the stored stops (the snapshot) are in too: for code that reads them outside React (the widget) */
export const storedStopsLoaded = () => storedStops
const STORED_WAIT = 3_000
/** Load the stored schedule, then check for a newer one. Safe to call repeatedly. */
export function startSchedule() {
  if (started || !files()) return
  started = true
  expectStopsSnapshot(true)
  setTimeout(() => expectStopsSnapshot(false), STORED_WAIT)
  const loading = loadStored()
  stored = Promise.race([loading, new Promise((r) => setTimeout(r, STORED_WAIT))])
  const stops = loading.then((rest) => rest?.())
  storedStops = Promise.race([stops, new Promise((r) => setTimeout(r, STORED_WAIT))])
  // The first check comes after the stored copy. Coming to the front is also said right at the start on Android: a check then found
  // nothing loaded yet and read everything a second time beside it, so each start did its work twice (2026-12-24)
  let looked = false
  void stops.then(() => expectStopsSnapshot(false)).then(() => ((looked = true), checkVersion()))
  platform().onForeground(() => {
    if (looked && Date.now() - lastCheck > CHECK_EVERY) void checkVersion()
  })
}

/** Delete everything stored and download the current version again (Settings) */
export async function resetSchedule() {
  // A check that is running would write files and a manifest around the clearing: let it end first
  if (checking) await checking
  set(NOTHING)
  try {
    await files()?.clear()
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
 * Volán's line shapes (GeoJSON text), downloaded when first `wanted` (~240 KB) and kept until a version has other ones; null
 * until then, and offline without a stored copy.
 */
export function useRegionalLines(wanted: boolean): string | null {
  const version = useSyncExternalStore(subscribe, () => state.data?.version ?? null)
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!wanted || !version) return
    let gone = false
    void (async () => {
      const key = (await kvGet<Manifest>('manifest'))?.regionalLines?.key
      if (!key) return
      const kept = await kvGet<{ key: string; text: string }>('regional-lines')
      if (kept && !gone) setText(kept.text)
      if (kept?.key === key) return
      const res = await platform().fetchBytes(`${platform().origin}/${key}`)
      if (!res.ok || res.html) return
      const fresh = new TextDecoder().decode(res.bytes)
      await kvPut('regional-lines', { key, text: fresh })
      if (!gone) setText(fresh)
    })().catch(() => {}) // offline: what is kept stays
    return () => {
      gone = true
    }
  }, [wanted, version])
  return wanted ? text : null
}

/**
 * The offline schedule's city lines (BKK's and the HÉV's, one per public line id; trains and Volán runs are left to the API's
 * list); empty while there is no stored schedule
 */
export function useScheduleRoutes(): RouteRef[] {
  const book = useSyncExternalStore(subscribe, () => state.book)
  const data = useSyncExternalStore(subscribe, () => state.data)
  return useMemo(() => {
    if (!book || !data) return []
    const byId = new Map<string, RouteRef>()
    for (const [rawId, r] of book.meta) if (data.liveRoutes.has(rawId)) byId.set(r.routeId, r)
    return [...byId.values()]
  }, [book, data])
}

/**
 * BKK's via for a run, as of the stop the vehicle last left: from the live stop times when given, else from the timetable.
 * Undefined while the stored schedule isn't loaded, null when there is none (or it doesn't know the trip).
 */
export function useScheduleVia(
  tripId: string | null,
  date: string | null | undefined,
  live: { departure: string; stop: { stopId: string } }[] | undefined,
  /** The trip's line, once known: only its trips are searched (without it, every trip id of the schedule would be decoded) */
  routeId: string | null | undefined,
): string | null | undefined {
  const data = useSyncExternalStore(subscribe, () => state.data)
  const book = useSyncExternalStore(subscribe, () => state.book)
  const found = useMemo(() => {
    if (!data || !book || !tripId || !routeId) return null
    for (const id of book.routeVariants(routeId)) {
      const route = data.routeById.get(id)
      // Only BKK's stop headsigns carry a via
      if (!route || !data.liveRoutes.has(route.routeId)) continue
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
  }, [data, book, tripId, routeId])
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
/** The walks file of the schedule held (null: none; the planner estimates every walk) */
export const scheduleWalks = () => state.walks
/** The metro exits file of the schedule held (null: none; every stop is a point) */
export const scheduleExits = () => state.exits
/** The Routes page's lines of the schedule held (null: none, or no schedule yet) */
export const scheduleRoutesList = () => state.routesList
export const useScheduleRoutesList = () => useSyncExternalStore(subscribe, scheduleRoutesList)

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
