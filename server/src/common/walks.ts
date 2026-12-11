import { readOsmPbf } from "./osmPbf.ts";

// Real walking distances between nearby stops, for the journey planner's changes (shared/docs/planner.md, "Walking").
// - A walking graph is made from an OpenStreetMap extract of Budapest (`buildWalkGraph`): every way a pedestrian may use,
//   as node sequences. It is kept in S3 and rebuilt about once a month (jobs/walkGraph.ts).
// - At every import, `stopWalks` snaps each stop to the nearest walkable segment and walks the graph from it to every stop
//   within FOOTPATH_MAX_M in a straight line (the pairs the planner may change between), `encodeWalks` writes the table
//   clients download (server/docs/schedule-format.md, "Walks").

/** The planner's footpaths reach this far in a straight line (shared/src/planner/network.ts FOOTPATH_MAX_M), plus a margin */
export const WALK_PAIR_M = 405;
/** Walks longer than this count as "no walk" (the river with no bridge near, a fenced railway yard…) */
export const WALK_LIMIT_M = 1500;
/** A stop further than this from any walkable way is left out (its changes stay estimated) */
const SNAP_M = 100;

const M_PER_DEG = 111_195;
const RAD = Math.PI / 180;
/** Straight-line metres, the planner's formula (equirectangular) */
export function metres(lat1: number, lon1: number, lat2: number, lon2: number) {
  const dy = (lat2 - lat1) * M_PER_DEG;
  const dx = (lon2 - lon1) * M_PER_DEG * Math.cos(((lat1 + lat2) / 2) * RAD);
  return Math.sqrt(dx * dx + dy * dy);
}

// ---- The walking graph

export type WalkGraph = {
  /** node positions in 1e-7 degrees */
  lat7: Int32Array;
  lon7: Int32Array;
  /** ways as node sequences: way w is nodes[wayOff[w] .. wayOff[w + 1]) */
  wayOff: Int32Array;
  nodes: Int32Array;
};

const WALKABLE = new Set([
  "footway", "path", "pedestrian", "steps", "living_street", "residential", "service", "unclassified", "road", "track",
  "tertiary", "tertiary_link", "secondary", "secondary_link", "primary", "primary_link", "trunk", "trunk_link",
  "cycleway", "bridleway", "corridor", "platform", "elevator",
]);
const FOOT_YES = new Set(["yes", "designated", "permissive", "destination"]);
/** May someone on foot use this way? (OSM tags; the usual foot-routing rules, simplified) */
function walkable(tag: (k: string) => string | undefined) {
  const foot = tag("foot");
  if (foot === "no" || foot === "private" || foot === "use_sidepath") return false;
  const hw = tag("highway");
  const platform = tag("railway") === "platform" || tag("public_transport") === "platform";
  if (!(hw && WALKABLE.has(hw)) && !platform) return false;
  const access = tag("access");
  if ((access === "no" || access === "private") && !FOOT_YES.has(foot ?? "")) return false;
  return true;
}

/** The walking graph of an OSM PBF extract */
export function buildWalkGraph(pbf: Uint8Array): WalkGraph {
  // Every node's position (the extract is sorted: nodes first, by id), then the walkable ways
  let ids = new Float64Array(1 << 20), lat = new Int32Array(1 << 20), lon = new Int32Array(1 << 20);
  let count = 0, sorted = true;
  const wayRefs: number[][] = [];
  readOsmPbf(pbf, {
    node(id, la, lo) {
      if (count === ids.length) {
        const grow = <T extends Float64Array | Int32Array>(a: T): T => {
          const b = new (a.constructor as any)(a.length * 2);
          b.set(a);
          return b;
        };
        ids = grow(ids);
        lat = grow(lat);
        lon = grow(lon);
      }
      if (count && id <= ids[count - 1]) sorted = false;
      ids[count] = id;
      lat[count] = la;
      lon[count] = lo;
      count++;
    },
    way(_id, tag, refs) {
      if (refs.length > 1 && walkable(tag)) wayRefs.push(refs);
    },
  });
  let order: Int32Array | null = null;
  if (!sorted) {
    order = Int32Array.from({ length: count }, (_, i) => i).sort((a, b) => ids[a] - ids[b]);
    ids = Float64Array.from(order, (i) => ids[i]);
  }
  const find = (id: number) => {
    let lo = 0, hi = count - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ids[mid] < id) lo = mid + 1;
      else if (ids[mid] > id) hi = mid - 1;
      else return order ? order[mid] : mid;
    }
    return -1;
  };
  // Nodes numbered in order of first use, so a way's nodes are mostly consecutive numbers (small deltas in the file)
  const number = new Map<number, number>();
  const gLat: number[] = [], gLon: number[] = [];
  const wayOff: number[] = [0], nodes: number[] = [];
  for (const refs of wayRefs) {
    const start = nodes.length;
    for (const ref of refs) {
      let k = number.get(ref);
      if (k === undefined) {
        const i = find(ref);
        if (i < 0) continue; // outside the extract
        number.set(ref, (k = gLat.length));
        gLat.push(lat[i]);
        gLon.push(lon[i]);
      }
      nodes.push(k);
    }
    if (nodes.length - start < 2) nodes.length = start;
    else wayOff.push(nodes.length);
  }
  return { lat7: Int32Array.from(gLat), lon7: Int32Array.from(gLon), wayOff: Int32Array.from(wayOff), nodes: Int32Array.from(nodes) };
}

// ---- Varints (the schedule files' encoding: server/docs/schedule-format.md)

class Out {
  buf = new Uint8Array(1 << 16);
  len = 0;
  byte(b: number) {
    if (this.len === this.buf.length) {
      const n = new Uint8Array(this.buf.length * 2);
      n.set(this.buf);
      this.buf = n;
    }
    this.buf[this.len++] = b;
  }
  u(n: number) {
    while (n >= 128) {
      this.byte((n % 128) | 128);
      n = Math.floor(n / 128);
    }
    this.byte(n);
  }
  z(n: number) {
    this.u(n >= 0 ? 2 * n : -2 * n - 1);
  }
  str(s: string) {
    const b = new TextEncoder().encode(s);
    this.u(b.length);
    for (const x of b) this.byte(x);
  }
  bytes() {
    return this.buf.slice(0, this.len);
  }
}
class In {
  buf: Uint8Array;
  pos = 0;
  constructor(buf: Uint8Array) {
    this.buf = buf;
  }
  u() {
    let r = 0, mul = 1, b: number;
    do {
      b = this.buf[this.pos++];
      r += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return r;
  }
  z() {
    const v = this.u();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }
}

/** The graph as stored in S3: u(1), u(nodes), per node z(Δlat7) z(Δlon7), u(ways), per way u(length) and z(Δnode) per node */
export function encodeWalkGraph(g: WalkGraph): Uint8Array {
  const o = new Out();
  o.u(1);
  o.u(g.lat7.length);
  let la = 0, lo = 0;
  for (let i = 0; i < g.lat7.length; i++) {
    o.z(g.lat7[i] - la);
    o.z(g.lon7[i] - lo);
    la = g.lat7[i];
    lo = g.lon7[i];
  }
  o.u(g.wayOff.length - 1);
  let prev = 0;
  for (let w = 0; w + 1 < g.wayOff.length; w++) {
    o.u(g.wayOff[w + 1] - g.wayOff[w]);
    for (let k = g.wayOff[w]; k < g.wayOff[w + 1]; k++) {
      o.z(g.nodes[k] - prev);
      prev = g.nodes[k];
    }
  }
  return o.bytes();
}
export function decodeWalkGraph(b: Uint8Array): WalkGraph {
  const r = new In(b);
  if (r.u() !== 1) throw new Error("walk graph: unknown version");
  const n = r.u();
  const lat7 = new Int32Array(n), lon7 = new Int32Array(n);
  let la = 0, lo = 0;
  for (let i = 0; i < n; i++) {
    lat7[i] = la += r.z();
    lon7[i] = lo += r.z();
  }
  const ways = r.u();
  const wayOff = new Int32Array(ways + 1);
  const nodes: number[] = [];
  let prev = 0;
  for (let w = 0; w < ways; w++) {
    const len = r.u();
    for (let k = 0; k < len; k++) nodes.push((prev += r.z()));
    wayOff[w + 1] = nodes.length;
  }
  return { lat7, lon7, wayOff, nodes: Int32Array.from(nodes) };
}

// ---- Walks between stops

export type WalkStop = { id: string; lat: number; lon: number };
/** Pairs i < j of `stops` within WALK_PAIR_M: walking metres, 0 = no walk under WALK_LIMIT_M. Stops that could not be placed on the graph have none. */
export type StopWalks = { i: number; j: number; m: number }[];

export function stopWalks(g: WalkGraph, stops: WalkStop[]): { pairs: StopWalks; placed: number } {
  const n = g.lat7.length;
  // Local metres (one projection for the whole city)
  const lat0 = 47.5 * RAD;
  const X = (lon7: number) => lon7 * 1e-7 * M_PER_DEG * Math.cos(lat0), Y = (lat7: number) => lat7 * 1e-7 * M_PER_DEG;
  const x = new Float64Array(n), y = new Float64Array(n);
  for (let i = 0; i < n; i++) (x[i] = X(g.lon7[i])), (y[i] = Y(g.lat7[i]));
  // Segments, the adjacency (CSR) and the connected parts
  const segU: number[] = [], segV: number[] = [];
  for (let w = 0; w + 1 < g.wayOff.length; w++)
    for (let k = g.wayOff[w]; k + 1 < g.wayOff[w + 1]; k++) if (g.nodes[k] !== g.nodes[k + 1]) (segU.push(g.nodes[k]), segV.push(g.nodes[k + 1]));
  const deg = new Int32Array(n + 1);
  for (let s = 0; s < segU.length; s++) (deg[segU[s] + 1]++, deg[segV[s] + 1]++);
  for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
  const adjTo = new Int32Array(deg[n]), adjLen = new Float32Array(deg[n]), fill = deg.slice(0, n);
  const len = (a: number, b: number) => metres(g.lat7[a] * 1e-7, g.lon7[a] * 1e-7, g.lat7[b] * 1e-7, g.lon7[b] * 1e-7);
  for (let s = 0; s < segU.length; s++) {
    const u = segU[s], v = segV[s], d = len(u, v);
    adjTo[fill[u]] = v;
    adjLen[fill[u]++] = d;
    adjTo[fill[v]] = u;
    adjLen[fill[v]++] = d;
  }
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const root = (a: number): number => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  for (let s = 0; s < segU.length; s++) parent[root(segU[s])] = root(segV[s]);
  const size = new Int32Array(n);
  for (let i = 0; i < n; i++) size[root(i)]++;
  let main = 0;
  for (let i = 0; i < n; i++) if (size[i] > size[main]) main = i;
  // Segments of the main part on a grid (islands of the data, a platform drawn without its stairs, are never snapped to)
  const CELL = 100;
  const grid = new Map<number, number[]>();
  const cellKey = (cx: number, cy: number) => cx * 100_000 + cy;
  for (let s = 0; s < segU.length; s++) {
    if (root(segU[s]) !== root(main)) continue;
    const u = segU[s], v = segV[s];
    for (let cx = Math.floor(Math.min(x[u], x[v]) / CELL); cx <= Math.floor(Math.max(x[u], x[v]) / CELL); cx++)
      for (let cy = Math.floor(Math.min(y[u], y[v]) / CELL); cy <= Math.floor(Math.max(y[u], y[v]) / CELL); cy++) {
        const k = cellKey(cx, cy);
        const list = grid.get(k);
        if (list) list.push(s);
        else grid.set(k, [s]);
      }
  }
  // Each stop's place on the graph: the nearest point of a segment, its distance and where along the segment it is
  type Snap = { s: number; px: number; py: number; off: number; toU: number; toV: number };
  const snaps: (Snap | null)[] = stops.map((st) => {
    const sx = X(st.lon * 1e7), sy = Y(st.lat * 1e7);
    let best: Snap | null = null;
    const r = Math.ceil(SNAP_M / CELL);
    const seen = new Set<number>();
    for (let cx = Math.floor(sx / CELL) - r; cx <= Math.floor(sx / CELL) + r; cx++)
      for (let cy = Math.floor(sy / CELL) - r; cy <= Math.floor(sy / CELL) + r; cy++)
        for (const s of grid.get(cellKey(cx, cy)) ?? []) {
          if (seen.has(s)) continue;
          seen.add(s);
          const u = segU[s], v = segV[s];
          const dx = x[v] - x[u], dy = y[v] - y[u], l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, ((sx - x[u]) * dx + (sy - y[u]) * dy) / l2)) : 0;
          const px = x[u] + t * dx, py = y[u] + t * dy;
          const off = Math.hypot(sx - px, sy - py);
          if (off <= SNAP_M && (!best || off < best.off)) {
            const l = Math.sqrt(l2);
            best = { s, px, py, off, toU: t * l, toV: (1 - t) * l };
          }
        }
    return best;
  });
  // Stops on a grid for "which stops are within WALK_PAIR_M"
  const sgrid = new Map<number, number[]>();
  const SC = WALK_PAIR_M;
  stops.forEach((st, i) => {
    if (!snaps[i]) return;
    const k = cellKey(Math.floor(X(st.lon * 1e7) / SC), Math.floor(Y(st.lat * 1e7) / SC));
    const list = sgrid.get(k);
    if (list) list.push(i);
    else sgrid.set(k, [i]);
  });

  // Dijkstra from each stop, until every stop it may change to is settled or WALK_LIMIT_M is passed
  const dist = new Float64Array(n).fill(Infinity);
  const touched: number[] = [];
  const heapK: number[] = [], heapV: number[] = [];
  const push = (k: number, v: number) => {
    let i = heapK.length;
    heapK.push(k);
    heapV.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapK[p] <= k) break;
      heapK[i] = heapK[p];
      heapV[i] = heapV[p];
      i = p;
    }
    heapK[i] = k;
    heapV[i] = v;
  };
  const pop = () => {
    const v = heapV[0];
    const k = heapK.pop()!, vv = heapV.pop()!;
    if (heapK.length) {
      let i = 0;
      const m = heapK.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= m) break;
        if (c + 1 < m && heapK[c + 1] < heapK[c]) c++;
        if (heapK[c] >= k) break;
        heapK[i] = heapK[c];
        heapV[i] = heapV[c];
        i = c;
      }
      heapK[i] = k;
      heapV[i] = vv;
    }
    return v;
  };
  const relax = (node: number, d: number) => {
    if (d < dist[node]) {
      if (dist[node] === Infinity) touched.push(node);
      dist[node] = d;
      push(d, node);
    }
  };
  const pairs: StopWalks = [];
  for (let i = 0; i < stops.length; i++) {
    const a = snaps[i];
    if (!a) continue;
    const ax = X(stops[i].lon * 1e7), ay = Y(stops[i].lat * 1e7);
    // Targets: later stops within WALK_PAIR_M in a straight line
    const targets: { j: number; straight: number; best: number }[] = [];
    const cx = Math.floor(ax / SC), cy = Math.floor(ay / SC);
    for (let gx = cx - 1; gx <= cx + 1; gx++)
      for (let gy = cy - 1; gy <= cy + 1; gy++)
        for (const j of sgrid.get(cellKey(gx, gy)) ?? []) {
          if (j <= i) continue;
          const straight = metres(stops[i].lat, stops[i].lon, stops[j].lat, stops[j].lon);
          if (straight > WALK_PAIR_M) continue;
          const b = snaps[j]!;
          // On the same segment: along it
          const best = b.s === a.s ? a.off + Math.hypot(a.px - b.px, a.py - b.py) + b.off : Infinity;
          targets.push({ j, straight, best });
        }
    if (!targets.length) continue;
    // A target is reached through either end of its segment
    const at = new Map<number, { t: number; extra: number }[]>();
    targets.forEach((t, k) => {
      const b = snaps[t.j]!;
      for (const [node, extra] of [[segU[b.s], b.toU + b.off], [segV[b.s], b.toV + b.off]]) {
        const list = at.get(node);
        if (list) list.push({ t: k, extra });
        else at.set(node, [{ t: k, extra }]);
      }
    });
    relax(segU[a.s], a.off + a.toU);
    relax(segV[a.s], a.off + a.toV);
    let open = targets.length;
    const settledT = new Uint8Array(targets.length);
    while (heapK.length && open) {
      const d = heapK[0];
      if (d > WALK_LIMIT_M) break;
      // targets whose best can no longer improve
      for (let k = 0; k < targets.length; k++) if (!settledT[k] && targets[k].best <= d) (settledT[k] = 1), open--;
      const u = pop();
      if (d > dist[u]) continue;
      for (const hit of at.get(u) ?? []) if (d + hit.extra < targets[hit.t].best) targets[hit.t].best = d + hit.extra;
      for (let e = deg[u]; e < deg[u + 1]; e++) relax(adjTo[e], d + adjLen[e]);
    }
    for (const t of targets) pairs.push({ i, j: t.j, m: t.best <= WALK_LIMIT_M ? Math.max(1, Math.round(t.straight), Math.round(t.best)) : 0 });
    for (const node of touched) dist[node] = Infinity;
    touched.length = 0;
    heapK.length = 0;
    heapV.length = 0;
  }
  return { pairs, placed: snaps.filter(Boolean).length };
}

// ---- The file clients download (schedule/walks/<hash>.br)

/**
 * `u(1)`, `u(stopCount)`, the stop ids sorted (front-coded, as in the packs), then per stop i: `u(k)` and k pairs
 * `u(j − previous j − 1)` (the previous j starts at i), `u(metres)` (0: no walk), for its pairs with a later stop j.
 * Walks are the same both ways.
 */
export function encodeWalks(stops: WalkStop[], pairs: StopWalks): Uint8Array {
  const order = stops.map((_, i) => i).sort((a, b) => (stops[a].id < stops[b].id ? -1 : stops[a].id > stops[b].id ? 1 : 0));
  // Only stops that have a pair
  const used = new Uint8Array(stops.length);
  for (const p of pairs) used[p.i] = used[p.j] = 1;
  const kept = order.filter((i) => used[i]);
  const num = new Int32Array(stops.length).fill(-1);
  kept.forEach((i, k) => (num[i] = k));
  const per: { j: number; m: number }[][] = kept.map(() => []);
  for (const p of pairs) {
    const a = num[p.i], b = num[p.j];
    if (a < b) per[a].push({ j: b, m: p.m });
    else per[b].push({ j: a, m: p.m });
  }
  const o = new Out();
  o.u(1);
  o.u(kept.length);
  let prevId = "";
  for (const i of kept) {
    const id = stops[i].id;
    let shared = 0;
    while (shared < id.length && shared < prevId.length && id.charCodeAt(shared) === prevId.charCodeAt(shared)) shared++;
    o.u(shared);
    o.str(id.slice(shared));
    prevId = id;
  }
  per.forEach((list, a) => {
    list.sort((p, q) => p.j - q.j);
    o.u(list.length);
    let prev = a;
    for (const p of list) {
      o.u(p.j - prev - 1);
      o.u(p.m);
      prev = p.j;
    }
  });
  return o.bytes();
}
