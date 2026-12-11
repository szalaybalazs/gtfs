// Parity check: the apps' offline departures engine (web/src/lib/schedule) against the GraphQL `departures` resolver, both on
// the local timetable.sqlite, schedule only (no realtime). Run from server/:  npx tsx scripts/check-schedule-parity.ts [sqlite]
// Prints a line per mismatching case and a summary; exits 1 on any mismatch.
import { buildSchedule } from "../src/common/schedule.ts";
import { connection, openLocal } from "../src/db.ts";
import { LOOK_BACK_DAYS, resolvers } from "../src/resolvers.ts";
import { prepareLocalCalendar } from "../src/common/calendar.ts";
import { openLocalDb } from "./local-db.ts";
// The web/mobile engine (shared/) lives outside this project (loaded at run time, so server type-checking doesn't pull the web sources in)
const web = new URL("../../shared/src/schedule/", import.meta.url).href;
const { decodePack, newTables } = await import(web + "decode.ts");
const { EMPTY_REALTIME, RouteBook, covers, indexSchedule, parseRealtime, scheduleDepartures }: Record<string, any> = await import(web + "engine.ts");
type DeparturesQuery = { stopIds: string[]; routeIds?: string[]; limit?: number; hours?: number; atLeast?: number; after?: string; arrivals?: boolean; perLine?: number };
type Realtime = unknown;
import { feeds, notifyFeedUpdate } from "../src/realtimeFeed.ts";
import { realtimeFor } from "../src/realtimeHandler.ts";
const onFeedUpdateListeners = () => (notifyFeedUpdate("trips"), notifyFeedUpdate("vehicles"));

const file = process.argv[2] ?? "./timetable.sqlite";
// No realtime: the resolver's feed refresh must fail fast and quietly (and never reach BKK with a key)
globalThis.fetch = (async () => {
  throw new Error("offline");
}) as any;
const quiet = console.error;
console.error = () => {};

const { db } = openLocalDb(file);
const t0 = Date.now();
const built = buildSchedule(db);
const tables = newTables();
const packStops: Record<string, string[]> = {};
for (const p of built.packs) {
  const before = new Set<string>(tables.stops);
  decodePack(new Uint8Array(p.raw), tables);
  packStops[p.name] = tables.stops.filter((s: string) => !before.has(s)).sort();
}
const data = indexSchedule("local", null, tables);
const routes: any[] = tables.routes;
console.log(`schedule built and decoded in ${Date.now() - t0} ms: ${routes.length} routes, ${data.stops.length} stops (${built.packs.map((p) => `${p.name} ${p.stats.trips} trips`).join(", ")})`);
// The engine looks back as far as the longest trip needs; the resolver a fixed number of days
const needed = Math.floor(Math.max(...built.packs.map((p) => p.stats.maxSeconds)) / 86_400);
if (needed > LOOK_BACK_DAYS) {
  console.log(`the longest trip needs ${needed} days of look-back, the resolver has LOOK_BACK_DAYS = ${LOOK_BACK_DAYS}`);
  process.exit(1);
}

openLocal(file);
prepareLocalCalendar(connection());
const Q: any = resolvers.Query;
// Route names as the apps get them: the packs' route rows
const book = new RouteBook(tables.meta, routes.map((r) => r.routeId));
const stopNames = new Map(db.all("SELECT stop_id, stop_name FROM stops").map((s) => [s.stop_id, s.stop_name]));

const norm = (d: any) =>
  [d.tripId, d.serviceDate, d.stopId, d.route?.routeId, d.route?.shortName, d.route?.color, d.route?.textColor, d.route?.type, d.headsign, !!d.terminates, !!d.frontDoor, !!d.onRequest,
    new Date(d.arrival).toISOString(), new Date(d.departure).toISOString(), d.arrivalDelay, d.departureDelay, d.realtime,
    d.wheelchairAccessible, d.bikesAllowed].join("|");

// Busy interchanges, the variant lines (41, 61), trams 4 and 6, HÉV, and a random sample
const busy = db.all(
  `SELECT st.stop_id FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id JOIN routes r ON r.route_id = t.route_id
   WHERE r.agency_id IN ('BKK','HEV') GROUP BY st.stop_id ORDER BY COUNT(*) DESC LIMIT 8`
).map((r) => r.stop_id);
const variantStops = db.all(
  `SELECT st.stop_id, t.route_id FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id
   WHERE t.route_id IN ('3410','3411','3610','3611','3046','3040','3060') GROUP BY st.stop_id, t.route_id ORDER BY COUNT(*) DESC LIMIT 10`
);
const hev = db.all(`SELECT st.stop_id FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id WHERE t.route_id LIKE 'H%' GROUP BY st.stop_id LIMIT 4`).map((r) => r.stop_id);
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed / 2 ** 31);
const pick = (list: string[], n: number) => Array.from({ length: Math.min(n, list.length) }, () => list[Math.floor(rand() * list.length)]);
const sample = pick(packStops.bkk, 40);
// Trains and Volán: busy stops, a random sample, the stops of the trains that run past 48:00, and named lines (S50 …) by both ids.
// Only stops the schedule has whole: the others are the API's (and must stay so: `partial` below)
const at0 = Date.parse("2026-11-25T07:40:00+01:00");
const whole = (list: string[]) => covers(data, list, at0) as string[];
const busiest = (where: string, n: number) =>
  whole(db.all(`SELECT st.stop_id FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id JOIN routes r ON r.route_id = t.route_id
                WHERE ${where} GROUP BY st.stop_id ORDER BY COUNT(*) DESC LIMIT 200`).map((r) => r.stop_id)).slice(0, n);
const railBusy = busiest("r.agency_id IN ('198','134','1743')", 8);
const railSample = whole(pick(packStops.rail ?? [], 30));
const volanBusy = busiest("r.agency_id LIKE 'hkir_V%'", 8);
const volanSample = whole(pick(packStops.volan ?? [], 120)).slice(0, 30);
const longTrips = db.all(`SELECT DISTINCT st.stop_id FROM stop_times st WHERE st.trip_id IN (SELECT trip_id FROM stop_times WHERE departure_timestamp >= 100800) AND st.departure_timestamp >= 86400`).map((r) => r.stop_id);
const longStops = whole(longTrips.filter((s) => (packStops.rail ?? []).includes(s))).slice(0, 25);
const named = db.all(
  `SELECT st.stop_id, t.route_id FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id JOIN routes r ON r.route_id = t.route_id
   WHERE r.agency_id IN ('198','hkir_V') AND r.route_short_name IN ('S50','S70','G43','Z72','300','880') GROUP BY r.route_short_name`
).filter((v) => whole([v.stop_id]).length && data.routeById.has(v.route_id));
const partial = (packStops.volan ?? []).filter((s) => !whole([s]).length);
console.log(`extra stops: rail ${railBusy.length} busy + ${railSample.length} + ${longStops.length} on long trips, Volán ${volanBusy.length} busy + ${volanSample.length} (${partial.length} of its ${packStops.volan?.length ?? 0} stops only partly covered: left to the API), ${named.length} named lines`);


const times = ["2026-11-25T07:40:00+01:00", "2026-11-25T23:30:00+01:00", "2026-11-26T00:20:00+01:00", "2026-11-26T03:10:00+01:00",
  "2026-11-28T13:05:00+01:00", "2026-11-29T22:58:00+01:00", "2026-12-24T18:00:00+01:00", "2026-12-30T23:50:00+01:00", "2026-12-31T23:50:00+01:00"];
const cases: DeparturesQuery[] = [];
for (const after of times) {
  for (const s of [...busy, ...hev, ...sample]) cases.push({ stopIds: [s], limit: 40, after });
  cases.push({ stopIds: busy.slice(0, 4), limit: 300, perLine: 4, arrivals: true, after });
  cases.push({ stopIds: busy.slice(0, 2), limit: 60, hours: 6, arrivals: true, after });
  // Sparse stops: the look-ahead to the next day
  for (const s of sample.slice(0, 12)) cases.push({ stopIds: [s], limit: 40, hours: 1, atLeast: 10, after });
  cases.push({ stopIds: sample.slice(0, 5), limit: 60, hours: 2, perLine: 2, atLeast: 15, after });
  for (const v of variantStops) {
    cases.push({ stopIds: [v.stop_id], routeIds: [v.route_id], limit: 30, after });
    cases.push({ stopIds: [v.stop_id], routeIds: [book.canonical(v.route_id)], limit: 30, after });
  }
  cases.push({ stopIds: variantStops.map((v) => v.stop_id), routeIds: ["3040", "3060"], limit: 50, after });
  for (const s of [...railBusy, ...railSample, ...volanBusy, ...volanSample]) cases.push({ stopIds: [s], limit: 40, after });
  for (const s of [...railBusy.slice(0, 4), ...railSample.slice(0, 8), ...volanSample.slice(0, 8)]) cases.push({ stopIds: [s], limit: 40, hours: 1, atLeast: 10, arrivals: true, after });
  for (const s of longStops) cases.push({ stopIds: [s], limit: 100, hours: 6, arrivals: true, after });
  cases.push({ stopIds: [...railBusy.slice(0, 3), ...volanBusy.slice(0, 3), ...busy.slice(0, 2)], limit: 300, perLine: 3, arrivals: true, after });
  for (const v of named) {
    cases.push({ stopIds: [v.stop_id], routeIds: [v.route_id], limit: 30, hours: 6, after });
    cases.push({ stopIds: [v.stop_id], routeIds: [book.canonical(v.route_id)], limit: 30, hours: 6, after });
  }
}

// Trains still on their way two days after they set out: asked for at the stops they reach past 48:00, on such a day
const late = db.all(
  `SELECT st.stop_id, st.departure_timestamp AS dep, MIN(cd.date) AS date FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id
   JOIN calendar_dates cd ON cd.service_id = t.service_id AND cd.exception_type = 1 AND cd.date >= 20261123
   WHERE st.departure_timestamp >= 172800 GROUP BY st.trip_id, st.stop_id LIMIT 12`
);
for (const l of late) {
  const d = String(l.date);
  const after = new Date(Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T00:00:00+01:00`) + l.dep * 1000 - 600_000).toISOString();
  cases.push({ stopIds: [l.stop_id], limit: 60, arrivals: true, after });
}

let ok = 0, bad = 0, rows = 0, engineMs = 0, nonEmpty = 0, compared = 0, total = 0;
const bkkStops = new Set(packStops.bkk);
let otherRows = 0, longRows = 0;
const resolverDefaults = { limit: 30, hours: 3, arrivals: false };
let beyond = 0;
const compare = async (q: DeparturesQuery, rt: Realtime) => {
  // As the apps: a request the schedule's calendar doesn't reach to the end of goes to the API
  if (covers(data, q.stopIds, q.after ? Date.parse(q.after as string) : Date.now()).length < q.stopIds.length) return (beyond++, []);
  total++;
  const server: any[] = await Q.departures(null, { ...resolverDefaults, ...q, after: q.after ? new Date(q.after as string) : undefined });
  const t = performance.now();
  const local: any[] = scheduleDepartures(data, book, rt, q, (id: string) => stopNames.get(id) ?? null);
  engineMs += performance.now() - t;
  let a = server.map(norm), b = local.map(norm);
  // Equal times may be ordered differently, and a full page may cut a tie differently: compare as sets, ignoring the last time
  const full = (n: number) => n >= Math.min(q.limit ?? 30, 400);
  if (full(a.length) || full(b.length)) {
    const cut = Math.min(new Date(server.at(-1)?.departure ?? 0).getTime(), new Date(local.at(-1)?.departure ?? 0).getTime());
    a = a.filter((x) => new Date(x.split("|")[13]).getTime() < cut);
    b = b.filter((x) => new Date(x.split("|")[13]).getTime() < cut);
  }
  const sa = new Set(a), sb = new Set(b);
  const onlyServer = a.filter((x) => !sb.has(x)), onlyLocal = b.filter((x) => !sa.has(x));
  rows += server.length;
  for (const d of server) {
    if (!bkkStops.has(d.stopId)) otherRows++;
    if (new Date(d.departure).getTime() - Date.parse(`${d.serviceDate}T00:00:00+01:00`) >= 48 * 3_600_000) longRows++;
  }
  if (server.length) nonEmpty++;
  compared += a.length;
  if (onlyServer.length || onlyLocal.length) {
    bad++;
    if (bad <= 15) console.log("MISMATCH", JSON.stringify(q), { onlyServer: onlyServer.slice(0, 3), onlyLocal: onlyLocal.slice(0, 3) });
  } else ok++;
  return local;
};
for (const q of cases) await compare(q, EMPTY_REALTIME);
const scheduleCases = total;

// Realtime merge: the same synthetic trip updates go into the resolver (its TEMP tables) and, through the /realtime
// handler's encoding, into the engine. Delays, timestamps, a cancelled trip, a skipped stop, a live route, a wrong start
// date, live-only trips (one ending here).
const after = "2026-11-25T07:40:00+01:00";
const at = new Date(after).getTime() / 1000;
let rtLive = 0;
// A vehicle more than half an hour late: scheduled 40 min before the window, running 45 min late, so still to come
let lateWanted = 0, lateShown = 0;
for (const stop of [busy[0], busy[5], variantStops[0].stop_id]) {
  const base = scheduleDepartures(data, book, EMPTY_REALTIME, { stopIds: [stop], limit: 40, after }, () => null);
  const d = base.map((x: any) => ({ ...x, ts: new Date(x.departure).getTime() / 1000, date: x.serviceDate.replace(/-/g, "") }));
  const row = (tripId: string, date: string | null, route: string | null, stopId: string | null, seq: number | null, ad: number | null, dd: number | null, dts: number | null, ats: number | null, rel: string | null) =>
    [tripId, null, date, 0, route, stopId, seq, ad, dd, dts == null ? null : String(dts), ats == null ? null : String(ats), rel, at, at];
  const r = (i: number) => d[i % d.length];
  const early = scheduleDepartures(data, book, EMPTY_REALTIME, { stopIds: [stop], limit: 5, after: new Date((at - 40 * 60) * 1000).toISOString() }, () => null)
    .map((x: any) => ({ ...x, ts: new Date(x.departure).getTime() / 1000, date: x.serviceDate.replace(/-/g, "") }))
    .find((x: any) => x.ts < at - 30 * 60 - 60 && !d.slice(0, 7).some((y: any) => y.tripId === x.tripId));
  if (early) lateWanted++;
  const feed = [
    row(r(0).tripId, r(0).date, r(0).route!.routeId, stop, 3, null, null, r(0).ts + 120, r(0).ts + 110, "SCHEDULED"),
    row(r(1).tripId, r(1).date, r(1).route!.routeId, stop, 3, 300, 300, null, null, "SCHEDULED"),
    row(r(2).tripId, r(2).date, r(2).route!.routeId, null, null, null, null, null, null, "CANCELED"),
    row(r(3).tripId, r(3).date, r(3).route!.routeId, stop, 3, null, null, null, null, "SKIPPED"),
    row(r(4).tripId, r(4).date, "3046", stop, 3, null, 60, null, null, "SCHEDULED"),
    row(r(5).tripId, "20261124", r(5).route!.routeId, stop, 3, 600, 600, null, null, "SCHEDULED"),
    row(r(6).tripId, null, r(6).route!.routeId, stop, 3, null, null, r(6).ts - 3000, null, "SCHEDULED"),
    row("LIVE-1", "20261125", "3046", stop, 5, null, null, at + 1200, at + 1190, "SCHEDULED"),
    row("LIVE-1", "20261125", "3046", busy[1], 9, null, null, at + 1800, at + 1800, "SCHEDULED"),
    row("LIVE-1", "20261125", "3046", busy[2], 10, null, null, at + 1900, at + 1900, "SKIPPED"),
    row("LIVE-2", null, "3046", stop, 7, null, null, null, at + 600, "SCHEDULED"),
    row("LIVE-3", "20261125", "NO-SUCH-ROUTE", stop, 2, null, null, at + 700, at + 700, "SCHEDULED"),
    ...(early ? [row(early.tripId, early.date, early.route!.routeId, stop, null, 2700, 2700, null, null, "SCHEDULED")] : []),
  ];
  feeds.trips = { rows: feed as any, header: Math.floor(Date.now() / 1000), fetchedAt: Date.now() };
  feeds.vehicles = { rows: [], header: 0, fetchedAt: Date.now() };
  onFeedUpdateListeners(); // the resolver's TEMP tables and the handler's index rebuild from these rows
  for (const q of [
    { stopIds: [stop], limit: 40, after },
    { stopIds: [stop], limit: 40, after, arrivals: true },
    { stopIds: [stop], limit: 40, after, routeIds: ["3040"] },
    { stopIds: [stop], limit: 300, perLine: 2, after },
  ] as DeparturesQuery[]) {
    const local = await compare(q, parseRealtime(realtimeFor(q.stopIds) as any, q.stopIds));
    rtLive += local.filter((x) => x.realtime).length;
    if (early && q.limit === 40 && !q.arrivals && !q.routeIds && local.some((x) => x.tripId === early.tripId && x.realtime)) lateShown++;
  }
}
console.error = quiet;
console.log(`${ok}/${total} cases identical (${beyond} more past the calendar's end: the API's; ${scheduleCases} schedule-only, ${total - scheduleCases} with realtime; ${rows} resolver rows, ${compared} compared after tie cuts, ${nonEmpty} non-empty, ${otherRows} rows at train and Volán stops, ${longRows} more than 48 h into their trip, ${rtLive} realtime rows, ${lateShown}/${lateWanted} vehicles over 30 min late still listed), ${bad} mismatching; engine ${(engineMs / total).toFixed(2)} ms/query`);
process.exit(bad || lateShown !== lateWanted ? 1 : 0);
