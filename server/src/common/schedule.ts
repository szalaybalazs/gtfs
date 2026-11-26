import { createHash } from "node:crypto";
import { routeTypeName } from "../constants.ts";
import { routeVariantIndex, trainLabel } from "./routeVariants.ts";

// Offline schedule: trips stored as patterns, split into route shards.
//
// Per route: the distinct stop lists ("patterns"), the distinct travel-time profiles, and one small record per trip.
// A stop's departures are derived on the device: find the stop in a pattern, then trip start + the profile's offset at that
// position. See server/docs/schedule-format.md for the byte layout.
//
// Shards must only change when the timetable of a route changes, so everything in them is stable between feed versions:
//  - stops and services are numbered through append-only dictionaries (a removed stop keeps its number, new ones are appended)
//  - dates are NOT in the shards: they live in the small calendar file (service number -> bit mask of dates)
//  - routes go to a shard by a hash of their id (fnv1a), never by size

export const FORMAT = 1;
export const BUCKETS = 64;

export type Db = {
  all(sql: string, ...params: unknown[]): any[];
  iterate(sql: string, ...params: unknown[]): Iterable<any>;
};

const writer = () => {
  const a: number[] = [];
  return {
    u(n: number) {
      while (n >= 128) {
        a.push((n % 128) | 128);
        n = Math.floor(n / 128);
      }
      a.push(n);
    },
    str(x: string) {
      const b = Buffer.from(x, "utf8");
      this.u(b.length);
      for (const c of b) a.push(c);
    },
    bytes(b: Buffer) {
      this.u(b.length);
      for (const c of b) a.push(c);
    },
    buf: () => Buffer.from(a),
  };
};

/** fnv1a over the UTF-8 bytes: clients need the same function only if they bucket routes themselves (the manifest lists them too) */
export const bucketOf = (routeId: string) => {
  let h = 2166136261;
  for (const c of Buffer.from(routeId, "utf8")) {
    h ^= c;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % BUCKETS;
};

type Pattern = { idx: number; dir: number; head: number; wc: number; bk: number; stops: number[]; flags: number[]; hs: number[] };
type Profile = { idx: number; travel: number[]; dwell: number[] };
type RouteModel = {
  patterns: Map<string, Pattern>;
  profiles: Map<string, Profile>;
  trips: { id: string; pat: number; prof: number; svc: number; start: number }[];
  strings: Map<string, number>;
};

export type BuiltRoute = { routeId: string; bytes: Buffer; hash: string; trips: number; patterns: number; profiles: number };
export type Built = {
  /** bucket -> concatenated routes (raw, not yet compressed) */
  shards: Map<number, { raw: Buffer; routes: string[] }>;
  routes: Map<string, BuiltRoute>;
  /** append-only dictionaries: index = number used in the shards */
  stops: string[];
  services: string[];
  /** numbers actually referenced by this version */
  usedStops: Set<number>;
  usedServices: Set<number>;
  calendar: { base: number; masks: string[]; services: number[] };
  /** Every route of the agencies in scope: [rawId, lineId, shortName, type, color, textColor] (see buildRouteTable) */
  routeTable: RouteTableRow[];
  stats: { stopTimes: number; trips: number; nullTimes: number; negativeTravel: number; tripsWithoutService: number; seconds: number };
};

const epochDay = (yyyymmdd: string | number) => {
  const s = String(yyyymmdd);
  return Math.round(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) / 86_400_000);
};

export type RouteTableRow = [string, string, string | null, string | null, string | null, string | null];

/**
 * The route table the apps name departures with: one row per route id of the agencies in scope, as the API's Route
 * (shortName, GraphQL RouteType name, colours) with lineId = the public id variants of one line share (routeVariantIndex,
 * the same grouping the resolvers use; the lowest id of the group, else the route's own id). Sorted by route id.
 */
export const buildRouteTable = (db: Db, agencies: string[]): RouteTableRow[] => {
  const rows = db.all(`SELECT * FROM routes WHERE agency_id IN (${agencies.map(() => "?").join(",")})`, ...agencies);
  const { canonical } = routeVariantIndex(rows);
  return rows
    .map((r): RouteTableRow => {
      const id = String(r.route_id);
      return [id, canonical.get(id) ?? id, trainLabel(r), routeTypeName(r.route_type) ?? null, r.route_color ?? null, r.route_text_color ?? null];
    })
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
};

export const buildSchedule = (db: Db, opts: { agencies: string[]; prevStops: string[]; prevServices: string[] }): Built => {
  const t0 = Date.now();
  const agencyMarks = opts.agencies.map(() => "?").join(",");
  const scope = `JOIN routes r ON r.route_id = t.route_id WHERE r.agency_id IN (${agencyMarks})`;

  const meta = new Map<string, any>(
    db
      .all(
        `SELECT t.trip_id, t.route_id, t.service_id, t.direction_id, t.trip_headsign, t.wheelchair_accessible, t.bikes_allowed FROM trips t ${scope}`,
        ...opts.agencies
      )
      .map((m) => [m.trip_id, m])
  );

  // Append-only dictionaries: keep the old numbering, add the new ones sorted
  const extend = (prev: string[], current: string[]) => {
    const list = [...prev];
    const index = new Map(list.map((s, i) => [s, i]));
    for (const s of [...new Set(current)].sort()) if (!index.has(s)) (index.set(s, list.length), list.push(s));
    return { list, index };
  };
  const stopDict = extend(
    opts.prevStops,
    db
      .all(`SELECT DISTINCT st.stop_id FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id ${scope}`, ...opts.agencies)
      .map((r) => r.stop_id)
  );
  const serviceDict = extend(opts.prevServices, [...meta.values()].map((m) => m.service_id));

  // Calendar: service number -> mask of the dates it runs on (calendar_dates, exception_type 1: all BKK uses)
  // Only the services of the trips in scope: other operators' dates would add masks nothing refers to
  const inScope = new Set([...meta.values()].map((m) => m.service_id));
  const dates = db.all(`SELECT service_id, date FROM calendar_dates WHERE exception_type = 1`).filter((d) => inScope.has(d.service_id));
  const days = dates.map((d) => epochDay(d.date));
  const base = days.length ? days.reduce((a, b) => Math.min(a, b)) : 0;
  const bits = new Map<string, bigint>();
  dates.forEach((d, i) => bits.set(d.service_id, (bits.get(d.service_id) ?? 0n) | (1n << BigInt(days[i] - base))));
  const maskList = [...new Set(bits.values())].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const maskIndex = new Map(maskList.map((m, i) => [m, i]));
  const calendar = {
    base,
    masks: maskList.map((m) => m.toString(16)),
    services: serviceDict.list.map((sid) => (bits.has(sid) ? maskIndex.get(bits.get(sid)!)! : -1)),
  };

  const routes = new Map<string, RouteModel>();
  const modelOf = (id: string) => {
    let m = routes.get(id);
    if (!m) routes.set(id, (m = { patterns: new Map(), profiles: new Map(), trips: [], strings: new Map() }));
    return m;
  };
  const str = (m: RouteModel, s: string) => {
    if (!m.strings.has(s)) m.strings.set(s, m.strings.size + 1);
    return m.strings.get(s)!;
  };

  const stats = { stopTimes: 0, trips: 0, nullTimes: 0, negativeTravel: 0, tripsWithoutService: 0, seconds: 0 };
  const usedStops = new Set<number>();
  const usedServices = new Set<number>();
  let cur: string | null = null;
  let rows: any[] = [];
  const flush = () => {
    if (!rows.length) return;
    const t = meta.get(cur!);
    const m = modelOf(t.route_id);
    const start = rows[0].d ?? rows[0].a ?? 0;
    const stops = rows.map((x) => stopDict.index.get(x.stop_id)!);
    stops.forEach((s) => usedStops.add(s));
    const flags = rows.map((x) => (x.p ?? 0) * 4 + (x.o ?? 0));
    const hs = rows.map((x) => (x.h ? str(m, x.h) : 0));
    const head = str(m, t.trip_headsign ?? "");
    const key = [t.direction_id ?? 0, head, t.wheelchair_accessible ?? 0, t.bikes_allowed ?? 0, stops.join(","), flags.join(","), hs.join(",")].join("|");
    let pat = m.patterns.get(key);
    if (!pat)
      m.patterns.set(
        key,
        (pat = { idx: m.patterns.size, dir: t.direction_id ?? 0, head, wc: t.wheelchair_accessible ?? 0, bk: t.bikes_allowed ?? 0, stops, flags, hs })
      );
    const travel: number[] = [];
    const dwell: number[] = [];
    let prevDep = start;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].d == null || rows[i].a == null) stats.nullTimes++;
      const dep = rows[i].d ?? rows[i].a ?? prevDep;
      const arr = rows[i].a ?? dep;
      if (i > 0) {
        if (arr < prevDep) stats.negativeTravel++;
        travel.push(Math.max(0, arr - prevDep));
      }
      dwell.push(Math.max(0, dep - arr));
      prevDep = dep;
    }
    const pkey = travel.join(",") + "/" + dwell.join(",");
    let prof = m.profiles.get(pkey);
    if (!prof) m.profiles.set(pkey, (prof = { idx: m.profiles.size, travel, dwell }));
    const svc = serviceDict.index.get(t.service_id)!;
    usedServices.add(svc);
    if (calendar.services[svc] < 0) stats.tripsWithoutService++;
    m.trips.push({ id: cur!, pat: pat.idx, prof: prof.idx, svc, start });
    stats.trips++;
    rows = [];
  };
  for (const row of db.iterate(
    `SELECT st.trip_id, st.stop_id, st.arrival_timestamp a, st.departure_timestamp d, st.pickup_type p, st.drop_off_type o, st.stop_headsign h
     FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id ${scope} ORDER BY st.trip_id, st.stop_sequence`,
    ...opts.agencies
  )) {
    if (row.trip_id !== cur) {
      flush();
      cur = row.trip_id;
    }
    rows.push(row);
    stats.stopTimes++;
  }
  flush();

  // Serialize every route, then pack the routes of a bucket into one shard (routes sorted by id)
  const built = new Map<string, BuiltRoute>();
  for (const [routeId, m] of [...routes].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const S = writer(), P = writer(), TR = writer(), DW = writer(), PR = writer(), T = writer(), ID = writer();
    [...m.strings.keys()].forEach((s) => S.str(s));
    const patterns = [...m.patterns.values()];
    P.u(patterns.length);
    for (const p of patterns) {
      P.u(p.dir * 4 + p.wc);
      P.u(p.bk);
      P.u(p.head);
      P.u(p.stops.length);
      for (let i = 0; i < p.stops.length; i++) (P.u(p.stops[i]), P.u(p.flags[i]), P.u(p.hs[i]));
    }
    const profiles = [...m.profiles.values()];
    PR.u(profiles.length);
    for (const p of profiles) {
      PR.u(p.dwell.length);
      p.travel.forEach((x) => TR.u(x));
      p.dwell.forEach((x) => DW.u(x));
    }
    // Trips sorted by id: ids front-coded, and (measured) smaller overall than sorting by pattern and start
    const trips = [...m.trips].sort((a, b) => (a.id < b.id ? -1 : 1));
    T.u(trips.length);
    let prevId = "";
    for (const t of trips) {
      T.u(t.pat);
      T.u(t.prof);
      T.u(t.svc);
      T.u(t.start);
      let k = 0;
      while (k < prevId.length && k < t.id.length && prevId[k] === t.id[k]) k++;
      // The shared length is in UTF-16 code units (the clients count the same way); never split a surrogate pair
      if (k > 0 && (t.id.charCodeAt(k - 1) & 0xfc00) === 0xd800) k--;
      ID.u(k);
      ID.str(t.id.slice(k));
      prevId = t.id;
    }
    const body = writer();
    body.str(routeId);
    for (const w of [S, P, TR, DW, PR, T, ID]) body.bytes(w.buf());
    const bytes = body.buf();
    built.set(routeId, {
      routeId,
      bytes,
      hash: createHash("sha1").update(bytes).digest("hex").slice(0, 10),
      trips: trips.length,
      patterns: patterns.length,
      profiles: profiles.length,
    });
  }

  const byBucket = new Map<number, BuiltRoute[]>();
  for (const r of built.values()) {
    const b = bucketOf(r.routeId);
    byBucket.set(b, [...(byBucket.get(b) ?? []), r]);
  }
  const shards = new Map<number, { raw: Buffer; routes: string[] }>();
  for (const [b, rs] of byBucket) {
    const head = writer();
    head.u(FORMAT);
    head.u(rs.length);
    shards.set(b, { raw: Buffer.concat([head.buf(), ...rs.map((r) => r.bytes)]), routes: rs.map((r) => r.routeId) });
  }
  stats.seconds = Math.round((Date.now() - t0) / 1000);
  const routeTable = buildRouteTable(db, opts.agencies);
  return { shards, routes: built, stops: stopDict.list, services: serviceDict.list, usedStops, usedServices, calendar, routeTable, stats };
};
