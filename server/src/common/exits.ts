import { logEvent } from "./log.ts";
import { metres, type OsmEntrance, type StopWalks, type WalkAccess, type WalkStop } from "./walks.ts";

// Metro exits, for the journey planner: which exit a platform is left through, its letter, and the seconds between exit
// and platform and between the platforms of two lines (server/docs/schedule-format.md, "Exits").
// Two sources, combined by `mergeOsmEntrances`:
// - BKK's feed is the base: `stops` with location_type 2 (entrances, the letter inside the name: "Kálvin tér [A]") and
//   3 (nodes inside the station), joined to the platforms by `pathways` with a `traversal_time` each.
// - OpenStreetMap's `railway=subway_entrance` nodes (kept in the walking graph, common/walks.ts) add the exits BKK lacks,
//   say whether an exit is step-free where BKK doesn't, give the walks the exact node to start from, and are compared
//   with BKK's letters (a difference is logged, BKK's letter stays).
// HÉV and trains have no such data: their stops stay points.

type All = (sql: string, ...params: any[]) => any[];

export type Exit = {
  /** BKK's stop id; "osm:…" for one only OpenStreetMap has */
  id: string;
  /** number of its station in `stations` */
  station: number;
  lat: number;
  lon: number;
  /** "A"…"Z", or "" */
  label: string;
  /** What BKK calls one without a letter ("Sütő utca"), or "" */
  name: string;
  lift: boolean;
  /** GTFS wheelchair_boarding: 0 nobody says, 1 step-free, 2 not */
  wheelchair: number;
  osmOnly: boolean;
  /** the walking graph's node to start walks from; -1: the position is placed on the graph as a stop's is */
  node: number;
};
/** -1: no way in that direction */
export type PlatformExit = { exit: number; out: number; in: number };
export type Platform = { stopId: string; lat: number; lon: number; exits: PlatformExit[] };
export type MetroStation = {
  /** the feed's parent station */
  id: string;
  name: string;
  lat: number;
  lon: number;
  platforms: Platform[];
  /** seconds between two platforms (numbers in `platforms`, a < b) of different lines; -1: no way in that direction */
  changes: { a: number; b: number; ab: number; ba: number }[];
  /** "a b" (a < b) for every two platforms with a way between them inside, also those of one line */
  joined: Set<string>;
};
export type Exits = {
  stations: MetroStation[];
  exits: Exit[];
  /** the feed's entrances that are underground halls: ways lead through them, nobody comes up there (`readExits`) */
  halls: { id: string; lat: number; lon: number }[];
};

/**
 * The letter of an entrance and whether it is a lift, from its name. Free text, so strict: only a name ending in one
 * bracket holding one letter A–Z gives a letter ("Kálvin tér [A]"), a bracket starting with "lift" a lift
 * ("Ecseri út [lift » M3 Újpest-Központ]"). Anything else has no letter; then what stands in round brackets at the end names it
 * ("Deák Ferenc tér (Sütő utca)"; owner, 2026-12-24), but not a line's direction ("» Mexikói út", "Köki felé, dél") or track numbers.
 */
export function exitLabel(name: unknown): { label: string; name: string; lift: boolean } {
  const text = typeof name === "string" ? name : "";
  const brackets = [...text.matchAll(/\[([^\[\]]*)\]/g)].map((m) => m[1].trim());
  const lift = brackets.some((b) => /^lift(\s|$)/i.test(b));
  const letter = brackets.length === 1 && /\]\s*$/.test(text) && /^[A-Z]$/.test(brackets[0]) ? brackets[0] : "";
  const place = !letter && !lift ? (/\(([^()]*)\)\s*$/.exec(text)?.[1] ?? "").replace(/\s+felé$/, "").trim() : "";
  return { label: letter, name: /\p{L}{3}/u.test(place) && !/[»,]/.test(place) ? place : "", lift };
}

/** OpenStreetMap's `ref` as a letter: one of A–Z, else "" */
const osmLetter = (ref: string) => (/^[A-Z]$/.test(ref.trim()) ? ref.trim() : "");

/**
 * BKK's exits: every station that has entrances, its platforms (the stops trips call at) and the least seconds over the
 * pathways between each platform and each entrance, and between platforms. `linesOf` gives the lines calling at a stop:
 * a change is two platforms that share none (two directions of one line are joined through the concourse too, which is
 * not a change anyone makes). An entrance without a letter that leads on to two or more others is the hall under a junction
 * (Astoria, Blaha Lujza tér, Határ út, Batthyány tér): 30 s nearer than its exits, it was named the best way out of most
 * journeys (owner, 2026-12-23). It is walked through and is no exit itself. Null when the feed has no entrances or pathways.
 */
export function readExits(all: All, linesOf: (stopId: string) => string[]): Exits | null {
  const has = (name: string) => all("SELECT 1 FROM sqlite_master WHERE name = ? UNION ALL SELECT 1 FROM sqlite_temp_master WHERE name = ?", name, name).length > 0;
  if (!has("pathways")) return null;
  const rows = all(
    "SELECT stop_id, stop_name, stop_lat, stop_lon, location_type, parent_station, wheelchair_boarding FROM stops WHERE parent_station IN (SELECT parent_station FROM stops WHERE location_type = 2 AND parent_station IS NOT NULL) ORDER BY stop_id"
  );
  if (!rows.length) return null;
  const parents = new Map<string, any>(
    all("SELECT stop_id, stop_name, stop_lat, stop_lon FROM stops WHERE stop_id IN (SELECT parent_station FROM stops WHERE location_type = 2) ORDER BY stop_id").map((r) => [String(r.stop_id), r])
  );
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);

  // The pathways as a graph over stop ids; a pathway without a time is not used
  const out = new Map<string, { to: string; s: number }[]>(), back = new Map<string, { to: string; s: number }[]>();
  const edge = (m: typeof out, from: string, to: string, s: number) => {
    const list = m.get(from);
    if (list) list.push({ to, s });
    else m.set(from, [{ to, s }]);
  };
  for (const p of all("SELECT from_stop_id, to_stop_id, is_bidirectional, traversal_time FROM pathways ORDER BY pathway_id")) {
    const s = num(p.traversal_time);
    if (!(s >= 0)) continue;
    const a = String(p.from_stop_id), b = String(p.to_stop_id);
    edge(out, a, b, s);
    edge(back, b, a, s);
    if (Number(p.is_bidirectional) === 1) (edge(out, b, a, s), edge(back, a, b, s));
  }
  /** Least seconds from `from` to everything it reaches (the graph is a few hundred nodes) */
  const reach = (m: typeof out, from: string) => {
    const best = new Map<string, number>([[from, 0]]);
    const done = new Set<string>();
    for (;;) {
      let u: string | null = null;
      for (const [id, d] of best) if (!done.has(id) && (u === null || d < best.get(u)!)) u = id;
      if (u === null) break;
      done.add(u);
      for (const e of m.get(u) ?? []) if (best.get(u)! + e.s < (best.get(e.to) ?? Infinity)) best.set(e.to, best.get(u)! + e.s);
    }
    return best;
  };

  const doorIds = new Set(rows.filter((r) => Number(r.location_type) === 2).map((r) => String(r.stop_id)));
  const isHall = (r: any) =>
    doorIds.has(String(r.stop_id)) && !exitLabel(r.stop_name).label && !exitLabel(r.stop_name).lift &&
    new Set([...(out.get(String(r.stop_id)) ?? []), ...(back.get(String(r.stop_id)) ?? [])].map((e) => e.to).filter((to) => to !== String(r.stop_id) && doorIds.has(to))).size >= 2;

  const stations: MetroStation[] = [];
  const exits: Exit[] = [];
  const halls: Exits["halls"] = [];
  const byStation = new Map<string, any[]>();
  for (const r of rows) {
    const list = byStation.get(String(r.parent_station));
    if (list) list.push(r);
    else byStation.set(String(r.parent_station), [r]);
  }
  for (const [id, children] of [...byStation].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const placed = children.filter((r) => Number.isFinite(num(r.stop_lat)) && Number.isFinite(num(r.stop_lon)));
    const doors = placed.filter((r) => Number(r.location_type) === 2 && !isHall(r));
    halls.push(...placed.filter(isHall).map((r) => ({ id: String(r.stop_id), lat: r.stop_lat, lon: r.stop_lon })));
    const stops = placed.filter((r) => !Number(r.location_type));
    if (!doors.length || !stops.length) continue;
    const parent = parents.get(id);
    const station: MetroStation = {
      id,
      name: typeof parent?.stop_name === "string" ? parent.stop_name : "",
      lat: Number.isFinite(num(parent?.stop_lat)) ? parent.stop_lat : doors.reduce((n, r) => n + r.stop_lat, 0) / doors.length,
      lon: Number.isFinite(num(parent?.stop_lon)) ? parent.stop_lon : doors.reduce((n, r) => n + r.stop_lon, 0) / doors.length,
      platforms: [],
      changes: [],
      joined: new Set(),
    };
    const exitNumber = new Map<string, number>();
    for (const r of doors) {
      exitNumber.set(String(r.stop_id), exits.length);
      const wheelchair = Number(r.wheelchair_boarding);
      exits.push({ id: String(r.stop_id), station: stations.length, lat: r.stop_lat, lon: r.stop_lon, ...exitLabel(r.stop_name), wheelchair: wheelchair === 1 || wheelchair === 2 ? wheelchair : 0, osmOnly: false, node: -1 });
    }
    const from = stops.map((r) => reach(out, String(r.stop_id))), to = stops.map((r) => reach(back, String(r.stop_id)));
    stops.forEach((r, k) => {
      const list: PlatformExit[] = [];
      for (const [doorId, exit] of exitNumber) {
        const o = from[k].get(doorId) ?? -1, i = to[k].get(doorId) ?? -1;
        if (o >= 0 || i >= 0) list.push({ exit, out: o, in: i });
      }
      station.platforms.push({ stopId: String(r.stop_id), lat: r.stop_lat, lon: r.stop_lon, exits: list });
    });
    for (let a = 0; a < stops.length; a++)
      for (let b = a + 1; b < stops.length; b++) {
        const ab = from[a].get(String(stops[b].stop_id)) ?? -1, ba = from[b].get(String(stops[a].stop_id)) ?? -1;
        if (ab < 0 && ba < 0) continue;
        station.joined.add(`${a} ${b}`);
        const la = linesOf(String(stops[a].stop_id)), lb = linesOf(String(stops[b].stop_id));
        // Without knowing both platforms' lines nothing is called a change
        if (la.length && lb.length && !la.some((l) => lb.includes(l))) station.changes.push({ a, b, ab, ba });
      }
    stations.push(station);
  }
  return stations.length ? { stations, exits, halls } : null;
}

/** An OpenStreetMap entrance is BKK's entrance when it names its id (and is no further than this), or is this near one */
const ID_MATCH_M = 100;
const NEAR_M = 30;
/** One with no BKK entrance near joins the metro station it is within this of */
const STATION_M = 200;

const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};

/**
 * Combines OpenStreetMap's entrances into BKK's exits (in place). An entrance of both: BKK's letter, seconds and
 * step-free flag stay (OpenStreetMap's `wheelchair` only where BKK says nothing; a lift is one either source calls so),
 * the walks start at OpenStreetMap's node when the walking graph has it, and a letter that differs is logged. BKK's
 * entrance with no letter doesn't take OpenStreetMap's (Corvin-negyed's lift is H there, which is another exit's letter
 * at BKK). An entrance only OpenStreetMap has joins the nearest station within STATION_M, on the platforms of that
 * station's nearest BKK exit, with those platforms' usual seconds (the median of their BKK exits of its kind: lifts for
 * a lift, the others otherwise).
 */
export function mergeOsmEntrances(x: Exits, osm: OsmEntrance[]) {
  const bkk = x.exits.length;
  const at = (e: OsmEntrance) => ({ lat: e.lat7 / 1e7, lon: e.lon7 / 1e7 });
  const far = (e: OsmEntrance, p: { lat: number; lon: number }) => metres(e.lat7 / 1e7, e.lon7 / 1e7, p.lat, p.lon);
  // (a hall is mapped as an entrance there too, by BKK's id or without a letter at the same place)
  const HALL_M = 15;
  const hall = (e: OsmEntrance) => x.halls.some((h) => e.refBkk.trim() === h.id || (!osmLetter(e.ref) && !e.lift && far(e, h) <= HALL_M));
  const order = osm.flatMap((e, i) => (hall(e) ? [] : [i]));
  const matchOf = new Map<number, number>(); // BKK exit -> OSM entrance
  const taken = new Set<number>();
  const take = (pairs: { o: number; exit: number; d: number }[]) => {
    pairs.sort((p, q) => p.d - q.d || p.o - q.o || p.exit - q.exit);
    for (const p of pairs) {
      if (taken.has(p.o) || matchOf.has(p.exit)) continue;
      taken.add(p.o);
      matchOf.set(p.exit, p.o);
    }
  };
  // By id, then by position
  const byId = new Map(x.exits.map((e, k) => [e.id, k]));
  take(order.flatMap((o) => {
    const exit = byId.get(osm[o].refBkk.trim());
    const d = exit === undefined ? Infinity : far(osm[o], x.exits[exit]);
    return exit !== undefined && d <= ID_MATCH_M ? [{ o, exit, d }] : [];
  }));
  const byIdCount = matchOf.size;
  const nearest = osm.map((_, o) => {
    let best = -1, d = Infinity;
    for (let k = 0; k < bkk; k++) {
      const dk = far(osm[o], x.exits[k]);
      if (dk < d) (d = dk), (best = k);
    }
    return { exit: best, d };
  });
  take(order.flatMap((o) => (taken.has(o) ? [] : x.exits.slice(0, bkk).flatMap((e, exit) => (far(osm[o], e) <= NEAR_M ? [{ o, exit, d: far(osm[o], e) }] : [])))));

  const stats = { osm: osm.length, halls: osm.length - order.length, bkk, byId: byIdCount, byPosition: matchOf.size - byIdCount, anchored: 0, wheelchairFilled: 0, lettersAgree: 0, lettersDiffer: 0, osmLetterOnly: 0, added: 0, addedAnchored: 0, addedUnlinked: 0, duplicates: 0, elsewhere: 0 };
  const wheelchairOf = (e: OsmEntrance) => (e.wheelchair === "yes" || e.wheelchair === "designated" ? 1 : e.wheelchair === "no" ? 2 : 0);
  for (const [k, o] of [...matchOf].sort((p, q) => p[0] - q[0])) {
    const exit = x.exits[k], e = osm[o];
    if (e.node >= 0) {
      exit.node = e.node;
      Object.assign(exit, at(e));
      stats.anchored++;
    }
    if (e.lift) exit.lift = true;
    if (!exit.wheelchair && wheelchairOf(e)) {
      exit.wheelchair = wheelchairOf(e);
      stats.wheelchairFilled++;
    }
    const letter = osmLetter(e.ref);
    if (letter && exit.label && letter !== exit.label) {
      stats.lettersDiffer++;
      logEvent("ExitLetterDiffers", { stop: exit.id, station: x.stations[exit.station].name, bkk: exit.label, osm: letter, kept: exit.label });
    } else if (letter && exit.label) stats.lettersAgree++;
    else if (letter) stats.osmLetterOnly++;
  }

  // The ones BKK lacks
  const linked = new Set(x.stations.flatMap((s) => s.platforms.flatMap((p) => p.exits.map((l) => l.exit))));
  for (const o of order) {
    if (taken.has(o)) continue;
    const e = osm[o];
    if (nearest[o].d <= NEAR_M) {
      stats.duplicates++; // another door of an entrance already matched
      continue;
    }
    let station = -1, d = Infinity;
    x.stations.forEach((s, k) => {
      const dk = Math.min(far(e, s), ...s.platforms.map((p) => far(e, p)), ...x.exits.slice(0, bkk).filter((b) => b.station === k).map((b) => far(e, b)));
      if (dk < d) (d = dk), (station = k);
    });
    if (station < 0 || d > STATION_M) {
      stats.elsewhere++;
      continue;
    }
    const s = x.stations[station];
    const number = x.exits.length;
    x.exits.push({ id: `osm:${e.refBkk.trim() || `${e.lat7},${e.lon7}`}`, station, ...at(e), label: osmLetter(e.ref), name: "", lift: e.lift, wheelchair: wheelchairOf(e), osmOnly: true, node: e.node });
    stats.added++;
    if (e.node >= 0) stats.addedAnchored++;
    // The platforms of the station's nearest BKK exit that leads to any
    let like = -1, dl = Infinity;
    for (let k = 0; k < bkk; k++) {
      if (x.exits[k].station !== station || !linked.has(k)) continue;
      const dk = far(e, x.exits[k]);
      if (dk < dl) (dl = dk), (like = k);
    }
    if (like < 0) stats.addedUnlinked++;
    for (const p of like < 0 ? [] : s.platforms) {
      if (!p.exits.some((l) => l.exit === like)) continue;
      const own = p.exits.filter((l) => l.exit < bkk);
      const usual = own.some((l) => x.exits[l.exit].lift === e.lift) ? own.filter((l) => x.exits[l.exit].lift === e.lift) : own;
      const typical = (pick: (l: PlatformExit) => number) => {
        const list = usual.map(pick).filter((v) => v >= 0);
        return list.length ? median(list) : -1;
      };
      p.exits.push({ exit: number, out: typical((l) => l.out), in: typical((l) => l.in) });
    }
  }
  return stats;
}

/** One floor for choosing an exit: the seconds between platform and exit (the longer way when they differ, the one there is when one is missing) */
const eitherWay = (l: PlatformExit) => Math.max(l.out, l.in);

/**
 * The platforms' exits as `stopWalks` takes them: door number = exit number. Lifts are left out where there is another
 * exit: BKK's seconds make them the quickest way up (Kálvin tér M4: 90 s against 120–180), which is not how people leave.
 */
export function exitAccess(x: Exits, stops: WalkStop[]): WalkAccess {
  const number = new Map(stops.map((s, i) => [s.id, i]));
  const of: WalkAccess["of"] = new Map();
  const joined = new Set<string>();
  for (const s of x.stations) {
    s.platforms.forEach((p) => {
      const i = number.get(p.stopId);
      const usual = p.exits.some((l) => !x.exits[l.exit].lift) ? p.exits.filter((l) => !x.exits[l.exit].lift) : p.exits;
      if (i !== undefined && usual.length) of.set(i, usual.map((l) => ({ door: l.exit, s: eitherWay(l) })));
    });
    for (const key of s.joined) {
      const [a, b] = key.split(" ").map((k) => number.get(s.platforms[Number(k)].stopId));
      if (a !== undefined && b !== undefined) joined.add(`${Math.min(a, b)} ${Math.max(a, b)}`);
    }
  }
  return {
    doors: x.exits.map((e) => ({ lat: e.lat, lon: e.lon, ...(e.node >= 0 ? { node: e.node } : {}) })),
    of,
    inside: (i, j) => joined.has(`${Math.min(i, j)} ${Math.max(i, j)}`),
  };
}

const WHEELCHAIR = 1, LIFT = 2, OSM_ONLY = 4, WHEELCHAIR_UNKNOWN = 8;

/**
 * The file clients download (schedule/exits/<hash>.br, JSON; server/docs/schedule-format.md, "Exits"):
 * `{v: 1, stations: [[stationId, lat, lon, [exit…], [platform…], [change…]]…], doors: [perCar, [platform's doors…]]}` (`doors`: ./metroDoors.ts) with
 * exit `[dLat, dLon, label, flags, name?]`, platform `[stopId, [[exit, out, in?]…], [[exit, [stopId…]]…]]`,
 * change `[platform, platform, seconds, secondsBack?]`.
 * `keep`: the platforms to write (the stops clients have); `stationOf`: a stop's station in the stops snapshot;
 * `walks`: the walks measured from an exit, as `stopWalks` gave them for `stops` with `exitAccess`.
 */
export function encodeExits(x: Exits, opts: { keep: (stopId: string) => boolean; stationOf: (stopId: string) => string | undefined; stops?: WalkStop[]; walks?: StopWalks; /** `metroDoors`' */ doors?: unknown }) {
  // stop id -> exit number -> the stops walked to from it
  const from = new Map<string, Map<number, string[]>>();
  let walkEnds = 0, walkPairs = 0;
  for (const w of opts.walks ?? []) {
    if (w.di === undefined && w.dj === undefined) continue;
    walkPairs++;
    for (const [own, other, door] of [[w.i, w.j, w.di], [w.j, w.i, w.dj]] as [number, number, number | undefined][]) {
      if (door === undefined) continue;
      walkEnds++;
      const id = opts.stops![own].id;
      let per = from.get(id);
      if (!per) from.set(id, (per = new Map()));
      const list = per.get(door);
      if (list) list.push(opts.stops![other].id);
      else per.set(door, [opts.stops![other].id]);
    }
  }
  const round5 = (n: number) => Math.round(n * 1e5) / 1e5;
  const both = (a: number, b: number) => (a === b ? [a] : [a, b]);
  const counts = { stations: 0, exits: 0, osmOnly: 0, letters: 0, lifts: 0, stepFree: 0, unlinked: 0, platforms: 0, links: 0, oneWay: 0, changes: 0, walkPairs, walkEnds };
  const stations: unknown[] = [];
  x.stations.forEach((s, k) => {
    const platforms = s.platforms.map((p, n) => ({ p, n })).filter(({ p }) => opts.keep(p.stopId));
    if (!platforms.length) return;
    const lat = round5(s.lat), lon = round5(s.lon);
    // Exit numbers inside the station, in the order of `x.exits`
    const local = new Map<number, number>();
    const exits: unknown[] = [];
    x.exits.forEach((e, number) => {
      if (e.station !== k) return;
      local.set(number, exits.length);
      const flags = (e.wheelchair === 1 ? WHEELCHAIR : 0) | (e.lift ? LIFT : 0) | (e.osmOnly ? OSM_ONLY : 0) | (e.wheelchair === 0 ? WHEELCHAIR_UNKNOWN : 0);
      exits.push([Math.round((e.lat - lat) * 1e6), Math.round((e.lon - lon) * 1e6), e.label, flags, ...(e.name ? [e.name] : [])]);
      counts.exits++;
      if (e.osmOnly) counts.osmOnly++;
      if (e.label) counts.letters++;
      if (e.lift) counts.lifts++;
      if (e.wheelchair === 1) counts.stepFree++;
      if (!platforms.some(({ p }) => p.exits.some((l) => l.exit === number))) counts.unlinked++;
    });
    const position = new Map(platforms.map(({ n }, at) => [n, at]));
    const changes = s.changes.filter((c) => position.has(c.a) && position.has(c.b)).map((c) => [position.get(c.a)!, position.get(c.b)!, ...both(c.ab, c.ba)]);
    counts.stations++;
    counts.platforms += platforms.length;
    counts.changes += changes.length;
    stations.push([
      opts.stationOf(platforms[0].p.stopId) ?? "",
      lat,
      lon,
      exits,
      platforms.map(({ p }) => {
        counts.links += p.exits.length;
        counts.oneWay += p.exits.filter((l) => l.out < 0 || l.in < 0).length;
        const walks = [...(from.get(p.stopId) ?? [])].sort((a, b) => a[0] - b[0]).map(([exit, ids]) => [local.get(exit)!, ids.sort()]);
        return [p.stopId, p.exits.map((l) => [local.get(l.exit)!, ...both(l.out, l.in)]), walks];
      }),
      changes,
    ]);
  });
  return { doc: { v: 1, stations, ...(opts.doors ? { doors: opts.doors } : {}) }, counts };
}
