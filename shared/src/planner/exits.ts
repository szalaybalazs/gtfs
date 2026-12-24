import { FOOTPATH_MAX_M, metres, type Network } from './network'

/**
 * Metro exits for the planner: the schedule's exits file (server/docs/schedule-format.md, "Exits"), decoded, and put on the
 * network by `applyWalks` (./walks.ts). A metro platform is left through an exit, not at its point: a walk between two
 * stops that the file lists gets the platform's seconds at that exit on top of the walk's metres, a change inside a station
 * takes at least its published seconds, and a journey's ends walk to the best exit (./plan.ts). Without the file every stop
 * is a point, as before. Mirrored by iOS (Models/Planner/PlannerExits.swift).
 */

/** An exit of a metro station. `station`: the station's place in the file, `index`: the exit's place in its station's list */
export type ExitRef = { station: number; index: number; label: string; /** without a letter: the place BKK names it by ("Sütő utca"), or '' */ name: string; lift: boolean; lat: number; lon: number; /** for `KnownWalks` */ key: string }
type Link = { exit: number; out: number; in: number }
export type ExitsTable = {
  stations: {
    id: string
    exits: ExitRef[]
    /** `walks`: (exit, the stops whose walk from this platform starts at that exit) */
    platforms: { stopId: string; links: Link[]; walks: [number, string[]][] }[]
    /** (platform, platform, seconds there, seconds back) */
    changes: [number, number, number, number][]
  }[]
}

const LIFT = 2
/** How a router's answer for a walk to or from an exit is named in `KnownWalks` (by position, to about 10 cm) */
export const exitKey = (lat: number, lon: number) => `exit:${Math.round(lat * 1e6)},${Math.round(lon * 1e6)}`

/** Throws when the file is not one this code reads */
export function decodeExits(text: string): ExitsTable {
  const doc = JSON.parse(text) as { v: number; stations: [string, number, number, [number, number, string, number, string?][], [string, number[][], [number, string[]][]][], number[][]][] }
  if (doc.v !== 1) throw new Error('exits: unknown version')
  return {
    stations: doc.stations.map(([id, lat, lon, exits, platforms, changes], station) => ({
      id,
      exits: exits.map(([dLat, dLon, label, flags, name], index) => {
        const la = lat + dLat / 1e6, lo = lon + dLon / 1e6
        return { station, index, label: label ?? '', name: name ?? '', lift: (flags & LIFT) !== 0, lat: la, lon: lo, key: exitKey(la, lo) }
      }),
      platforms: platforms.map(([stopId, links, walks]) => ({
        stopId,
        // (a link with no way in either direction is none)
        links: links.map(([exit, out, back]) => ({ exit, out, in: back ?? out })).filter((l) => l.exit >= 0 && l.exit < exits.length && (l.out >= 0 || l.in >= 0)),
        walks: walks ?? [],
      })),
      changes: (changes ?? []).map(([a, b, ab, ba]) => [a, b, ab, ba ?? ab]),
    })),
  }
}

/** The exits as the network holds them. A platform's `links` are the exits a journey's end may use: lifts only when it has nothing else; `out` / `in` are the other direction's seconds where the file has -1 */
export type NetExits = {
  refs: ExitRef[]
  platforms: { stop: number; links: Link[] }[]
  /** per stop: its place in `platforms`, -1 when it is not a metro platform with exits */
  platform: Int32Array
}

/**
 * Puts the exits on the network: the pairs the walk lists name become footpaths (also when the stops are further apart than
 * FOOTPATH_MAX_M), with the seconds at the listed exit of each end that lists them (`fpAdd`: `out` where the walk leaves,
 * `in` where it arrives) and the straight line between the ends walked between as their `fpDist`; a change inside a station
 * gets its seconds as the least it takes (`fpMin`). Returns the footpaths with no way in their direction (to be closed once
 * the walks are on). Called by `applyWalks` before the walks file's metres are set.
 */
export function applyExits(net: Network, x: ExitsTable): number[] {
  const num = (id: string) => {
    const s = net.data.stopNumber.get(id)
    return s !== undefined && s < net.n && net.usable[s] ? s : -1
  }
  const refs: ExitRef[] = []
  const platforms: NetExits['platforms'] = []
  const platform = new Int32Array(net.n).fill(-1)
  // (from, to, exit, out, in) of each listed end, and (from, to, seconds) of each change
  const ends: number[] = [], mins: number[] = []
  for (const st of x.stations) {
    const first = refs.length
    for (const e of st.exits) refs.push(e)
    for (const p of st.platforms) {
      const s = num(p.stopId)
      if (s < 0) continue
      const links = p.links.map((l) => ({ exit: first + l.exit, out: l.out < 0 ? l.in : l.out, in: l.in < 0 ? l.out : l.in }))
      const usual = links.some((l) => !refs[l.exit].lift) ? links.filter((l) => !refs[l.exit].lift) : links
      if (usual.length && platform[s] < 0) {
        platform[s] = platforms.length
        platforms.push({ stop: s, links: usual })
      }
      for (const [exit, ids] of p.walks) {
        const l = links.find((k) => k.exit === first + exit)
        for (const id of ids) {
          const o = num(id)
          if (o >= 0 && o !== s) ends.push(s, o, first + exit, l ? l.out : -1, l ? l.in : -1)
        }
      }
    }
    for (const [a, b, ab, ba] of st.changes) {
      const sa = st.platforms[a] ? num(st.platforms[a].stopId) : -1, sb = st.platforms[b] ? num(st.platforms[b].stopId) : -1
      if (sa >= 0 && sb >= 0 && sa !== sb) mins.push(sa, sb, ab, sb, sa, ba)
    }
  }
  const index = (a: number, b: number) => {
    for (let j = net.fpOff[a]; j < net.fpOff[a + 1]; j++) if (net.fpTo[j] === b) return j
    return -1
  }
  // The listed pairs that are no footpath yet, both ways, after each stop's own
  const extra = new Map<number, number[]>()
  let added = 0
  const want = (a: number, b: number) => {
    if (index(a, b) >= 0) return
    const list = extra.get(a)
    if (list?.includes(b)) return
    if (list) list.push(b)
    else extra.set(a, [b])
    added++
  }
  for (let k = 0; k < ends.length; k += 5) {
    want(ends[k], ends[k + 1])
    want(ends[k + 1], ends[k])
  }
  if (added) {
    const n = net.n, size = net.fpTo.length + added
    const off = new Int32Array(n + 1), to = new Int32Array(size), dist = new Float32Array(size), walk = new Float32Array(size)
    let at = 0
    for (let s = 0; s < n; s++) {
      off[s] = at
      for (let j = net.fpOff[s]; j < net.fpOff[s + 1]; j++) {
        to[at] = net.fpTo[j]
        dist[at] = net.fpDist[j]
        walk[at++] = net.fpWalk[j]
      }
      for (const b of extra.get(s) ?? []) {
        to[at] = b
        dist[at++] = metres(net.lat[s], net.lon[s], net.lat[b], net.lon[b])
      }
    }
    off[n] = at
    net.fpOff = off
    net.fpTo = to
    net.fpDist = dist
    net.fpWalk = walk
  }
  const size = net.fpTo.length
  net.fpAdd = new Int32Array(size)
  net.fpMin = new Int32Array(size)
  net.fpFromExit = new Int32Array(size).fill(-1)
  net.fpToExit = new Int32Array(size).fill(-1)
  const closed: number[] = []
  for (let k = 0; k < ends.length; k += 5) {
    const a = ends[k], b = ends[k + 1], exit = ends[k + 2], out = ends[k + 3], back = ends[k + 4]
    const j = index(a, b), r = index(b, a)
    if (net.fpFromExit[j] >= 0) continue // (listed twice: the first counts)
    net.fpFromExit[j] = exit
    net.fpToExit[r] = exit
    if (out < 0) closed.push(j)
    else net.fpAdd[j] += out
    if (back < 0) closed.push(r)
    else net.fpAdd[r] += back
  }
  // The straight line of such a pair is the one between the ends walked between (an exit, or the other stop's point)
  for (let s = 0; s < net.n; s++)
    for (let j = net.fpOff[s]; j < net.fpOff[s + 1]; j++) {
      const from = net.fpFromExit[j], to = net.fpToExit[j]
      if (from < 0 && to < 0) continue
      const b = net.fpTo[j]
      const d = metres(from < 0 ? net.lat[s] : refs[from].lat, from < 0 ? net.lon[s] : refs[from].lon, to < 0 ? net.lat[b] : refs[to].lat, to < 0 ? net.lon[b] : refs[to].lon)
      net.fpDist[j] = Math.min(d, FOOTPATH_MAX_M)
    }
  for (let k = 0; k < mins.length; k += 3) {
    const j = index(mins[k], mins[k + 1])
    if (j < 0) continue
    if (mins[k + 2] < 0) closed.push(j)
    else net.fpMin[j] = mins[k + 2]
  }
  net.exits = { refs, platforms, platform }
  return closed
}
