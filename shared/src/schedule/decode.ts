/**
 * Decoder for the offline schedule shards (server/docs/schedule-format.md, format 1).
 * Patterns are decoded up front (they are small and build the stop index); a route's travel profiles, trips and trip ids
 * are decoded the first time a departure lookup needs that route.
 */

export const FORMAT = 1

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
  /** varint length + bytes, as a sub-reader */
  section(): Reader {
    const len = this.u()
    const r = new Reader(this.b, this.pos, this.pos + len)
    this.pos += len
    return r
  }
  str(): string {
    const len = this.u()
    const s = utf8.decode(this.b.subarray(this.pos, this.pos + len))
    this.pos += len
    return s
  }
  get done() {
    return this.pos >= this.end
  }
}

export type Pattern = {
  direction: number
  wheelchair: number
  bikes: number
  /** string number (0 = none) of the trip headsign */
  headsign: number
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
}

export type Profiles = {
  /** per profile: arrival / departure offset (seconds from the trip start) at each stop position */
  arr: Int32Array[]
  dep: Int32Array[]
}

export type ScheduleRoute = {
  routeId: string
  strings: string[]
  patterns: Pattern[]
  /** lazily decoded parts (raw sections kept until then) */
  raw: { TR: Reader; DW: Reader; PR: Reader; T: Reader; ID: Reader } | null
  profiles: Profiles | null
  trips: Trips | null
  tripIds: string[] | null
}

/** string number n (1-based) of a route, null for 0 */
export const routeString = (r: ScheduleRoute, n: number): string | null => (n > 0 ? r.strings[n - 1] ?? null : null)

export function decodeShard(bytes: Uint8Array): ScheduleRoute[] {
  const r = new Reader(bytes)
  const format = r.u()
  if (format !== FORMAT) throw new Error(`schedule: unsupported shard format ${format}`)
  const count = r.u()
  const routes: ScheduleRoute[] = []
  for (let i = 0; i < count; i++) {
    const routeId = r.str()
    const S = r.section(), P = r.section(), TR = r.section(), DW = r.section(), PR = r.section(), T = r.section(), ID = r.section()
    const strings: string[] = []
    while (!S.done) strings.push(S.str())
    const patterns: Pattern[] = []
    const np = P.u()
    for (let p = 0; p < np; p++) {
      const dw = P.u()
      const bikes = P.u()
      const headsign = P.u()
      const n = P.u()
      const stops = new Int32Array(n), flags = new Uint8Array(n), stopHeadsigns = new Int32Array(n)
      for (let k = 0; k < n; k++) {
        stops[k] = P.u()
        flags[k] = P.u()
        stopHeadsigns[k] = P.u()
      }
      patterns.push({ direction: Math.floor(dw / 4), wheelchair: dw % 4, bikes, headsign, stops, flags, stopHeadsigns })
    }
    routes.push({ routeId, strings, patterns, raw: { TR, DW, PR, T, ID }, profiles: null, trips: null, tripIds: null })
  }
  return routes
}

/** Profiles and trips of a route (decoded once) */
export function routeTrips(route: ScheduleRoute): { profiles: Profiles; trips: Trips } {
  if (route.profiles && route.trips) return { profiles: route.profiles, trips: route.trips }
  const raw = route.raw!
  const TR = new Reader(raw.TR.b, raw.TR.pos, raw.TR.end)
  const DW = new Reader(raw.DW.b, raw.DW.pos, raw.DW.end)
  const PR = new Reader(raw.PR.b, raw.PR.pos, raw.PR.end)
  const T = new Reader(raw.T.b, raw.T.pos, raw.T.end)
  const arr: Int32Array[] = [], dep: Int32Array[] = []
  const nProfiles = PR.u()
  for (let p = 0; p < nProfiles; p++) {
    const n = PR.u()
    const travel: number[] = []
    for (let k = 0; k < n - 1; k++) travel.push(TR.u())
    const a = new Int32Array(n), d = new Int32Array(n)
    for (let k = 0; k < n; k++) {
      const dwell = DW.u()
      // departure(0) = start, arrival(0) = start - dwell[0]; arrival(i) = departure(i-1) + travel[i-1], departure(i) = arrival(i) + dwell[i]
      if (k === 0) {
        d[0] = 0
        a[0] = -dwell
      } else {
        a[k] = d[k - 1] + travel[k - 1]
        d[k] = a[k] + dwell
      }
    }
    arr.push(a)
    dep.push(d)
  }
  const count = T.u()
  const pattern = new Int32Array(count), profile = new Int32Array(count), service = new Int32Array(count), start = new Int32Array(count)
  const perPattern: number[][] = route.patterns.map(() => [])
  for (let i = 0; i < count; i++) {
    pattern[i] = T.u()
    profile[i] = T.u()
    service[i] = T.u()
    start[i] = T.u()
    perPattern[pattern[i]]?.push(i)
  }
  route.profiles = { arr, dep }
  route.trips = { count, pattern, profile, service, start, byPattern: perPattern.map((l) => Int32Array.from(l)) }
  return { profiles: route.profiles, trips: route.trips }
}

/** Trip ids of a route, in trip order (front-coded in the shard; decoded once) */
export function routeTripIds(route: ScheduleRoute): string[] {
  if (route.tripIds) return route.tripIds
  const raw = route.raw!
  const ID = new Reader(raw.ID.b, raw.ID.pos, raw.ID.end)
  const ids: string[] = []
  let prev = ''
  while (!ID.done) {
    const k = ID.u()
    prev = prev.slice(0, k) + ID.str()
    ids.push(prev)
  }
  route.tripIds = ids
  return ids
}

/** Calendar file: service number -> mask of service days */
export type Calendar = { base: number; masks: string[]; services: number[] }

/** Whether service `svc` runs on the day `day` (days since 1970-01-01) */
export function runsOn(cal: Calendar, svc: number, day: number): boolean {
  const m = cal.services[svc]
  if (m == null || m < 0) return false
  const hex = cal.masks[m]
  const k = day - cal.base
  if (k < 0 || !hex) return false
  const nibble = hex.length - 1 - (k >> 2)
  if (nibble < 0) return false
  return ((parseInt(hex[nibble], 16) >> (k & 3)) & 1) === 1
}

/** fnv1a32 over UTF-8, the route -> bucket hash the server uses */
export function bucketOf(routeId: string, buckets = 64): number {
  let h = 2166136261
  for (const c of new TextEncoder().encode(routeId)) {
    h ^= c
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) % buckets
}
