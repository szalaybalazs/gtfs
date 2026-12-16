// A trip's path on the map, as the API's database keeps it: one row per shape in `shape_paths (shape_id, points)`, where
// `points` is every point in order (without BKK's side steps at stops, `withoutJogs`) as its step from the one before (the first from 0), latitude then longitude, in 1e-6°
// (0.1 m), as zigzag varints: about 4 bytes a point. The feeds' own `shapes` table (a row per point, with its index) was
// 37% of the file the Lambda downloads; the import replaces it once everything that reads it has run (import.ts).

const UNIT = 1e6;

/**
 * BKK's paths step aside from the road to each stop's point and straight back (a point, the stop, the same point again):
 * thorns on the map, and at the stop itself the path runs across the road. Leaves out the steps up to `metres` long.
 */
export const withoutJogs = <P extends { lat: number; lon: number }>(points: P[], metres = 25): P[] => {
  const far = (a: P, b: P) => Math.hypot((a.lon - b.lon) * 75_100, (a.lat - b.lat) * 111_200);
  const out: P[] = [];
  for (const p of points) {
    out.push(p);
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3);
      if (far(a, c) >= 1 || far(a, b) > metres) break;
      out.length -= 2;
    }
  }
  return out;
};

export const encodePath = (points: { lat: number; lon: number }[]): Uint8Array => {
  // Ten bytes hold any two steps
  const out = new Uint8Array(points.length * 10);
  let n = 0, lat = 0, lon = 0;
  const put = (step: number) => {
    let x = step < 0 ? -2 * step - 1 : 2 * step;
    while (x >= 128) {
      out[n++] = (x % 128) | 128;
      x = Math.floor(x / 128);
    }
    out[n++] = x;
  };
  for (const p of points) {
    const a = Math.round(p.lat * UNIT), o = Math.round(p.lon * UNIT);
    put(a - lat);
    put(o - lon);
    lat = a;
    lon = o;
  }
  // A Buffer: what both SQLite bindings take for a BLOB
  return Buffer.from(out.subarray(0, n));
};

/** GeoJSON order: [lon, lat] */
export const decodePath = (bytes: Uint8Array): [number, number][] => {
  const out: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  const take = () => {
    let x = 0, scale = 1, b: number;
    do {
      b = bytes[i++];
      x += (b & 127) * scale;
      scale *= 128;
    } while (b & 128);
    return x % 2 ? -(x + 1) / 2 : x / 2;
  };
  while (i < bytes.length) {
    lat += take();
    lon += take();
    out.push([lon / UNIT, lat / UNIT]);
  }
  return out;
};

/** What `packShapes` needs of a database (better-sqlite3 in the import, node:sqlite in the scripts) */
export type ShapeDb = {
  exec(sql: string): void;
  iterate(sql: string): Iterable<any>;
  run(sql: string, ...params: unknown[]): void;
};

/**
 * Replaces `shapes` with `shape_paths`. Shapes no trip uses are left out. All paths are held in memory (about 40 MB) so that
 * no statement runs while the rows are read (better-sqlite3 refuses that). On an error the database is as it was.
 */
export const packShapes = (db: ShapeDb) => {
  const used = new Set<string>();
  for (const r of db.iterate("SELECT DISTINCT shape_id FROM trips WHERE shape_id IS NOT NULL")) used.add(String(r.shape_id));
  const paths = new Map<string, Uint8Array>();
  let id: string | null = null, points: { lat: number; lon: number }[] = [], count = 0;
  const flush = () => {
    if (id !== null && used.has(id)) {
      const path = withoutJogs(points);
      paths.set(id, encodePath(path));
      count += path.length;
    }
  };
  for (const r of db.iterate("SELECT shape_id, shape_pt_lat AS lat, shape_pt_lon AS lon FROM shapes ORDER BY shape_id, shape_pt_sequence")) {
    if (r.shape_id !== id) {
      flush();
      id = r.shape_id;
      points = [];
    }
    points.push(r);
  }
  flush();
  db.exec("BEGIN");
  try {
    db.exec("DROP TABLE IF EXISTS shape_paths; CREATE TABLE shape_paths (shape_id TEXT PRIMARY KEY NOT NULL, points BLOB NOT NULL)");
    for (const [shape, bytes] of paths) db.run("INSERT INTO shape_paths (shape_id, points) VALUES (?, ?)", shape, bytes);
    db.exec("DROP TABLE shapes");
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  let bytes = 0;
  for (const b of paths.values()) bytes += b.length;
  return { shapes: paths.size, points: count, bytes };
};
