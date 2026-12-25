import { routeTrips } from '../schedule/decode'
import { DETOUR, FOOTPATH_MAX_M, type Csr, type Network } from './network'
import { finish, type Steps } from '../slices'

/**
 * Lower bounds on "seconds from a stop to the destination", used to prune the search (./raptor.ts).
 * The graph is time-independent: an edge between consecutive stops of a pattern costs the fastest scheduled ride between them
 * on any day (no waiting), a footpath costs its walk at the fastest pace the query allows: the walk the search itself would
 * take (OpenStreetMap's where known, which is often shorter than the estimate), never more. Two ways to get the bounds:
 * - `exactBounds`: one backward Dijkstra from the destination per query (the default);
 * - `buildHubTable` + `hubBounds`: the "interchange to interchange" idea: distances to and from K hub stops are
 *   precomputed once, and a query combines them by the triangle inequality (ALT). Kept to measure it (shared/docs/planner.md).
 */

export const INF = 0x3fffffff

function* csr(n: number, edges: Map<number, number>, reversed: boolean): Steps<Csr> {
  const off = new Int32Array(n + 1)
  for (const key of edges.keys()) off[(reversed ? key % n : Math.floor(key / n)) + 1]++
  for (let i = 0; i < n; i++) off[i + 1] += off[i]
  const fill = off.slice(0, n)
  const to = new Int32Array(edges.size), w = new Int32Array(edges.size)
  yield
  let k = 0
  for (const [key, sec] of edges) {
    if (++k % 5000 === 0) yield
    const a = Math.floor(key / n), b = key % n
    const j = fill[reversed ? b : a]++
    to[j] = reversed ? a : b
    w[j] = sec
  }
  return { off, to, w }
}

const NONE = 0x7fffffff
/** The quickest ride between every two neighbouring stops, once per network (`minGraphSteps`: built ahead, in slices) */
export const minGraph = (net: Network) => net.minGraph ?? finish(minGraphSteps(net))
export function* minGraphSteps(net: Network): Steps<NonNullable<Network['minGraph']>> {
  if (net.minGraph) return net.minGraph
  const n = net.n
  const edges = new Map<number, number>()
  let done = 0
  for (const route of net.data.routes) {
    // (a pause costs too: one for so many, small as most are)
    if (++done % 16 === 0) yield
    const { profiles, trips } = routeTrips(route)
    const { byPattern, profile } = trips
    // The last pattern each profile was looked at for: trips come by pattern, and most share a few profiles
    const seen = new Int32Array(profiles.arr.length).fill(-1)
    for (let p = 0; p < route.patterns.length; p++) {
      const stops = route.patterns[p].stops, hops = stops.length - 1, of = byPattern[p]
      if (hops < 1 || !of.length) continue
      // The quickest of all its profiles, hop by hop, then the graph once
      const best = new Int32Array(hops).fill(NONE)
      for (let t = of[0], end = t + of.length; t < end; t++) {
        const f = profile[t]
        if (seen[f] === p) continue
        seen[f] = p
        const arr = profiles.arr[f], dep = profiles.dep[f]
        if (!arr || arr.length <= hops) continue
        for (let k = 0; k < hops; k++) {
          const sec = arr[k + 1] - dep[k]
          if (sec < best[k]) best[k] = sec
        }
      }
      for (let k = 0; k < hops; k++) {
        const a = stops[k], b = stops[k + 1]
        if (best[k] === NONE || a === b || a >= n || b >= n) continue
        const sec = best[k] > 0 ? best[k] : 0
        const e = a * n + b
        const old = edges.get(e)
        if (old === undefined || sec < old) edges.set(e, sec)
      }
    }
  }
  const fwd = yield* csr(n, edges, false)
  yield
  const rev = yield* csr(n, edges, true)
  return (net.minGraph ??= { fwd, rev })
}

let heapKey = new Int32Array(0), heapStop = new Int32Array(0)
/**
 * Dijkstra over ride edges of `g` plus footpaths (symmetric) at `secPerM`; `out` gets seconds from the sources (INF = unreachable).
 * `secPerM` is per estimate metre, as in the search: a known walk costs walk / `detour` x secPerM, an unknown one its straight
 * line x secPerM; a pair with no walk is no edge. `quicker`: rides into a stop that today beat the graph's (`Timetable.quicker`).
 */
export function dijkstra(net: Network, g: Csr, sources: ArrayLike<number>, sourceSec: ArrayLike<number>, secPerM: number, out: Int32Array, maxWalkM = FOOTPATH_MAX_M, detour = DETOUR, quicker: Map<number, number[]> | null = null) {
  out.fill(INF)
  // binary heap of (key, stop) with lazy deletion, in reused typed arrays
  let extra = 0
  if (quicker) for (const q of quicker.values()) extra += q.length >> 1
  const g2 = g.to.length + net.fpTo.length + sources.length + extra + 1
  if (heapKey.length < g2) {
    heapKey = new Int32Array(g2)
    heapStop = new Int32Array(g2)
  }
  const hk = heapKey, hs = heapStop
  let size = 0
  const push = (key: number, s: number) => {
    let i = size++
    while (i > 0) {
      const p = (i - 1) >> 1
      if (hk[p] <= key) break
      hk[i] = hk[p]
      hs[i] = hs[p]
      i = p
    }
    hk[i] = key
    hs[i] = s
  }
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i], d = Math.ceil(sourceSec[i])
    if (d < out[s]) {
      out[s] = d
      push(d, s)
    }
  }
  const { fpOff, fpTo, fpDist, fpWalk } = net
  while (size) {
    const key = hk[0], s = hs[0]
    size--
    if (size) {
      const lk = hk[size], ls = hs[size]
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= size) break
        if (c + 1 < size && hk[c + 1] < hk[c]) c++
        if (hk[c] >= lk) break
        hk[i] = hk[c]
        hs[i] = hs[c]
        i = c
      }
      hk[i] = lk
      hs[i] = ls
    }
    if (key > out[s]) continue
    for (let j = g.off[s]; j < g.off[s + 1]; j++) {
      const d = key + g.w[j], v = g.to[j]
      if (d < out[v]) {
        out[v] = d
        push(d, v)
      }
    }
    const q = quicker?.get(s)
    if (q)
      for (let j = 0; j < q.length; j += 2) {
        const d = key + q[j + 1], v = q[j]
        if (d < out[v]) {
          out[v] = d
          push(d, v)
        }
      }
    for (let j = fpOff[s]; j < fpOff[s + 1]; j++) {
      const w = fpWalk[j]
      if (w < 0 || fpDist[j] > maxWalkM) continue
      const d = key + Math.floor((w > 0 ? w / detour : fpDist[j]) * secPerM), v = fpTo[j]
      if (d < out[v]) {
        out[v] = d
        push(d, v)
      }
    }
  }
}

/**
 * Exact lower bounds to the destination: `egress` stops with their walking seconds to it; `detour`: the factor in `secPerM`;
 * `quicker`: the day's rides that beat the timetable (`Timetable.quicker`), so the bounds hold with live times too
 */
export function exactBounds(net: Network, egress: ArrayLike<number>, egressSec: ArrayLike<number>, secPerM: number, detour = DETOUR, quicker: Map<number, number[]> | null = null, out = new Int32Array(net.n)): Int32Array {
  dijkstra(net, minGraph(net).rev, egress, egressSec, secPerM, out, FOOTPATH_MAX_M, detour, quicker)
  return out
}

// ---- hub table (the "interchange to interchange estimates" experiment)

export type HubTable = {
  hubs: Int32Array
  /** the pace the table's footpaths assume, per metre walked: valid as a bound for any walker no faster */
  secPerM: number
  /** per hub: seconds from every stop to the hub, and from the hub to every stop (65535 = unreachable) */
  to: Uint16Array[]
  from: Uint16Array[]
}

/** The K stops with the most patterns through them, one per station */
export function pickHubs(net: Network, k: number): Int32Array {
  const count = new Int32Array(net.n)
  for (const r of net.data.routes) for (const p of r.patterns) for (const s of p.stops) if (s < net.n) count[s]++
  const best = new Map<number, number>()
  for (let s = 0; s < net.n; s++) {
    if (!net.usable[s]) continue
    const b = best.get(net.station[s])
    if (b === undefined || count[s] > count[b]) best.set(net.station[s], s)
  }
  return Int32Array.from([...best.values()].sort((a, b) => count[b] - count[a]).slice(0, k))
}

export function buildHubTable(net: Network, k: number, maxKmh = 8): HubTable {
  const g = minGraph(net)
  const hubs = pickHubs(net, k)
  const secPerM = 3.6 / maxKmh // (per metre walked, no detour factor: a bound for every setting)
  const tmp = new Int32Array(net.n)
  const pack = () => Uint16Array.from(tmp, (x) => Math.min(x, 65_535))
  const to: Uint16Array[] = [], from: Uint16Array[] = []
  for (const h of hubs) {
    dijkstra(net, g.rev, [h], [0], secPerM, tmp, FOOTPATH_MAX_M, 1)
    to.push(pack())
    dijkstra(net, g.fwd, [h], [0], secPerM, tmp, FOOTPATH_MAX_M, 1)
    from.push(pack())
  }
  return { hubs, secPerM, to, from }
}

/** Lower bounds to the destination from the hub table: max over hubs of d(s,h) - d(e,h) and d(h,e) - d(h,s), min over egress stops e */
export function hubBounds(net: Network, table: HubTable, egress: ArrayLike<number>, egressSec: ArrayLike<number>, out = new Int32Array(net.n)): Int32Array {
  out.fill(0)
  const n = net.n
  for (let h = 0; h < table.hubs.length; h++) {
    const to = table.to[h], from = table.from[h]
    let c1 = INF, c2 = INF
    for (let i = 0; i < egress.length; i++) {
      const e = egress[i]
      c1 = to[e] === 65_535 ? -INF : Math.min(c1, egressSec[i] - to[e])
      if (from[e] !== 65_535) c2 = Math.min(c2, from[e] + egressSec[i])
    }
    if (c1 > -INF && c1 < INF)
      for (let s = 0; s < n; s++) {
        const v = to[s]
        if (v !== 65_535 && v + c1 > out[s]) out[s] = v + c1
      }
    if (c2 < INF)
      for (let s = 0; s < n; s++) {
        const v = from[s]
        if (v !== 65_535 && c2 - v > out[s]) out[s] = c2 - v
      }
  }
  // An egress stop is never further than its own walk
  for (let i = 0; i < egress.length; i++) if (out[egress[i]] > egressSec[i]) out[egress[i]] = Math.floor(egressSec[i])
  return out
}
