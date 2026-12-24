import { finish, type Steps } from '../slices'
import { applyExits, type ExitsTable } from './exits'
import { metres, type Network } from './network'
import type { Journey, KnownWalks, Place, StopRef } from './plan'

/**
 * Real walking distances for the planner (shared/docs/planner.md, "Walking").
 * - Between nearby stops: the schedule's walks file (server/docs/schedule-format.md, "Walks"), from OpenStreetMap, put into
 *   the network by `applyWalks`. Without it (or for a stop it doesn't place) the straight line x detour is used.
 * - From the origin and to the destination: a router the app installs (`setWalkRouter`; the web app asks an OSM foot router).
 *   A plan is made with what is known, the walks it uses are asked for, and it is planned again with the answers
 *   (`missingWalks`, `fetchWalks`, `knownWalks`). Without a router (Android for now) those walks stay estimated.
 */

// ---- The walks file

export type WalkTable = { ids: string[]; a: Int32Array; b: Int32Array; m: Int32Array }

export const decodeWalks = (bytes: Uint8Array): WalkTable => finish(decodeWalksSteps(bytes))
export function* decodeWalksSteps(bytes: Uint8Array): Steps<WalkTable> {
  let pos = 0
  const u = () => {
    let r = 0, mul = 1, b: number
    do {
      b = bytes[pos++]
      r += (b & 0x7f) * mul
      mul *= 128
    } while (b & 0x80)
    return r
  }
  if (u() !== 1) throw new Error('walks: unknown version')
  const count = u()
  const ids: string[] = []
  let prev = ''
  for (let i = 0; i < count; i++) {
    if (i % 200 === 0) yield
    const shared = u(), len = u()
    // (stop ids are plain ASCII; a decoder's call for each was slow on Android)
    const id = prev.slice(0, shared) + String.fromCharCode(...bytes.subarray(pos, pos + len))
    pos += len
    ids.push(id)
    prev = id
  }
  const a: number[] = [], b: number[] = [], m: number[] = []
  for (let i = 0; i < count; i++) {
    if (i % 200 === 0) yield
    let j = i
    for (let k = u(); k > 0; k--) {
      j += u() + 1
      a.push(i)
      b.push(j)
      m.push(u())
    }
  }
  return { ids, a: Int32Array.from(a), b: Int32Array.from(b), m: Int32Array.from(m) }
}

/**
 * Puts the file's walks on the network's footpaths (both ways; 0 metres in the file = no walk). With the metro exits (`exits`,
 * ./exits.ts) first the pairs they list become footpaths, with the exits' seconds; either file may be missing (null).
 */
export const applyWalks = (net: Network, t: WalkTable | null, exits: ExitsTable | null = null): void => finish(walkSteps(net, t, exits))
export function* walkSteps(net: Network, t: WalkTable | null, exits: ExitsTable | null = null): Steps<void> {
  const closed = exits ? applyExits(net, exits) : []
  yield
  if (t) yield* setWalks(net, t)
  // (no way inside the station in that direction)
  for (const j of closed) net.fpWalk[j] = -1
}

function* setWalks(net: Network, t: WalkTable): Steps<void> {
  const num = t.ids.map((id) => net.data.stopNumber.get(id) ?? -1)
  const set = (from: number, to: number, m: number) => {
    for (let j = net.fpOff[from]; j < net.fpOff[from + 1]; j++) if (net.fpTo[j] === to) net.fpWalk[j] = m > 0 ? m : -1
  }
  for (let k = 0; k < t.a.length; k++) {
    if (k % 1000 === 0) yield
    const x = num[t.a[k]], y = num[t.b[k]]
    if (x < 0 || y < 0 || x >= net.n || y >= net.n) continue
    set(x, y, t.m[k])
    set(y, x, t.m[k])
  }
}

// ---- Walks at the ends, from a router

type Point = { lat: number; lon: number }
/** Walking metres for each pair (null: no route found); throws when the router can't be reached */
export type WalkRouter = (pairs: [Point, Point][]) => Promise<(number | null)[]>

let router: WalkRouter | null = null
export const setWalkRouter = (r: WalkRouter | null) => (router = r)

/** Answers by pair, ~10 m precision; null = the router found no route (estimated then) */
const cache = new Map<string, number | null>()
const MAX_CACHE = 2000
const at = (p: Point) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`
const keyOf = (a: Point, b: Point) => `${at(a)}>${at(b)}`
/** After a failure (offline) no request for this long */
const RETRY_MS = 2 * 60_000
let failedAt = 0

const cached = (a: Point, b: Point) => cache.get(keyOf(a, b)) ?? undefined

/** What is known for a query's ends, as `PlanQuery.walks` */
export function knownWalks(net: Network, from: Place, to: Place): KnownWalks | null {
  if (!cache.size) return null
  const stop = (id: string): Point | null => {
    const s = net.data.stopNumber.get(id)
    return s === undefined || Number.isNaN(net.lat[s]) ? null : { lat: net.lat[s], lon: net.lon[s] }
  }
  // A stop by its id, a metro exit by its key (exits.ts `exitKey`: its position)
  const end = (key: string): Point | null => {
    if (!key.startsWith('exit:')) return stop(key)
    const [lat, lon] = key.slice(5).split(',').map((n) => Number(n) / 1e6)
    return { lat, lon }
  }
  return {
    access: { get: (id) => { const p = end(id); return p ? cached(from, p) : undefined } },
    egress: { get: (id) => { const p = end(id); return p ? cached(p, to) : undefined } },
    direct: cached(from, to),
  }
}

/** An exit where `knownWalks` will look for it: its position to the precision of its key */
const exitPoint = (e: { key: string }): Point => {
  const [lat, lon] = e.key.slice(5).split(',').map((n) => Number(n) / 1e6)
  return { lat, lon }
}

/** Besides the exit a plan chose by the straight line, this many of a platform's next best ones are measured, so the best one by the streets is found */
const OTHER_EXITS = 3
/** Seconds a straight metre takes, about: only to tell which exits are worth measuring */
const S_PER_M = (1.3 * 3.6) / 5

/** The exits of this platform worth measuring to or from a place: `OTHER_EXITS` + 1 at most, by the straight line and their seconds */
function exitsWorth(net: Network, stopId: string | null | undefined, place: Point, entering: boolean): Point[] {
  const s = stopId == null ? undefined : net.data.stopNumber.get(stopId), x = net.exits
  if (!x || s === undefined || s >= net.n || x.platform[s] < 0) return []
  return x.platforms[x.platform[s]].links
    .map((l) => ({ e: x.refs[l.exit], s: metres(place.lat, place.lon, x.refs[l.exit].lat, x.refs[l.exit].lon) * S_PER_M + (entering ? l.in : l.out) }))
    .sort((a, b) => a.s - b.s)
    .slice(0, OTHER_EXITS + 1)
    .map(({ e }) => exitPoint(e))
}

/** The walks at the ends of these journeys that the router hasn't answered yet (none without a router); with `net` also those to the next best metro exits */
export function missingWalks(journeys: Journey[], net?: Network | null): [Point, Point][] {
  if (!router || Date.now() - failedAt < RETRY_MS) return []
  const out = new Map<string, [Point, Point]>()
  for (const j of journeys)
    for (const l of j.legs) {
      if (l.kind !== 'walk' || l.role === 'transfer') continue
      // (to and from a metro platform's exit, where the walk uses one)
      const a: Point = l.fromExit ? exitPoint(l.fromExit) : (l.from as Place | StopRef), b: Point = l.toExit ? exitPoint(l.toExit) : (l.to as Place | StopRef)
      // (a stop picked as the end: its platform is the end, nothing to walk)
      if (at(a) === at(b)) continue
      const want = (a: Point, b: Point) => {
        const k = keyOf(a, b)
        if (!cache.has(k)) out.set(k, [a, b])
      }
      want(a, b)
      if (!net) continue
      if (l.fromExit) for (const e of exitsWorth(net, (l.from as StopRef).stopId, b, false)) want(e, b)
      if (l.toExit) for (const e of exitsWorth(net, (l.to as StopRef).stopId, a, true)) want(a, e)
    }
  return [...out.values()]
}

/** Asks the router; true when something new was learnt */
export async function fetchWalks(pairs: [Point, Point][]): Promise<boolean> {
  if (!router || !pairs.length) return false
  let answers: (number | null)[]
  try {
    answers = await router(pairs)
  } catch {
    failedAt = Date.now()
    return false
  }
  if (cache.size + pairs.length > MAX_CACHE) cache.clear()
  pairs.forEach(([a, b], i) => cache.set(keyOf(a, b), answers[i] ?? null))
  return answers.some((m) => m != null)
}
