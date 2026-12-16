import { routeTypeName } from "../constants.ts";
import { withoutJogs } from "./shapePath.ts";

/**
 * The map's Lines layer. BKK and HÉV: every line's path, one per direction (the shape most of its trips use). Trains and Volán
 * buses: one drawing of the whole country's network per colour, each road or track once, because they run as thousands of
 * shapes over the same roads. Simplified and rounded. Built by the nightly import into route_lines; the API and the publisher
 * only read it. Simplified to 1 m in the city (8 m made a tram's turn a corner; curves instead of points need more bytes, 2026-12-16), 5 m for trains, 10 m for Volán. Takes a query function so it runs on both the import's better-sqlite3 and the API's node:sqlite.
 */
type All = (sql: string, ...params: unknown[]) => any[];
type Point = [number, number];
export type RouteLine = { type: string; feature: any };

const round = (q: Point[], digits: number) => q.map(([x, y]) => [+x.toFixed(digits), +y.toFixed(digits)]);
const pathOf = (all: All, shapeId: string) =>
  withoutJogs(all("SELECT shape_pt_lon AS lon, shape_pt_lat AS lat FROM shapes WHERE shape_id = ? ORDER BY shape_pt_sequence", shapeId)).map((x) => [x.lon, x.lat] as Point);

export function buildRouteLines(all: All): RouteLine[] {
  const picks = all(
    `SELECT t.route_id, t.direction_id, t.shape_id, COUNT(*) AS n
     FROM trips t JOIN routes r ON r.route_id = t.route_id
     WHERE r.agency_id IN ('BKK', 'HEV') AND t.shape_id IS NOT NULL
     GROUP BY t.route_id, t.direction_id, t.shape_id
     ORDER BY n DESC, t.route_id, t.direction_id, t.shape_id`
  );
  const chosen = new Map<string, any>();
  for (const p of picks) {
    const key = `${p.route_id}|${p.direction_id}`;
    if (!chosen.has(key)) chosen.set(key, p);
  }
  const out: RouteLine[] = [];
  // In line order, not by trip count: the published file changes only when a shape or a line does
  for (const [, p] of [...chosen].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const [r] = all("SELECT route_id, agency_id, route_short_name, route_type, route_color FROM routes WHERE route_id = ?", p.route_id);
    const pts = r ? pathOf(all, p.shape_id) : [];
    if (pts.length < 2) continue;
    const type = routeTypeName(r.route_type) ?? "BUS";
    out.push({
      type,
      feature: {
        type: "Feature",
        properties: { routeId: String(r.route_id), name: r.route_short_name, type, color: `#${r.route_color || "888888"}`, ...(r.agency_id === "HEV" ? { kind: "hev" } : {}) },
        geometry: { type: "LineString", coordinates: round(simplify(pts, 0.00001), 5) },
      },
    });
  }
  return [
    ...out,
    ...network(all, "train", "RAIL", ["198", "134", "1743"], { cell: 0.0006, tolerance: 0.00005, digits: 5 }),
    ...network(all, "regional", "BUS", ["hkir_V"], { cell: 0.0006, tolerance: 0.0001, digits: 5 }),
  ];
}

/**
 * The roads or tracks some operators' trips use, each drawn once per colour. The most used shapes go first; of every later one
 * only the parts farther than about a `cell` (degrees of latitude) from what is already drawn are added.
 */
function network(all: All, kind: string, type: string, agencies: string[], o: { cell: number; tolerance: number; digits: number }): RouteLine[] {
  const shapes = all(
    `SELECT r.route_color AS color, t.shape_id, COUNT(*) AS n FROM trips t JOIN routes r ON r.route_id = t.route_id
     WHERE r.agency_id IN (${agencies.map(() => "?").join(", ")}) AND t.shape_id IS NOT NULL AND t.shape_id != ''
     GROUP BY r.route_color, t.shape_id ORDER BY n DESC, t.shape_id`,
    ...agencies
  );
  const byColor = new Map<string, Point[][]>();
  for (const s of shapes) byColor.set(s.color || "888888", [...(byColor.get(s.color || "888888") ?? []), pathOf(all, s.shape_id)]);
  // Judged over all colours together: a fast train's shortcut may run along another line's track
  const drawn = kind === "train" ? shortcutFilter([...byColor.values()].flat()) : (p: Point[]) => [p];
  return [...byColor].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([color, paths]) => ({
    type,
    feature: {
      type: "Feature",
      properties: { type, color: `#${color}`, kind },
      geometry: {
        type: "MultiLineString",
        coordinates: newParts(paths.flatMap(drawn), o.cell).map((q) => round(simplify(q, o.tolerance), o.digits)),
      },
    },
  }));
}

/** A degree of latitude is this many degrees of longitude in Hungary */
const LON = 1.48;
/** Degrees of latitude to metres */
const M = 111_000;

/**
 * Most trains have no track in the feed, only straight lines from stop to stop: a fast train's cut across the land from city to
 * city, while the stopping trains' follow the railway. So a straight stretch is left out when shorter ones already lead from
 * its start to its end without much of a detour (and when it is very long: abroad, where nothing else runs).
 */
function shortcutFilter(paths: Point[][]): (path: Point[]) => Point[][] {
  const CELL = 0.003, DETOUR = 1.3, SLACK_M = 500, LONGEST_M = 30_000;
  const node = ([x, y]: Point) => Math.round(x / (CELL * LON)) * 2 ** 20 + Math.round(y / CELL);
  const length = (a: Point, b: Point) => Math.hypot((b[0] - a[0]) / LON, b[1] - a[1]) * M;
  const key = (a: Point, b: Point) => [node(a), node(b)].sort((m, n) => m - n).join("|");
  const stretches = new Map<string, { a: number; b: number; m: number }>();
  for (const p of paths) for (let i = 1; i < p.length; i++) {
    const a = node(p[i - 1]), b = node(p[i]);
    if (a !== b && !stretches.has(key(p[i - 1], p[i]))) stretches.set(key(p[i - 1], p[i]), { a, b, m: length(p[i - 1], p[i]) });
  }
  const graph = new Map<number, [number, number][]>();
  /** Whether the stretches so far lead from a to b within `limit` metres */
  const reaches = (a: number, b: number, limit: number) => {
    const best = new Map([[a, 0]]), open: [number, number][] = [[a, 0]];
    while (open.length) {
      let k = 0;
      for (let i = 1; i < open.length; i++) if (open[i][1] < open[k][1]) k = i;
      const [at, m] = open[k];
      open[k] = open[open.length - 1];
      open.pop();
      if (at === b) return true;
      if (m > best.get(at)!) continue;
      for (const [to, d] of graph.get(at) ?? []) {
        if (m + d > limit || m + d >= (best.get(to) ?? Infinity)) continue;
        best.set(to, m + d);
        open.push([to, m + d]);
      }
    }
    return false;
  };
  const left = new Set<string>();
  for (const [k, { a, b, m }] of [...stretches].sort((x, y) => x[1].m - y[1].m || (x[0] < y[0] ? -1 : 1))) {
    if (m > LONGEST_M || (m > 1000 && reaches(a, b, m * DETOUR + SLACK_M))) {
      left.add(k);
      continue;
    }
    graph.set(a, [...(graph.get(a) ?? []), [b, m]]);
    graph.set(b, [...(graph.get(b) ?? []), [a, m]]);
  }
  return (p) => {
    const out: Point[][] = [p.slice(0, 1)];
    for (let i = 1; i < p.length; i++) {
      if (left.has(key(p[i - 1], p[i]))) out.push([p[i]]);
      else out.at(-1)!.push(p[i]);
    }
    return out.filter((q) => q.length > 1);
  };
}

/** Shorter leftovers (m) are slivers where two drawings of the same road part a little */
const MIN_PART_M = 150;

function newParts(paths: Iterable<Point[]>, cell: number): Point[][] {
  const drawn = new Set<number>();
  const at = ([x, y]: Point): [number, number] => [Math.round(x / (cell * LON)), Math.round(y / cell)];
  const id = (i: number, j: number) => i * 2 ** 20 + j;
  const isDrawn = (p: Point) => {
    const [i, j] = at(p);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (drawn.has(id(i + a, j + b))) return true;
    return false;
  };
  const parts: Point[][] = [];
  for (const path of paths) {
    const cells: number[] = [];
    let part: Point[] = [];
    let prev = path[0];
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1], b = path[k];
      // Steps of a cell, so a long straight stretch is compared along its way too
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]) / (cell * LON), Math.abs(b[1] - a[1]) / cell)));
      for (let s = 1; s <= steps; s++) {
        const p: Point = s === steps ? b : [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps];
        cells.push(id(...at(p)));
        if (!isDrawn(p)) {
          if (!part.length) part.push(prev);
          part.push(p);
        } else if (part.length) {
          part.push(p);
          parts.push(part);
          part = [];
        }
        prev = p;
      }
    }
    if (part.length > 1) parts.push(part);
    for (const c of cells) drawn.add(c);
  }
  const metres = (q: Point[]) => q.slice(1).reduce((n, p, i) => n + Math.hypot((p[0] - q[i][0]) / LON, p[1] - q[i][1]) * M, 0);
  return parts.filter((q) => metres(q) > MIN_PART_M);
}

/** Douglas–Peucker on [lon, lat] points; tolerance in degrees (~0.00008 ≈ 8 m) */
export function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a], [bx, by] = points[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let max = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      // To the stretch between the two, not to the endless line through them: that one dropped whole loops and dead ends
      const px = points[i][0] - ax, py = points[i][1] - ay;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > max) { max = d; at = i; }
    }
    if (max > tolerance && at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return points.filter((_, i) => keep[i]);
}
