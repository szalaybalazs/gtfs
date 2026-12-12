import { readOsmPbf } from "./osmPbf.ts";

// Real walking distances between nearby stops, for the journey planner's changes (shared/docs/planner.md, "Walking").
// - A walking graph is made from an OpenStreetMap extract of Budapest (`buildWalkGraph`): every way a pedestrian may use,
//   as node sequences. It is kept in S3 and rebuilt about once a month (jobs/walkGraph.ts).
// - At every import, `stopWalks` snaps each stop to the nearest walkable segment and walks the graph from it to every stop
//   within FOOTPATH_MAX_M in a straight line (the pairs the planner may change between), `encodeWalks` writes the table
//   clients download (server/docs/schedule-format.md, "Walks").
// - A metro platform is left through its exits (common/exits.ts): its walks start at the exit that makes the whole way
//   shortest, and the graph keeps OpenStreetMap's `railway=subway_entrance` nodes to start them from.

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
  /** OpenStreetMap's metro entrances. Absent in a graph stored before they were kept (version 1): BKK's exits alone then */
  entrances?: OsmEntrance[];
};

/** A `railway=subway_entrance` node of the extract, tags as written there ("" when absent) */
export type OsmEntrance = {
  lat7: number;
  lon7: number;
  /** its node in the graph, -1 when no walkable way passes through it */
  node: number;
  ref: string;
  /** `ref:bkk`: the entrance's stop id in BKK's feed */
  refBkk: string;
  wheelchair: string;
  name: string;
  /** `highway=elevator` or `elevator=yes` on the node */
  lift: boolean;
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
  const doors: { id: number; e: OsmEntrance }[] = [];
  readOsmPbf(pbf, {
    taggedNode(id, la, lo, tag) {
      if (tag("railway") !== "subway_entrance") return;
      doors.push({ id, e: { lat7: la, lon7: lo, node: -1, ref: tag("ref") ?? "", refBkk: tag("ref:bkk") ?? "", wheelchair: tag("wheelchair") ?? "", name: tag("name") ?? "", lift: tag("highway") === "elevator" || tag("elevator") === "yes" } });
    },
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
  // In a stable order, whatever the extract's
  doors.sort((a, b) => a.id - b.id);
  const entrances = doors.map(({ id, e }) => ({ ...e, node: number.get(id) ?? -1 }));
  return { lat7: Int32Array.from(gLat), lon7: Int32Array.from(gLon), wayOff: Int32Array.from(wayOff), nodes: Int32Array.from(nodes), entrances };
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
  str() {
    const n = this.u();
    return new TextDecoder().decode(this.buf.subarray(this.pos, (this.pos += n)));
  }
}

/**
 * The graph as stored in S3: u(2), u(nodes), per node z(Δlat7) z(Δlon7), u(ways), per way u(length) and z(Δnode) per node,
 * then u(entrances), per entrance z(Δlat7) z(Δlon7) u(node + 1) u(flags: 1 = a lift) str(ref) str(ref:bkk) str(wheelchair) str(name).
 * Version 1 ended after the ways.
 */
export function encodeWalkGraph(g: WalkGraph): Uint8Array {
  const o = new Out();
  o.u(2);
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
  const doors = g.entrances ?? [];
  o.u(doors.length);
  la = lo = 0;
  for (const e of doors) {
    o.z(e.lat7 - la);
    o.z(e.lon7 - lo);
    la = e.lat7;
    lo = e.lon7;
    o.u(e.node + 1);
    o.u(e.lift ? 1 : 0);
    o.str(e.ref);
    o.str(e.refBkk);
    o.str(e.wheelchair);
    o.str(e.name);
  }
  return o.bytes();
}
export function decodeWalkGraph(b: Uint8Array): WalkGraph {
  const r = new In(b);
  const version = r.u();
  if (version !== 1 && version !== 2) throw new Error("walk graph: unknown version");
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
  const g: WalkGraph = { lat7, lon7, wayOff, nodes: Int32Array.from(nodes) };
  if (version >= 2) {
    g.entrances = [];
    la = lo = 0;
    for (let k = r.u(); k > 0; k--) {
      la += r.z();
      lo += r.z();
      const node = r.u() - 1, flags = r.u();
      g.entrances.push({ lat7: la, lon7: lo, node, ref: r.str(), refBkk: r.str(), wheelchair: r.str(), name: r.str(), lift: (flags & 1) === 1 });
    }
  }
  return g;
}

// ---- Walks between stops

export type WalkStop = { id: string; lat: number; lon: number };
/**
 * Pairs i < j of `stops`: walking metres, 0 = no walk under WALK_LIMIT_M. Stops that could not be placed on the graph have
 * none. `di` / `dj`: the door the walk was measured from at that end (absent: the stop's own point).
 */
export type StopWalks = { i: number; j: number; m: number; di?: number; dj?: number }[];

/** A way out of a stop that is not at its point (a metro exit). `node`: the graph node to start from; without it the position is snapped as a stop's is */
export type WalkDoor = { lat: number; lon: number; node?: number };
/** Stops that are left through doors (metro platforms, common/exits.ts) */
export type WalkAccess = {
  doors: WalkDoor[];
  /** stop number -> its doors, each with the seconds between the stop and the door */
  of: Map<number, { door: number; s: number }[]>;
  /** Two stops joined without going out (platforms of one station): measured between their own points, as before */
  inside: (i: number, j: number) => boolean;
};
/** The door of a stop that has several is the one with the least walk at this speed plus the door's seconds */
export const DOOR_CHOICE_KMH = 4.5;

/**
 * A pair exists when the two stops are within WALK_PAIR_M in a straight line, or a door of one is that near the other's
 * door or point. Between stops with doors the walk is the one of the best pair of doors.
 */
export function stopWalks(g: WalkGraph, stops: WalkStop[], access?: WalkAccess): { pairs: StopWalks; placed: number; doors: { placed: number; onNode: number } } {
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
  // A point's place on the graph: the nearest point of a segment, its distance and where along the segment it is; or a
  // node itself (s = -1), for a door OpenStreetMap has on a way
  type Snap = { s: number; node: number; px: number; py: number; off: number; toU: number; toV: number };
  const snapAt = (lat: number, lon: number): Snap | null => {
    const sx = X(lon * 1e7), sy = Y(lat * 1e7);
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
            best = { s, node: -1, px, py, off, toU: t * l, toV: (1 - t) * l };
          }
        }
    return best;
  };
  // Points: the stops, then the doors. A door on a node of the main part starts there, at the node's position.
  const S = stops.length, doors = access?.doors ?? [], P = S + doors.length;
  const pLat = new Float64Array(P), pLon = new Float64Array(P);
  const snaps: (Snap | null)[] = new Array(P);
  const mainRoot = root(main);
  for (let p = 0; p < P; p++) {
    const at = p < S ? stops[p] : doors[p - S];
    const node = p < S ? undefined : doors[p - S].node;
    if (node !== undefined && node >= 0 && node < n && root(node) === mainRoot) {
      pLat[p] = g.lat7[node] * 1e-7;
      pLon[p] = g.lon7[node] * 1e-7;
      snaps[p] = { s: -1, node, px: x[node], py: y[node], off: 0, toU: 0, toV: 0 };
    } else {
      pLat[p] = at.lat;
      pLon[p] = at.lon;
      snaps[p] = Number.isFinite(at.lat) && Number.isFinite(at.lon) ? snapAt(at.lat, at.lon) : null;
    }
  }
  const straightOf = (p: number, q: number) => metres(pLat[p], pLon[p], pLat[q], pLon[q]);
  // Where a stop's walks may start: its doors that could be placed, else its own point
  type End = { p: number; s: number };
  const ownEnd: End[][] = stops.map((_, i) => (snaps[i] ? [{ p: i, s: 0 }] : []));
  const ends: End[][] = stops.map((_, i) => {
    const list = (access?.of.get(i) ?? []).filter((d) => snaps[S + d.door]).map((d) => ({ p: S + d.door, s: d.s }));
    return list.length ? list : ownEnd[i];
  });
  // The pairs: stops whose points are within WALK_PAIR_M of each other (OWN), or whose ends are (END)
  const OWN = 1, END = 2;
  const eP: number[] = [], eStop: number[] = [], eKind: number[] = [];
  const SC = WALK_PAIR_M;
  const sgrid = new Map<number, number[]>();
  const entriesOf: number[][] = stops.map(() => []);
  stops.forEach((_, i) => {
    if (!ends[i].length) return;
    const entry = (p: number, kind: number) => {
      const e = eP.length;
      eP.push(p);
      eStop.push(i);
      eKind.push(kind);
      entriesOf[i].push(e);
      const k = cellKey(Math.floor(X(pLon[p] * 1e7) / SC), Math.floor(Y(pLat[p] * 1e7) / SC));
      const list = sgrid.get(k);
      if (list) list.push(e);
      else sgrid.set(k, [e]);
    };
    if (ends[i] === ownEnd[i]) entry(i, OWN | END);
    else {
      if (snaps[i]) entry(i, OWN);
      for (const e of ends[i]) entry(e.p, END);
    }
  });
  type Pair = { i: number; j: number; a: End[]; b: End[] };
  const wanted: Pair[] = [];
  /** point -> the later points its walks are needed to */
  const need = new Map<number, Set<number>>();
  for (let i = 0; i < S; i++) {
    const near = new Map<number, number>();
    for (const e of entriesOf[i]) {
      const p = eP[e];
      const cx = Math.floor(X(pLon[p] * 1e7) / SC), cy = Math.floor(Y(pLat[p] * 1e7) / SC);
      for (let gx = cx - 1; gx <= cx + 1; gx++)
        for (let gy = cy - 1; gy <= cy + 1; gy++)
          for (const f of sgrid.get(cellKey(gx, gy)) ?? []) {
            const j = eStop[f], both = eKind[e] & eKind[f];
            if (j <= i || !both || (near.get(j) ?? 0) === (OWN | END) || straightOf(p, eP[f]) > WALK_PAIR_M) continue;
            near.set(j, (near.get(j) ?? 0) | both);
          }
    }
    for (const [j, kinds] of near) {
      const inside = !!access?.inside(i, j);
      if (inside && !(kinds & OWN)) continue;
      const pair: Pair = { i, j, a: inside ? ownEnd[i] : ends[i], b: inside ? ownEnd[j] : ends[j] };
      wanted.push(pair);
      for (const a of pair.a)
        for (const b of pair.b) {
          if (a.p === b.p) continue;
          const lo = Math.min(a.p, b.p), hi = Math.max(a.p, b.p);
          const set = need.get(lo);
          if (set) set.add(hi);
          else need.set(lo, new Set([hi]));
        }
    }
  }

  // Dijkstra from each point, until every point its walk is needed to is settled or WALK_LIMIT_M is passed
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
  /** lo * P + hi -> metres over the graph, of the pairs with a walk under WALK_LIMIT_M */
  const walked = new Map<number, number>();
  for (const [from, set] of [...need].sort((p, q) => p[0] - q[0])) {
    const a = snaps[from]!;
    const targets = [...set].map((to) => {
      const b = snaps[to]!;
      // On the same segment: along it
      return { to, best: b.s >= 0 && b.s === a.s ? a.off + Math.hypot(a.px - b.px, a.py - b.py) + b.off : Infinity };
    });
    // A target is reached through either end of its segment (or at its node)
    const at = new Map<number, { t: number; extra: number }[]>();
    targets.forEach((t, k) => {
      const b = snaps[t.to]!;
      for (const [node, extra] of b.s < 0 ? [[b.node, 0]] : [[segU[b.s], b.toU + b.off], [segV[b.s], b.toV + b.off]]) {
        const list = at.get(node);
        if (list) list.push({ t: k, extra });
        else at.set(node, [{ t: k, extra }]);
      }
    });
    if (a.s < 0) relax(a.node, 0);
    else {
      relax(segU[a.s], a.off + a.toU);
      relax(segV[a.s], a.off + a.toV);
    }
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
    for (const t of targets) if (t.best <= WALK_LIMIT_M) walked.set(from * P + t.to, t.best);
    for (const node of touched) dist[node] = Infinity;
    touched.length = 0;
    heapK.length = 0;
    heapV.length = 0;
  }
  // Each pair's walk: of its ends' pairs, the one with the least time (the walk at least the straight line)
  const mps = DOOR_CHOICE_KMH / 3.6;
  const pairs: StopWalks = wanted.map(({ i, j, a, b }) => {
    let best: { m: number; cost: number; p: number; q: number } | null = null;
    for (const ea of a)
      for (const eb of b) {
        const over = ea.p === eb.p ? 0 : walked.get(Math.min(ea.p, eb.p) * P + Math.max(ea.p, eb.p));
        if (over === undefined) continue;
        const m = Math.max(1, Math.round(straightOf(ea.p, eb.p)), Math.round(over));
        const cost = m / mps + ea.s + eb.s;
        if (!best || cost < best.cost) best = { m, cost, p: ea.p, q: eb.p };
      }
    if (!best) return { i, j, m: 0 };
    return { i, j, m: best.m, ...(best.p >= S ? { di: best.p - S } : {}), ...(best.q >= S ? { dj: best.q - S } : {}) };
  });
  const doorSnaps = snaps.slice(S);
  return { pairs, placed: ends.filter((e) => e.length).length, doors: { placed: doorSnaps.filter(Boolean).length, onNode: doorSnaps.filter((d) => d && d.s < 0).length } };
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
