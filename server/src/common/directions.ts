/**
 * Which of a line's two directions each of its runs goes, for lines whose trips have no direction_id (trains, Volán).
 * The run with the most stops is the reference (direction 0). Every other run is compared, by the order of the stops they
 * share, with the runs already placed, so runs that leave the reference's track (a branch, another terminus in Budapest) are
 * placed through the runs between. A run that shares no two stops with any other goes by where it heads on the map.
 */
export type RunStop = { id: string; name: string; lat: number; lon: number };
export type Run = { stops: RunStop[] };

/** Stops are matched by name: the two sides of the road are different stops with the same name */
const orderOf = (r: Run) => {
  const order = new Map<string, number>();
  r.stops.forEach((s, i) => { if (!order.has(s.name)) order.set(s.name, i); });
  return order;
};

/** > 0: `a` calls at the shared stops in `b`'s order, < 0: the other way round, 0: can't tell. The size says how sure it is. */
const agreement = (a: Map<string, number>, b: Map<string, number>) => {
  let sign = 0;
  let prev: number | null = null;
  for (const name of a.keys()) {
    const at = b.get(name);
    if (at == null) continue;
    if (prev != null) sign += Math.sign(at - prev);
    prev = at;
  }
  return sign;
};

export function runDirections(runs: Run[]): { reference: Run | null; directions: (0 | 1)[] } {
  if (!runs.length) return { reference: null, directions: [] };
  // Runs with the same stops go the same way
  const key = (r: Run) => r.stops.map((s) => s.id).join("|");
  const patterns = new Map<string, { run: Run; order: Map<string, number>; dir: 0 | 1 | null }>();
  for (const r of runs) if (!patterns.has(key(r))) patterns.set(key(r), { run: r, order: orderOf(r), dir: null });
  const all = [...patterns.values()];
  const reference = all.reduce((a, b) => (b.run.stops.length > a.run.stops.length ? b : a));
  reference.dir = 0;
  // Best match to the placed runs, until each run has stopped gaining
  const best = new Map<typeof reference, number>();
  const queue = [reference];
  while (true) {
    while (queue.length) {
      const placed = queue.shift()!;
      for (const p of all) {
        if (p.dir != null) continue;
        const s = agreement(p.order, placed.order) * (placed.dir === 0 ? 1 : -1);
        if (Math.abs(s) > Math.abs(best.get(p) ?? 0)) best.set(p, s);
      }
    }
    let next: typeof reference | null = null;
    for (const [p, s] of best) if (p.dir == null && (!next || Math.abs(s) > Math.abs(best.get(next)!))) next = p;
    if (!next) break;
    next.dir = best.get(next)! > 0 ? 0 : 1;
    queue.push(next);
  }
  const heading = (r: Run) => {
    const a = r.stops[0], b = r.stops[r.stops.length - 1];
    return [(b.lon - a.lon) * 0.68, b.lat - a.lat];
  };
  const [rx, ry] = heading(reference.run);
  for (const p of all) {
    if (p.dir != null) continue;
    const [x, y] = heading(p.run);
    p.dir = x * rx + y * ry >= 0 ? 0 : 1;
  }
  return { reference: reference.run, directions: runs.map((r) => patterns.get(key(r))!.dir!) };
}

/** One way a direction's trips go (a headsign and its stops): how many do on each of the coming days and in all, the first trip's id */
export type Way = { headsign: string | null; stops: string[]; days: number[]; trips: number; first: string };
/** The days looked at, from the service day under way */
export const WAY_DAYS = 7;
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The way a BKK or HÉV line's direction is shown: to where most trips go, the way most of those go, on this service day (the next one that has any, when it
 * has none), so a diversion takes over on the day it does and goes with it. Or a longer one to the same place that calls at all
 * of its stops, when it runs on two of the coming days at least: rush-hour extensions count, one night's doesn't.
 * The same rule: shared/src/schedule/routes.ts and iOS's ScheduleRoutes.swift (`usualWay`).
 */
export function usualWay(ways: Way[]): Way {
  const day = Array.from({ length: WAY_DAYS }, (_, k) => k).find((k) => ways.some((w) => w.days[k] > 0));
  const count = (w: Way) => (day === undefined ? w.trips : w.days[day]);
  // First where most of them go, then how (H5 to Szentendre is split over nine lists of platforms)
  const to = new Map<string | null, number>();
  for (const w of ways) to.set(w.headsign, (to.get(w.headsign) ?? 0) + count(w));
  const most = Math.max(...to.values());
  const main = ways.filter((w) => to.get(w.headsign) === most).reduce((a, b) => ((count(b) - count(a) || b.stops.length - a.stops.length || order(a.first, b.first)) > 0 ? b : a));
  const covers = (w: Way) => {
    let k = 0;
    for (const s of w.stops) if (s === main.stops[k]) k++;
    return k === main.stops.length;
  };
  return ways
    .filter((w) => w === main || (w.headsign === main.headsign && w.stops.length > main.stops.length && (day === undefined || w.days.filter((n) => n > 0).length > 1) && covers(w)))
    .reduce((a, b) => ((b.stops.length - a.stops.length || order(a.first, b.first)) > 0 ? b : a));
}
