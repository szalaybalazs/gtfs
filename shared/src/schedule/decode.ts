import type { RouteRef } from '../api'

/**
 * Decoder for the offline schedule's packs (server/docs/schedule-format.md, format 2).
 * A pack numbers its stops, service days and strings from zero; `decodePack` renumbers stops and services into the shared
 * `Tables` as it reads, so everything after it sees one schedule. Patterns are decoded up front (they are small and build
 * the stop index); a route's travel profiles, trips and trip ids are decoded the first time a lookup needs that route.
 */

export const FORMAT = 2

const utf8 = new TextDecoder()

class Reader {
  pos: number
  b: Uint8Array
  end: number
  constructor(b: Uint8Array, pos = 0, end = b.length) {
    this.b = b
    this.pos = pos
    this.end = end
  }
  u(): number {
    let n = 0
    let mul = 1
    for (;;) {
      if (this.pos >= this.end) throw new Error('schedule: truncated varint')
      const x = this.b[this.pos++]
      n += (x & 0x7f) * mul
      if (x < 0x80) return n
      mul *= 128
    }
  }
  /** zigzag: 0, 1, 2, 3 … -> 0, -1, 1, -2 … */
  z(): number {
    const v = this.u()
    return v % 2 ? -(v + 1) / 2 : v / 2
  }
  /** varint length + bytes, as a sub-reader */
  section(): Reader {
    const len = this.u()
    if (this.pos + len > this.end) throw new Error('schedule: truncated section')
    const r = new Reader(this.b, this.pos, this.pos + len)
    this.pos += len
    return r
  }
  str(): string {
    const len = this.u()
    const from = this.pos
    this.pos += len
    // Short ASCII (ids, most names) without the decoder: much faster where there is no JIT
    if (len <= 64) {
      let s = ''
      for (let i = from; i < this.pos; i++) {
        const c = this.b[i]
        if (c >= 0x80) return utf8.decode(this.b.subarray(from, this.pos))
        s += String.fromCharCode(c)
      }
      return s
    }
    return utf8.decode(this.b.subarray(from, this.pos))
  }
  get done() {
    return this.pos >= this.end
  }
}

export type Pattern = {
  /** 0 or 1; -1 when the feed gives none (trains) */
  direction: number
  wheelchair: number
  bikes: number
  /** string number (0 = none) of the trip headsign */
  headsign: number
  /** stop numbers; patterns with the same stop list share the array */
  stops: Int32Array
  /** pickup*4 + dropoff per stop */
  flags: Uint8Array
  /** per-stop headsign string numbers (0 = none) */
  stopHeadsigns: Int32Array
}

export type Trips = {
  count: number
  pattern: Int32Array
  profile: Int32Array
  service: Int32Array
  start: Int32Array
  /** per pattern, the trip indexes using it */
  byPattern: Int32Array[]
  /** runs: the trips of one pattern and service, sorted by start. Run r is the trips runFirst[r] ..< runFirst[r + 1] */
  runFirst: Int32Array
  /** per pattern p, its runs: patternRuns[2 * p] ..< patternRuns[2 * p + 1] */
  patternRuns: Int32Array
}

export type Profiles = {
  /** per profile: arrival / departure offset (seconds from the trip start) at each stop position */
  arr: Int32Array[]
  dep: Int32Array[]
  /** per stop position: the latest any profile leaves it (a trip is there between its start and this long after) */
  maxDep: Int32Array
}

export type ScheduleRoute = {
  routeId: string
  /** the strings of the route's pack (shared by its routes) */
  strings: string[]
  patterns: Pattern[]
  /** where the lazily decoded parts are in the pack, and what to add to its service numbers */
  raw: { b: Uint8Array; profiles: number; trips: number; ids: number; end: number; services: number }
  profiles: Profiles | null
  trips: Trips | null
  tripIds: string[] | null
}

/** string number n (1-based) of a route, null for 0 */
export const routeString = (r: ScheduleRoute, n: number): string | null => (n > 0 ? r.strings[n - 1] ?? null : null)

/** Service days: service number -> the days it runs on, as bits from `base` (bit k of byte k >> 3 = the day base + k) */
export type Calendar = {
  base: number
  masks: Uint8Array[]
  /** service number -> mask number (the same number; kept for its length) */
  services: number[]
}

/** What the packs of a version add up to (see `decodePack`) */
export type Tables = {
  stops: string[]
  stopNumber: Map<string, number>
  /** per stop: 1 when every departure from it is in the packs (0: only some, the API must answer) */
  covered: number[]
  /** per stop: 1 when /realtime knows it */
  realtime: number[]
  /** per stop: the first day (days since 1970-01-01) the calendar of a pack serving it no longer reaches */
  stopEnd: number[]
  masks: Uint8Array[]
  /** per mask: the day its bit 0 stands for (until `calendarOf` puts them on one base) */
  maskBase: number[]
  routes: ScheduleRoute[]
  /** every route row: raw id -> the public route (line id, name, colours, type) */
  meta: Map<string, RouteRef>
  /** raw ids of the routes /realtime can name (the rows of the packs it knows) */
  liveRoutes: Set<string>
  /** the distinct stop lists, and for every pattern which one it has */
  seqs: Int32Array[]
  patternRoute: number[]
  patternIndex: number[]
  patternSeq: number[]
  /** the latest scheduled time of any trip, in seconds from its service day's start */
  maxSeconds: number
}

export const newTables = (): Tables => ({
  stops: [], stopNumber: new Map(), covered: [], realtime: [], stopEnd: [], masks: [], maskBase: [], routes: [], meta: new Map(),
  liveRoutes: new Set(), seqs: [], patternRoute: [], patternIndex: [], patternSeq: [], maxSeconds: 0,
})

const NO_FLAGS: Uint8Array[] = []
const NO_HEADSIGNS: Int32Array[] = []

/** Adds a pack to the tables */
export function decodePack(bytes: Uint8Array, t: Tables): void {
  const r = new Reader(bytes)
  const format = r.u()
  if (format !== FORMAT) throw new Error(`schedule: unsupported pack format ${format}`)
  const realtime = r.u() & 1
  t.maxSeconds = Math.max(t.maxSeconds, r.u())
  const STOPS = r.section(), COVERED = r.section(), CAL = r.section(), STRINGS = r.section(), STYLES = r.section(), SEQS = r.section()
  const ROUTES = r.section(), PATTERNS = r.section(), PROFILES = r.section(), TRIPS = r.section(), IDS = r.section()

  // Service days first: a stop is only answered while its pack's calendar lasts
  const base = CAL.u()
  const maskCount = CAL.u()
  const services = t.masks.length
  let days = 0
  for (let i = 0; i < maskCount; i++) {
    const m = CAL.section()
    const bits = m.b.subarray(m.pos, m.end)
    if (bits.length) days = Math.max(days, bits.length * 8 - Math.clz32(bits[bits.length - 1]) + 24)
    t.masks.push(bits)
    t.maskBase.push(base)
  }
  const end = base + days

  const stopCount = STOPS.u()
  const stop = new Int32Array(stopCount)
  for (let i = 0; i < stopCount; i++) {
    const id = STOPS.str()
    const covered = (COVERED.b[COVERED.pos + (i >> 3)] >> (i & 7)) & 1
    let n = t.stopNumber.get(id)
    if (n === undefined) {
      n = t.stops.length
      t.stopNumber.set(id, n)
      t.stops.push(id)
      t.covered.push(covered)
      t.realtime.push(realtime)
      t.stopEnd.push(end)
    } else {
      t.covered[n] &= covered
      t.realtime[n] |= realtime
      t.stopEnd[n] = Math.min(t.stopEnd[n], end)
    }
    stop[i] = n
  }

  const strings: string[] = []
  while (!STRINGS.done) strings.push(STRINGS.str())
  const string = (n: number) => (n > 0 ? strings[n - 1] ?? null : null)

  const styleCount = STYLES.u()
  const styles: [string | null, string | null, string | null, string | null][] = []
  for (let i = 0; i < styleCount; i++) styles.push([string(STYLES.u()), string(STYLES.u()), string(STYLES.u()), string(STYLES.u())])

  const seqCount = SEQS.u()
  const seqBase = t.seqs.length
  let prev = 0
  for (let i = 0; i < seqCount; i++) {
    const n = SEQS.u()
    const list = new Int32Array(n)
    for (let k = 0; k < n; k++) {
      prev += SEQS.z()
      list[k] = stop[prev]
    }
    t.seqs.push(list)
  }

  const routeCount = ROUTES.u()
  let id = ''
  let profiles = PROFILES.pos, trips = TRIPS.pos, ids = IDS.pos
  for (let i = 0; i < routeCount; i++) {
    const shared = ROUTES.u()
    id = id.slice(0, shared) + ROUTES.str()
    const line = ROUTES.u()
    const [shortName, type, color, textColor] = styles[ROUTES.u()]
    t.meta.set(id, { routeId: line ? strings[line - 1] : id, shortName, color, textColor, type: type as RouteRef['type'] })
    if (realtime) t.liveRoutes.add(id)
    const patternCount = ROUTES.u()
    const lengths = [ROUTES.u(), ROUTES.u(), ROUTES.u()]
    if (!patternCount) continue
    const patterns: Pattern[] = []
    for (let p = 0; p < patternCount; p++) {
      const seq = seqBase + PATTERNS.u()
      const stops = t.seqs[seq]
      const n = stops.length
      const bits = PATTERNS.u()
      const headsign = PATTERNS.u()
      let flags: Uint8Array, stopHeadsigns: Int32Array
      if (bits & 64) {
        flags = new Uint8Array(n)
        for (let k = 0; k < n; k++) flags[k] = PATTERNS.u()
      } else flags = NO_FLAGS[n] ??= new Uint8Array(n)
      if (bits & 128) {
        stopHeadsigns = new Int32Array(n)
        for (let k = 0; k < n; k++) stopHeadsigns[k] = PATTERNS.u()
      } else stopHeadsigns = NO_HEADSIGNS[n] ??= new Int32Array(n)
      patterns.push({ direction: (bits & 3) - 1, wheelchair: (bits >> 2) & 3, bikes: (bits >> 4) & 3, headsign, stops, flags, stopHeadsigns })
      t.patternRoute.push(t.routes.length)
      t.patternIndex.push(p)
      t.patternSeq.push(seq)
    }
    t.routes.push({
      routeId: id, strings, patterns,
      raw: { b: bytes, profiles, trips, ids, end: ids + lengths[2], services },
      profiles: null, trips: null, tripIds: null,
    })
    profiles += lengths[0]
    trips += lengths[1]
    ids += lengths[2]
  }
}

/** The service days of all packs on one base */
export function calendarOf(t: Tables): Calendar {
  const base = t.maskBase.reduce((a, b) => Math.min(a, b), Infinity)
  const masks = t.masks.map((m, i) => {
    const shift = t.maskBase[i] - base
    if (!shift || !m.length) return m
    const out = new Uint8Array(m.length + ((shift + 7) >> 3))
    for (let k = 0; k < m.length * 8; k++) if ((m[k >> 3] >> (k & 7)) & 1) out[(k + shift) >> 3] |= 1 << ((k + shift) & 7)
    return out
  })
  return { base: Number.isFinite(base) ? base : 0, masks, services: masks.map((_, i) => i) }
}

let counted = new Int32Array(0)
/** 0, 1, 2 … `n` of them: one list for all routes, never written to */
function counting(n: number): Int32Array {
  if (counted.length < n) {
    counted = new Int32Array(Math.max(n, 4096, counted.length * 2))
    for (let i = 0; i < counted.length; i++) counted[i] = i
  }
  return counted.subarray(0, n)
}

/** Profiles and trips of a route (decoded once) */
export function routeTrips(route: ScheduleRoute): { profiles: Profiles; trips: Trips } {
  if (route.profiles && route.trips) return { profiles: route.profiles, trips: route.trips }
  const raw = route.raw
  // `Reader.u` written out here and below, without a call or a helper that shares `q` (either is slow on a phone). Every stop time of the country
  // comes through here for the planner, and a call for each took a weak phone seconds
  const b = raw.b
  let q = raw.profiles
  let x = b[q++]
  if (x >= 0x80) { let m = 128, y; x &= 0x7f; do { y = b[q++]; x += (y & 0x7f) * m; m *= 128 } while (y >= 0x80) }
  const nProfiles = x
  const heads = new Int32Array(nProfiles)
  let longest = 0
  for (let p = 0; p < nProfiles; p++) {
    x = b[q++]
    if (x >= 0x80) { let m = 128, y; x &= 0x7f; do { y = b[q++]; x += (y & 0x7f) * m; m *= 128 } while (y >= 0x80) }
    heads[p] = x
    if (x >> 1 > longest) longest = x >> 1
  }
  const maxDep = new Int32Array(longest)
  const arr: Int32Array[] = new Array(nProfiles), dep: Int32Array[] = new Array(nProfiles)
  for (let p = 0; p < nProfiles; p++) {
    const n = heads[p] >> 1, dwells = heads[p] & 1
    // Without dwell times: departure(i) = departure(i-1) + travel[i-1], and the arrivals are the same
    const d = new Int32Array(n)
    let at = 0
    for (let k = 1; k < n; k++) {
      x = b[q++]
      if (x >= 0x80) { let m = 128, y; x &= 0x7f; do { y = b[q++]; x += (y & 0x7f) * m; m *= 128 } while (y >= 0x80) }
      at += x
      d[k] = at
      if (!dwells && at > maxDep[k]) maxDep[k] = at
    }
    dep[p] = d
    arr[p] = d
  }
  for (let p = 0; p < nProfiles; p++) {
    if (!(heads[p] & 1)) continue
    // departure(0) = start, arrival(0) = start - dwell[0]; arrival(i) = departure(i-1) + travel[i-1], departure(i) = arrival(i) + dwell[i]
    const n = heads[p] >> 1
    const d = dep[p], a = new Int32Array(n)
    let waited = 0
    for (let k = 0; k < n; k++) {
      x = b[q++]
      if (x >= 0x80) { let m = 128, y; x &= 0x7f; do { y = b[q++]; x += (y & 0x7f) * m; m *= 128 } while (y >= 0x80) }
      const dwell = x
      if (k === 0) a[0] = -dwell
      else {
        const at = d[k] + waited
        a[k] = at
        waited += dwell
        d[k] = at + dwell
        if (at + dwell > maxDep[k]) maxDep[k] = at + dwell
      }
    }
    arr[p] = a
  }
  if (q > raw.trips) throw new Error('schedule: truncated varint')

  const T = new Reader(raw.b, raw.trips, raw.ids)
  const runs = T.u()
  const runPattern = new Int32Array(runs), runService = new Int32Array(runs), runCount = new Int32Array(runs)
  let count = 0
  for (let i = 0; i < runs; i++) {
    runPattern[i] = T.u()
    runService[i] = T.u() + raw.services
    count += runCount[i] = T.u()
  }
  const pattern = new Int32Array(count), profile = new Int32Array(count), service = new Int32Array(count), start = new Int32Array(count)
  const order = counting(count)
  // Runs come sorted by pattern: a pattern's trips are one stretch, and so are its runs
  const first = new Int32Array(route.patterns.length).fill(-1), last = new Int32Array(route.patterns.length)
  const runFirst = new Int32Array(runs + 1), patternRuns = new Int32Array(route.patterns.length * 2)
  let i = 0, runStart = 0
  for (let k = 0; k < runs; k++) {
    const p = runPattern[k]
    runFirst[k] = i
    if (p < first.length && first[p] < 0) {
      first[p] = i
      patternRuns[2 * p] = k
    }
    const end = i + runCount[k]
    pattern.fill(p, i, end)
    service.fill(runService[k], i, end)
    if (i < end) {
      let at = (runStart += T.z())
      start[i++] = at
      q = T.pos
      while (i < end) {
        x = b[q++]
        if (x >= 0x80) { let m = 128, y; x &= 0x7f; do { y = b[q++]; x += (y & 0x7f) * m; m *= 128 } while (y >= 0x80) }
        at += x
        start[i++] = at
      }
      if (q > T.end) throw new Error('schedule: truncated varint')
      T.pos = q
    }
    if (p < last.length) {
      last[p] = i
      patternRuns[2 * p + 1] = k + 1
    }
  }
  runFirst[runs] = count
  const byPattern: Int32Array[] = route.patterns.map((_, p) => (first[p] < 0 ? order.subarray(0, 0) : order.subarray(first[p], last[p])))
  q = T.pos
  for (let k = 0; k < count; k++) {
    x = b[q++]
    if (x >= 0x80) { let m = 128, y; x &= 0x7f; do { y = b[q++]; x += (y & 0x7f) * m; m *= 128 } while (y >= 0x80) }
    profile[k] = x
  }
  if (q > T.end) throw new Error('schedule: truncated varint')
  route.profiles = { arr, dep, maxDep }
  route.trips = { count, pattern, profile, service, start, byPattern, runFirst, patternRuns }
  return { profiles: route.profiles, trips: route.trips }
}

/** An id around its last run of ASCII digits (at most 15): [where the digits start, where they end] */
function digitsOf(id: string): [number, number] {
  let end = id.length
  while (end > 0 && !(id.charCodeAt(end - 1) >= 48 && id.charCodeAt(end - 1) <= 57)) end--
  let start = end
  while (start > 0 && end - start < 15 && id.charCodeAt(start - 1) >= 48 && id.charCodeAt(start - 1) <= 57) start--
  return [start, end]
}

/** Trip ids of a route, in trip order (decoded once) */
export function routeTripIds(route: ScheduleRoute): string[] {
  if (route.tripIds) return route.tripIds
  const ID = new Reader(route.raw.b, route.raw.ids, route.raw.end)
  const ids: string[] = []
  let prev = ''
  while (!ID.done) {
    const m = ID.u()
    if (m === 0) {
      const k = ID.u()
      prev = prev.slice(0, k) + ID.str()
    } else {
      // The previous id with its number moved by a step, in as many digits
      const step = (m - 1) % 2 ? -m / 2 : (m - 1) / 2
      const [from, to] = digitsOf(prev)
      prev = prev.slice(0, from) + String(Number(prev.slice(from, to)) + step).padStart(to - from, '0') + prev.slice(to)
    }
    ids.push(prev)
  }
  route.tripIds = ids
  return ids
}

/** Whether service `svc` runs on the day `day` (days since 1970-01-01) */
export function runsOn(cal: Calendar, svc: number, day: number): boolean {
  const m = cal.masks[svc]
  const k = day - cal.base
  if (!m || k < 0) return false
  return ((m[k >> 3] >> (k & 7)) & 1) === 1
}
