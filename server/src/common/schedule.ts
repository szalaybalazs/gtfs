import { createHash } from "node:crypto";
import { routeTypeName } from "../constants.ts";
import { lineIndex, routeColors, trainLabel } from "./routeVariants.ts";
import { tripHeadsign } from "./headsign.ts";

// Offline schedule, format 2: a few self-contained "packs" (BKK + HÉV, trains, Volán around Budapest).
//
// Per route: the distinct stop lists ("patterns"), the distinct travel-time profiles, and one small record per trip.
// A stop's departures are derived on the device: find the stop in a pattern, then trip start + the profile's offset at that
// position. A pack carries everything it refers to (its own stop list, service days, route rows, strings), numbered
// from zero inside the pack; the clients renumber into shared tables when they load the packs.
// See server/docs/schedule-format.md for the byte layout.

export const FORMAT = 2;

export type Db = {
  all(sql: string, ...params: unknown[]): any[];
  iterate(sql: string, ...params: unknown[]): Iterable<any>;
};

export type PackRule = {
  name: string;
  /** Agency ids; one ending in `%` matches by prefix */
  agencies: string[];
  /** Whether /realtime knows this pack's stops (BKK's feed only) */
  realtime: boolean;
  /** Leave out trips whose service runs on none of the useful days (those of the first pack's feed) */
  aliveOnly: boolean;
  /** Keep only trips that call at a stop inside this box; stops other trips serve are then marked as not covered */
  box?: { lon: [number, number]; lat: [number, number] };
};

/** Budapest and its surroundings: a Volán run is in the schedule when it calls at a stop in here */
export const BUDAPEST_BOX = { lon: [18.75, 19.4] as [number, number], lat: [47.3, 47.7] as [number, number] };

export const PACKS: PackRule[] = [
  { name: "bkk", agencies: ["BKK", "HEV"], realtime: true, aliveOnly: false },
  { name: "rail", agencies: ["198", "134", "1743"], realtime: false, aliveOnly: true },
  { name: "volan", agencies: ["hkir_V%"], realtime: false, aliveOnly: true, box: BUDAPEST_BOX },
];

const inRule = (rule: PackRule, agency: string) => rule.agencies.some((a) => (a.endsWith("%") ? agency.startsWith(a.slice(0, -1)) : a === agency));

const zigzag = (x: number) => (x >= 0 ? x * 2 : -x * 2 - 1);

/** An id around its last run of ASCII digits (at most 15 of them, so the number is exact): head + digits + tail */
const idParts = (id: string) => {
  let end = id.length;
  while (end > 0 && !(id.charCodeAt(end - 1) >= 48 && id.charCodeAt(end - 1) <= 57)) end--;
  let start = end;
  while (start > 0 && end - start < 15 && id.charCodeAt(start - 1) >= 48 && id.charCodeAt(start - 1) <= 57) start--;
  return { head: id.slice(0, start), digits: id.slice(start, end), tail: id.slice(end) };
};

const writer = () => {
  let b = Buffer.allocUnsafe(1024);
  let n = 0;
  const room = (k: number) => {
    if (n + k <= b.length) return;
    const bigger = Buffer.allocUnsafe(Math.max(b.length * 2, n + k));
    b.copy(bigger, 0, 0, n);
    b = bigger;
  };
  const w = {
    u(x: number) {
      room(8);
      while (x >= 128) {
        b[n++] = (x % 128) | 128;
        x = Math.floor(x / 128);
      }
      b[n++] = x;
    },
    /** signed, zigzag: 0, -1, 1, -2 … -> 0, 1, 2, 3 … */
    z(x: number) {
      w.u(zigzag(x));
    },
    raw(x: Uint8Array) {
      room(x.length);
      b.set(x, n);
      n += x.length;
    },
    str(x: string) {
      const s = Buffer.from(x, "utf8");
      w.u(s.length);
      w.raw(s);
    },
    bytes(x: Uint8Array) {
      w.u(x.length);
      w.raw(x);
    },
    size: () => n,
    buf: () => Buffer.from(b.subarray(0, n)),
  };
  return w;
};

/** Front coding: how many leading UTF-16 code units `id` shares with `prev` (never splitting a surrogate pair) */
const sharedPrefix = (prev: string, id: string) => {
  let k = 0;
  while (k < prev.length && k < id.length && prev[k] === id[k]) k++;
  if (k > 0 && (id.charCodeAt(k - 1) & 0xfc00) === 0xd800) k--;
  return k;
};

type Pattern = { idx: number; dir: number | null; head: string; wc: number; bk: number; stops: number[]; flags: number[]; hs: string[] };
type Profile = { idx: number; travel: number[]; dwell: number[] };
type Trip = { id: string; pat: number; prof: number; svc: string; start: number };
type RouteModel = { patterns: Map<string, Pattern>; profiles: Map<string, Profile>; trips: Trip[] };

export type RouteTableRow = [string, string, string | null, string | null, string | null, string | null];
export type BuiltRoute = { hash: string; trips: number; patterns: number };
export type BuiltPack = {
  name: string;
  /** The pack file, not yet compressed */
  raw: Buffer;
  /** Per route with trips: a hash of its timetable (stops, times, trips, service ids; not the dates), for the import's "what changed" */
  routes: Map<string, BuiltRoute>;
  /** [rawId, lineId, shortName, type, color, textColor] per route row of the pack, sorted by id */
  routeTable: RouteTableRow[];
  /** The pack's stops (those its patterns call at), in pack order */
  stopIds: string[];
  stats: { routes: number; routeRows: number; trips: number; stops: number; coveredStops: number; services: number; patterns: number; profiles: number; maxSeconds: number };
};
export type Built = {
  packs: BuiltPack[];
  /** The days the calendars keep ("YYYYMMDD"): the first and the last day of the first pack's feed */
  firstDay: string;
  lastDay: string;
  stats: { stopTimes: number; trips: number; negativeTravel: number; tripsWithoutService: number; seconds: number };
};

const epochDay = (yyyymmdd: string | number) => {
  const s = String(yyyymmdd);
  return Math.round(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) / 86_400_000);
};
const dateOfDay = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10).replace(/-/g, "");
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const buildSchedule = (db: Db, opts: { packs?: PackRule[] } = {}): Built => {
  const t0 = Date.now();
  const rules = opts.packs ?? PACKS;

  const routeRows = db.all("SELECT * FROM routes ORDER BY route_id");
  const ruleOfRoute = new Map<string, number>();
  for (const r of routeRows) {
    const k = rules.findIndex((rule) => inRule(rule, String(r.agency_id)));
    if (k >= 0) ruleOfRoute.set(String(r.route_id), k);
  }
  const meta = new Map<string, any>(
    db.all("SELECT trip_id, route_id, service_id, direction_id, trip_headsign, wheelchair_accessible, bikes_allowed FROM trips").map((m) => [m.trip_id, m])
  );

  // Service days (calendar_dates, exception_type 1: all the feeds use, and all the resolver reads)
  const serviceDays = new Map<string, number[]>();
  for (const d of db.all("SELECT service_id, date FROM calendar_dates WHERE exception_type = 1")) {
    const list = serviceDays.get(d.service_id);
    if (list) list.push(epochDay(d.date));
    else serviceDays.set(d.service_id, [epochDay(d.date)]);
  }
  // The useful days: the ones the first pack's feed covers (BKK's, published for today and some six weeks on). Every
  // calendar keeps only those, and the other packs leave out trips that run on none of them. The trains' days are written
  // out by the import from "today" (common/calendar.ts): cut to BKK's days, a pack only changes when a feed does.
  const firstServices = new Set<string>();
  for (const m of meta.values()) if (ruleOfRoute.get(m.route_id) === 0) firstServices.add(m.service_id);
  let firstDay = Infinity, lastDay = -Infinity;
  const widen = (d: number) => {
    if (d < firstDay) firstDay = d;
    if (d > lastDay) lastDay = d;
  };
  for (const s of firstServices) (serviceDays.get(s) ?? []).forEach(widen);
  if (firstDay === Infinity) for (const list of serviceDays.values()) list.forEach(widen);
  if (firstDay === Infinity) firstDay = lastDay = 0;
  for (const [s, list] of serviceDays) serviceDays.set(s, list.filter((d) => d >= firstDay && d <= lastDay));
  const alive = new Map<string, boolean>();
  for (const [s, list] of serviceDays) alive.set(s, list.length > 0);

  const boxed = rules.some((r) => r.box);
  const position = new Map<string, [number, number]>(
    boxed ? db.all("SELECT stop_id, stop_lat, stop_lon FROM stops").map((s) => [s.stop_id, [s.stop_lon, s.stop_lat]]) : []
  );
  const inBox = (box: NonNullable<PackRule["box"]>, stopId: string) => {
    const p = position.get(stopId);
    return !!p && p[0] != null && p[1] != null && p[0] >= box.lon[0] && p[0] <= box.lon[1] && p[1] >= box.lat[0] && p[1] <= box.lat[1];
  };

  // Stops get a number as they come; each pack renumbers the ones it uses
  const stopIds: string[] = [];
  const stopIndex = new Map<string, number>();
  const stopNo = (id: string) => {
    let n = stopIndex.get(id);
    if (n === undefined) (stopIndex.set(id, (n = stopIds.length)), stopIds.push(id));
    return n;
  };
  /** Stop names, read once a trip without a headsign needs its last stop's */
  let stopNames: Map<string, string | null> | undefined;
  const stopName = (id: string) =>
    (stopNames ??= new Map(db.all("SELECT stop_id, stop_name FROM stops").map((s) => [String(s.stop_id), s.stop_name]))).get(String(id));
  /** Stops that some trip not in any pack calls at: the schedule can't answer for them alone */
  const uncovered = new Set<number>();

  const models = rules.map(() => new Map<string, RouteModel>());
  const maxSeconds = rules.map(() => 0);
  const stats = { stopTimes: 0, trips: 0, negativeTravel: 0, tripsWithoutService: 0, seconds: 0 };
  let cur: string | null = null;
  let rows: any[] = [];
  const flush = () => {
    if (!rows.length) return;
    const tripRows = rows;
    rows = [];
    const t = meta.get(cur!);
    if (!t) return;
    const k = ruleOfRoute.get(t.route_id);
    const isAlive = alive.get(t.service_id) ?? false;
    if (k === undefined) {
      // An operator outside the schedule: its stops still need the API
      if (isAlive) for (const x of tripRows) uncovered.add(stopNo(x.stop_id));
      return;
    }
    const rule = rules[k];
    if (rule.aliveOnly && !isAlive) return;
    if (rule.box && !tripRows.some((x) => inBox(rule.box!, x.stop_id))) {
      for (const x of tripRows) uncovered.add(stopNo(x.stop_id));
      return;
    }
    let m = models[k].get(t.route_id);
    if (!m) models[k].set(t.route_id, (m = { patterns: new Map(), profiles: new Map(), trips: [] }));
    const start = tripRows[0].d ?? tripRows[0].a ?? 0;
    const stops = tripRows.map((x) => stopNo(x.stop_id));
    const flags = tripRows.map((x) => (x.p ?? 0) * 4 + (x.o ?? 0));
    const hs = tripRows.map((x) => x.h ?? "");
    // Without a headsign in the feed, the last stop's name (the same rule as the resolver's: common/headsign.ts)
    const head = tripHeadsign(t.trip_headsign, () => stopName(tripRows[tripRows.length - 1].stop_id)) ?? "";
    const dir = t.direction_id ?? null;
    const key = JSON.stringify([dir, head, t.wheelchair_accessible ?? 0, t.bikes_allowed ?? 0, stops, flags, hs]);
    let pat = m.patterns.get(key);
    if (!pat) m.patterns.set(key, (pat = { idx: m.patterns.size, dir, head, wc: t.wheelchair_accessible ?? 0, bk: t.bikes_allowed ?? 0, stops, flags, hs }));
    const travel: number[] = [];
    const dwell: number[] = [];
    let prevDep = start;
    for (let i = 0; i < tripRows.length; i++) {
      const dep = tripRows[i].d ?? tripRows[i].a ?? prevDep;
      const arr = tripRows[i].a ?? dep;
      if (i > 0) {
        if (arr < prevDep) stats.negativeTravel++;
        travel.push(Math.max(0, arr - prevDep));
      }
      dwell.push(Math.max(0, dep - arr));
      prevDep = dep;
    }
    if (prevDep > maxSeconds[k]) maxSeconds[k] = prevDep;
    const pkey = travel.join(",") + "/" + dwell.join(",");
    let prof = m.profiles.get(pkey);
    if (!prof) m.profiles.set(pkey, (prof = { idx: m.profiles.size, travel, dwell }));
    if (!isAlive) stats.tripsWithoutService++;
    m.trips.push({ id: cur!, pat: pat.idx, prof: prof.idx, svc: t.service_id, start });
    stats.trips++;
  };
  for (const row of db.iterate(
    `SELECT trip_id, stop_id, arrival_timestamp a, departure_timestamp d, pickup_type p, drop_off_type o, stop_headsign h
     FROM stop_times ORDER BY trip_id, stop_sequence`
  )) {
    if (row.trip_id !== cur) {
      flush();
      cur = row.trip_id;
    }
    rows.push(row);
    stats.stopTimes++;
  }
  flush();

  const lines = lineIndex(routeRows);
  const packs = rules.map((rule, k) =>
    encodePack({
      rule,
      routes: models[k],
      routeRows: routeRows.filter((r) => ruleOfRoute.get(String(r.route_id)) === k && (!rule.aliveOnly || models[k].has(String(r.route_id)))),
      lineOf: (id) => lines.canonical.get(id) ?? id,
      stopIds,
      uncovered,
      serviceDays,
      firstDay,
      maxSeconds: maxSeconds[k],
    })
  );
  stats.seconds = Math.round((Date.now() - t0) / 1000);
  return { packs, firstDay: dateOfDay(firstDay), lastDay: dateOfDay(lastDay), stats };
};

const encodePack = (o: {
  rule: PackRule;
  routes: Map<string, RouteModel>;
  routeRows: any[];
  lineOf: (routeId: string) => string;
  stopIds: string[];
  uncovered: Set<number>;
  serviceDays: Map<string, number[]>;
  firstDay: number;
  maxSeconds: number;
}): BuiltPack => {
  const rows = [...o.routeRows].sort((a, b) => byText(String(a.route_id), String(b.route_id)));
  const routeTable = rows.map((r): RouteTableRow => {
    const id = String(r.route_id);
    const c = routeColors(r);
    return [id, o.lineOf(id), trainLabel(r), routeTypeName(r.route_type) ?? null, c.color, c.textColor];
  });
  const models = rows.map((r) => o.routes.get(String(r.route_id)));

  // ---- strings, most used first (small numbers for the common ones); 0 = none
  const uses = new Map<string, number>();
  const use = (s: string | null) => {
    if (s) uses.set(s, (uses.get(s) ?? 0) + 1);
  };
  routeTable.forEach((row) => {
    if (row[1] !== row[0]) use(row[1]);
    for (let i = 2; i < 6; i++) use(row[i]);
  });
  for (const m of models) for (const p of m?.patterns.values() ?? []) (use(p.head), p.hs.forEach(use));
  const strings = [...uses].sort((a, b) => b[1] - a[1] || byText(a[0], b[0])).map(([s]) => s);
  const stringNo = new Map(strings.map((s, i) => [s, i + 1]));
  const str = (s: string | null) => (s ? stringNo.get(s)! : 0);

  // ---- stops and stop lists, numbered as the patterns first mention them (neighbours get neighbouring numbers)
  const stops: number[] = [];
  const localStop = new Map<number, number>();
  const seqs: number[][] = [];
  const seqNo = new Map<string, number>();
  const seqOf = (p: Pattern) => {
    const key = p.stops.join(",");
    let n = seqNo.get(key);
    if (n === undefined) {
      seqNo.set(key, (n = seqs.length));
      seqs.push(
        p.stops.map((s) => {
          let l = localStop.get(s);
          if (l === undefined) (localStop.set(s, (l = stops.length)), stops.push(s));
          return l;
        })
      );
    }
    return n;
  };
  const patternSeq = models.map((m) => [...(m?.patterns.values() ?? [])].map(seqOf));

  // ---- service days: a trip's service is the number of its set of days. Most used first.
  const maskOfService = new Map<string, bigint>();
  let base = Infinity;
  for (const m of models) for (const t of m?.trips ?? []) if (!maskOfService.has(t.svc)) {
    maskOfService.set(t.svc, 0n);
    for (const d of o.serviceDays.get(t.svc) ?? []) if (d < base) base = d;
  }
  if (base === Infinity) base = o.firstDay;
  for (const s of maskOfService.keys()) {
    let bits = 0n;
    for (const d of o.serviceDays.get(s) ?? []) bits |= 1n << BigInt(d - base);
    maskOfService.set(s, bits);
  }
  const maskUses = new Map<bigint, number>();
  for (const m of models) for (const t of m?.trips ?? []) maskUses.set(maskOfService.get(t.svc)!, (maskUses.get(maskOfService.get(t.svc)!) ?? 0) + 1);
  const masks = [...maskUses].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([m]) => m);
  const maskNo = new Map(masks.map((m, i) => [m, i]));

  // ---- sections
  const STOPS = writer(), COVERED = writer(), CAL = writer(), STRINGS = writer(), STYLES = writer(), SEQS = writer();
  const ROUTES = writer(), PATTERNS = writer(), PROFILES = writer(), TRIPS = writer(), IDS = writer();

  STOPS.u(stops.length);
  for (const s of stops) STOPS.str(o.stopIds[s]);
  const covered = Buffer.alloc(Math.ceil(stops.length / 8));
  let coveredStops = 0;
  stops.forEach((s, i) => {
    if (o.uncovered.has(s)) return;
    covered[i >> 3] |= 1 << (i & 7);
    coveredStops++;
  });
  COVERED.raw(covered);

  CAL.u(base);
  CAL.u(masks.length);
  for (const m of masks) {
    const bytes: number[] = [];
    for (let x = m; x > 0n; x >>= 8n) bytes.push(Number(x & 255n));
    CAL.bytes(Uint8Array.from(bytes));
  }

  for (const s of strings) STRINGS.str(s);

  const styles: string[] = [];
  const styleNo = new Map<string, number>();
  const styleOf = (row: RouteTableRow) => {
    const key = [str(row[2]), str(row[3]), str(row[4]), str(row[5])].join(",");
    let n = styleNo.get(key);
    if (n === undefined) (styleNo.set(key, (n = styles.length)), styles.push(key));
    return n;
  };
  const routeStyle = routeTable.map(styleOf);
  STYLES.u(styles.length);
  for (const s of styles) s.split(",").forEach((x) => STYLES.u(+x));

  SEQS.u(seqs.length);
  let prevStop = 0;
  for (const seq of seqs) {
    SEQS.u(seq.length);
    for (const s of seq) (SEQS.z(s - prevStop), (prevStop = s));
  }

  const built = new Map<string, BuiltRoute>();
  let prevId = "";
  let tripCount = 0, patternCount = 0, profileCount = 0;
  ROUTES.u(rows.length);
  routeTable.forEach((row, r) => {
    const id = row[0];
    const m = models[r];
    const k = sharedPrefix(prevId, id);
    ROUTES.u(k);
    ROUTES.str(id.slice(k));
    prevId = id;
    ROUTES.u(row[1] === id ? 0 : str(row[1]));
    ROUTES.u(routeStyle[r]);
    const patterns = [...(m?.patterns.values() ?? [])];
    ROUTES.u(patterns.length);
    const marks = [PROFILES.size(), TRIPS.size(), IDS.size()];
    if (!m) {
      for (let i = 0; i < 3; i++) ROUTES.u(0);
      return;
    }
    patterns.forEach((p, i) => {
      const hasFlags = p.flags.some((f) => f !== 0), hasHeadsigns = p.hs.some((h) => h !== "");
      PATTERNS.u(patternSeq[r][i]);
      PATTERNS.u((p.dir == null ? 0 : p.dir + 1) + p.wc * 4 + p.bk * 16 + (hasFlags ? 64 : 0) + (hasHeadsigns ? 128 : 0));
      PATTERNS.u(str(p.head));
      if (hasFlags) p.flags.forEach((f) => PATTERNS.u(f));
      if (hasHeadsigns) p.hs.forEach((h) => PATTERNS.u(str(h)));
    });

    // Profiles: the heads, then every travel time, then the dwell times of those that have any
    const profiles = [...m.profiles.values()];
    const hasDwell = profiles.map((p) => p.dwell.some((d) => d !== 0));
    PROFILES.u(profiles.length);
    profiles.forEach((p, i) => PROFILES.u(p.dwell.length * 2 + (hasDwell[i] ? 1 : 0)));
    for (const p of profiles) p.travel.forEach((x) => PROFILES.u(x));
    profiles.forEach((p, i) => hasDwell[i] && p.dwell.forEach((x) => PROFILES.u(x)));

    // Trips by pattern, service days, start (measured: 20% smaller than by id): runs of (pattern, service), then the starts
    // (a run's first against the run before, then steps), then the profiles
    const service = (t: Trip) => maskNo.get(maskOfService.get(t.svc)!)!;
    const trips = [...m.trips].sort((a, b) => a.pat - b.pat || service(a) - service(b) || a.start - b.start || byText(a.id, b.id));
    const runs: [number, number, number][] = [];
    for (const t of trips) {
      const last = runs[runs.length - 1];
      if (last && last[0] === t.pat && last[1] === service(t)) last[2]++;
      else runs.push([t.pat, service(t), 1]);
    }
    TRIPS.u(runs.length);
    for (const [pat, svc, count] of runs) (TRIPS.u(pat), TRIPS.u(svc), TRIPS.u(count));
    let i = 0, runStart = 0;
    for (const [, , count] of runs)
      for (let j = 0; j < count; j++, i++) {
        if (j > 0) TRIPS.u(trips[i].start - trips[i - 1].start);
        else (TRIPS.z(trips[i].start - runStart), (runStart = trips[i].start));
      }
    for (const t of trips) TRIPS.u(t.prof);
    // Ids: a step from the previous id's number where only that differs, else front coded
    let prevTrip = "";
    let prevParts = idParts("");
    for (const t of trips) {
      const parts = idParts(t.id);
      if (prevTrip && parts.head === prevParts.head && parts.tail === prevParts.tail && parts.digits.length === prevParts.digits.length && parts.digits.length > 0) {
        IDS.u(zigzag(Number(parts.digits) - Number(prevParts.digits)) + 1);
      } else {
        const shared = sharedPrefix(prevTrip, t.id);
        IDS.u(0);
        IDS.u(shared);
        IDS.str(t.id.slice(shared));
      }
      prevTrip = t.id;
      prevParts = parts;
    }
    ROUTES.u(PROFILES.size() - marks[0]);
    ROUTES.u(TRIPS.size() - marks[1]);
    ROUTES.u(IDS.size() - marks[2]);

    tripCount += trips.length;
    patternCount += patterns.length;
    profileCount += profiles.length;
    // What the route's timetable is, whatever the numbering: changes only when the timetable does
    const hash = createHash("sha1");
    hash.update(JSON.stringify(patterns.map((p) => [p.dir, p.head, p.wc, p.bk, p.stops.map((s) => o.stopIds[s]), p.flags, p.hs])));
    hash.update(JSON.stringify(profiles.map((p) => [p.travel, p.dwell])));
    hash.update(JSON.stringify(m.trips.map((t) => [t.id, t.pat, t.prof, t.svc, t.start])));
    built.set(id, { hash: hash.digest("hex").slice(0, 10), trips: trips.length, patterns: patterns.length });
  });

  const body = writer();
  body.u(FORMAT);
  body.u(o.rule.realtime ? 1 : 0);
  body.u(o.maxSeconds);
  for (const w of [STOPS, COVERED, CAL, STRINGS, STYLES, SEQS, ROUTES, PATTERNS, PROFILES, TRIPS, IDS]) body.bytes(w.buf());
  return {
    name: o.rule.name,
    raw: body.buf(),
    routes: built,
    routeTable,
    stopIds: stops.map((s) => o.stopIds[s]),
    stats: {
      routes: built.size,
      routeRows: rows.length,
      trips: tripCount,
      stops: stops.length,
      coveredStops,
      services: masks.length,
      patterns: patternCount,
      profiles: profileCount,
      maxSeconds: o.maxSeconds,
    },
  };
};
