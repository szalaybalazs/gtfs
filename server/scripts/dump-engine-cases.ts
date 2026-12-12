// Cases for comparing the offline engines with each other and with themselves after a change: the packs built from the local
// timetable.sqlite, a set of questions, and the shared (TypeScript) engine's answers. The iOS engine answers the same
// questions in app/parity/engine (run.sh there calls this script).
// Usage (from server/): npx tsx scripts/dump-engine-cases.ts <folder> [timetable.sqlite]
// Writes <folder>/<pack>.pack (unpacked), cases.json, expected.txt (one line per route and case, the form both engines
// print) and full.txt (a hash of every answer as the shared engine gives it: for comparing two runs of this script).
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSchedule } from "../src/common/schedule.ts";
import { openLocalDb } from "./local-db.ts";
const shared = new URL("../../shared/src/schedule/", import.meta.url).href;
const { decodePack, newTables, routeString, routeTripIds, routeTrips, runsOn }: Record<string, any> = await import(shared + "decode.ts");
const { RouteBook, EMPTY_REALTIME, dayNumber, indexSchedule, lastDeparture, localDate, parseRealtime, scheduleDepartures }: Record<string, any> = await import(shared + "engine.ts");
const { scheduleTimetable }: Record<string, any> = await import(shared + "timetable.ts");

const folder = process.argv[2];
if (!folder) {
  console.log("usage: npx tsx scripts/dump-engine-cases.ts <folder> [timetable.sqlite]");
  process.exit(1);
}
mkdirSync(folder, { recursive: true });
const { db } = openLocalDb(process.argv[3]);
const built = buildSchedule(db);
const tables = newTables();
const packStops: Record<string, string[]> = {};
for (const p of built.packs) {
  writeFileSync(join(folder, `${p.name}.pack`), p.raw);
  const before = tables.stops.length;
  decodePack(new Uint8Array(p.raw), tables);
  packStops[p.name] = tables.stops.slice(before);
}
const data = indexSchedule("local", null, tables);
const book = new RouteBook(tables.meta, tables.routes.map((r: any) => r.routeId));
const stopNames = new Map<string, string>(db.all("SELECT stop_id, stop_name FROM stops").map((s) => [s.stop_id, s.stop_name]));

// ---- which stops: the busiest and a random sample of every pack, and the biggest groups of platforms with one name
const calls = (stop: string) => {
  let n = 0;
  for (const o of data.atStop.get(data.stopNumber.get(stop)) ?? []) n += routeTrips(o.route).trips.byPattern[o.pattern].length;
  return n;
};
const callsAt = new Map<string, number>(data.stops.map((s: string) => [s, calls(s)]));
const busiest = (list: string[], n: number) => [...list].sort((a, b) => callsAt.get(b)! - callsAt.get(a)! || (a < b ? -1 : 1)).slice(0, n);
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed / 2 ** 31);
const pick = (list: string[], n: number) => Array.from({ length: Math.min(n, list.length) }, () => list[Math.floor(rand() * list.length)]);
const busy = busiest(packStops.bkk, 8);
const single = [...busy, ...pick(packStops.bkk, 60), ...busiest(packStops.rail ?? [], 6), ...pick(packStops.rail ?? [], 20), ...busiest(packStops.volan ?? [], 6), ...pick(packStops.volan ?? [], 20)];
const byName = new Map<string, string[]>();
for (const s of data.stops as string[]) {
  const name = stopNames.get(s);
  if (name) byName.set(name, [...(byName.get(name) ?? []), s]);
}
const total = (ids: string[]) => ids.reduce((n, s) => n + callsAt.get(s)!, 0);
const groups = [...byName.values()].filter((g) => g.length >= 3).sort((a, b) => total(b) - total(a) || (a[0] < b[0] ? -1 : 1)).slice(0, 10).map((g) => g.sort());
// More stops than a request may have (60): the engines cut the list
const tooMany = [...new Set(groups.flat())].slice(0, 75);
const linesAt = (stop: string): string[] => [...new Set<string>((data.atStop.get(data.stopNumber.get(stop)) ?? []).map((o: any) => o.route.routeId))];

// ---- the questions
type Query = { stopIds: string[]; routeIds?: string[]; limit: number; hours?: number; atLeast?: number; after?: number; now?: number; arrivals?: boolean; perLine?: number };
type Case =
  | { kind: "departures"; q: Query; rt?: number }
  | { kind: "last"; stopIds: string[]; routeIds: string[] | null; now: number; rt?: number }
  | { kind: "timetable"; stopId: string; routeId: string; days: number[] };
const cases: Case[] = [];
const ms = (t: string) => Date.parse(t);
// A weekday morning and night, the hours around midnight and the day's end, a weekend, the holidays
const times = ["2026-11-25T07:40:00+01:00", "2026-11-25T16:15:30+01:00", "2026-11-25T23:30:00+01:00", "2026-11-26T00:20:00+01:00", "2026-11-26T01:30:00+01:00",
  "2026-11-26T03:10:00+01:00", "2026-11-28T13:05:00+01:00", "2026-11-29T22:58:00+01:00", "2026-12-24T18:00:00+01:00", "2026-12-31T23:50:00+01:00"].map(ms);
for (const after of times) {
  for (const s of single) cases.push({ kind: "departures", q: { stopIds: [s], limit: 40, after } });
  for (const g of groups) cases.push({ kind: "departures", q: { stopIds: g, limit: 60, after } });
  cases.push({ kind: "departures", q: { stopIds: tooMany, limit: 200, after } });
  for (const stopIds of [...single.slice(0, 24).map((s) => [s]), ...groups.slice(0, 6)]) {
    // The clock instead of `after`, the look-ahead past the window, one row per line, arrivals, the longest window
    cases.push({ kind: "departures", q: { stopIds, limit: 30, now: after + 17_000 } });
    cases.push({ kind: "departures", q: { stopIds, limit: 40, hours: 1, atLeast: 10, after } });
    cases.push({ kind: "departures", q: { stopIds, limit: 300, perLine: 2, after } });
    cases.push({ kind: "departures", q: { stopIds, limit: 60, hours: 6, arrivals: true, after } });
    cases.push({ kind: "departures", q: { stopIds, limit: 500, hours: 9, perLine: 30, atLeast: 30, arrivals: true, after } });
    // One line, by the id of a variant and by the line's own id
    const line = linesAt(stopIds[0])[0];
    if (!line) continue;
    cases.push({ kind: "departures", q: { stopIds, routeIds: [line], limit: 30, after } });
    cases.push({ kind: "departures", q: { stopIds, routeIds: [book.canonical(line), "NO-SUCH-ROUTE"], limit: 30, hours: 2, atLeast: 5, after } });
  }
}
const lastTimes = ["2026-11-25T07:40:00+01:00", "2026-11-25T20:30:00+01:00", "2026-11-25T22:30:00+01:00", "2026-11-25T23:30:00+01:00", "2026-11-26T00:20:00+01:00",
  "2026-11-26T01:30:00+01:00", "2026-11-26T02:55:00+01:00", "2026-11-26T03:10:00+01:00", "2026-11-28T23:45:00+01:00", "2026-12-24T15:30:00+01:00"].map(ms);
for (const now of lastTimes) {
  for (const stopIds of [...single.map((s) => [s]), ...groups, tooMany]) {
    cases.push({ kind: "last", stopIds, routeIds: null, now });
    const lines = linesAt(stopIds[0]);
    if (lines.length) cases.push({ kind: "last", stopIds, routeIds: [lines[lines.length - 1]], now });
  }
}

// Realtime, as /realtime answers: delays, times, a cancelled trip (one day, every day), a skipped stop, another line, another
// day's vehicle, an update without a day, trips only the feed has (one ending here, one of an unknown line), a vehicle
// 45 min late that was due before the window
const realtime: any[] = [];
const rtAt = times[0];
const rtStops = [busy[0], busy[3], busy[6], single[10], single[11], groups[0][0]];
for (const stop of rtStops) {
  const rows = scheduleDepartures(data, book, EMPTY_REALTIME, { stopIds: [stop], limit: 40, after: new Date(rtAt) }, () => null) as any[];
  if (rows.length < 12) continue;
  const early = (scheduleDepartures(data, book, EMPTY_REALTIME, { stopIds: [stop], limit: 5, after: new Date(rtAt - 40 * 60_000) }, () => null) as any[])
    .find((x) => Date.parse(x.departure) < rtAt - 31 * 60_000 && !rows.some((y) => y.tripId === x.tripId));
  const at = rtAt / 1000;
  const other = (linesAt(busy[1]).find((l) => !linesAt(stop).includes(l)) ?? "3046") as string;
  const trips: any[] = [], u: any[] = [];
  const trip = (tripId: string, startDate: string | null, routeId: string | null, lastSeq: number | null = null, lastStopId: string | null = null) => trips.push([tripId, startDate, routeId, lastSeq, lastStopId]) - 1;
  const of = (i: number, date?: string | null, route?: string) => trip(rows[i].tripId, date === undefined ? rows[i].serviceDate.replace(/-/g, "") : date, route ?? rows[i].route.routeId);
  const ts = (i: number) => Date.parse(rows[i].departure) / 1000;
  u.push([of(0), stop, 3, null, null, ts(0) + 110, ts(0) + 120, 0]);
  u.push([of(1), stop, 3, 300, 300, null, null, 0]);
  u.push([of(4), stop, 3, null, null, null, null, 1]);
  u.push([of(5, undefined, other), stop, 3, null, 60, null, null, 0]);
  u.push([of(6, "20261124"), stop, 3, 600, 600, null, null, 0]);
  u.push([of(7, null), stop, null, null, null, null, ts(7) - 3000, 0]);
  u.push([of(8, null), stop, 2, -30, null, null, null, 0]);
  const live = trip("LIVE-1", "20261125", other, 9, busy[1]);
  u.push([live, stop, 5, null, null, at + 1190, at + 1200, 0]);
  u.push([live, busy[1], 9, null, null, at + 1800, at + 1800, 0]);
  u.push([live, busy[2], 10, null, null, at + 1900, at + 1900, 1]);
  u.push([trip("LIVE-2", null, other, 7, "NO-SUCH-STOP"), stop, 7, null, null, at + 600, null, 0]);
  u.push([trip("LIVE-3", "20261125", "NO-SUCH-ROUTE"), stop, 2, null, null, at + 700, at + 700, 0]);
  u.push([trip("LIVE-4", "20261125", other, 4, busy[2]), stop, 4, null, 20, at + 900, at + 905, 0]);
  if (early) u.push([trip(early.tripId, early.serviceDate.replace(/-/g, ""), early.route.routeId), stop, null, 2700, 2700, null, null, 0]);
  const c = [[rows[2].tripId, rows[2].serviceDate.replace(/-/g, "")], [rows[3].tripId, null], [rows[9].tripId, "20261124"]];
  const rt = realtime.push({ v: 1, at, h: at, trips, u, c }) - 1;
  for (const stopIds of [[stop], [stop, busy[1], busy[2]]]) {
    cases.push({ kind: "departures", q: { stopIds, limit: 40, after: rtAt }, rt });
    cases.push({ kind: "departures", q: { stopIds, limit: 40, arrivals: true, now: rtAt }, rt });
    cases.push({ kind: "departures", q: { stopIds, routeIds: [other], limit: 40, after: rtAt }, rt });
    cases.push({ kind: "departures", q: { stopIds, routeIds: [rows[5].route.routeId], limit: 40, after: rtAt }, rt });
    cases.push({ kind: "departures", q: { stopIds, limit: 300, perLine: 2, after: rtAt }, rt });
    cases.push({ kind: "departures", q: { stopIds, limit: 40, hours: 1, atLeast: 20, after: rtAt + 20 * 3_600_000 }, rt });
    cases.push({ kind: "last", stopIds, routeIds: null, now: rtAt, rt });
    cases.push({ kind: "last", stopIds, routeIds: [rows[0].route.routeId], now: rtAt + 15 * 3_600_000, rt });
  }
}

const weekday = dayNumber(localDate(times[0])), saturday = dayNumber(localDate(times[6]));
for (const stop of single.slice(0, 60)) {
  for (const line of new Set(linesAt(stop).map((l) => book.canonical(l)))) {
    cases.push({ kind: "timetable", stopId: stop, routeId: line, days: [weekday - 1, weekday, weekday + 1] });
    cases.push({ kind: "timetable", stopId: stop, routeId: line, days: [saturday] });
  }
}

// ---- the answers
const s = (x: unknown) => (x == null ? "~" : x === true ? "1" : x === false ? "0" : String(x));
const departureLine = (d: any) =>
  [d.tripId, d.serviceDate, d.stopId, d.route?.routeId, d.route?.shortName, d.route?.color, d.route?.textColor, d.route?.type, d.headsign, !!d.terminates, !!d.frontDoor, !!d.onRequest,
    Date.parse(d.arrival), Date.parse(d.departure), d.arrivalDelay, d.departureDelay, d.realtime, d.wheelchairAccessible === "AVAILABLE", d.bikesAllowed === "ALLOWED"].map(s).join("|");
// FNV-1a over numbers and UTF-16 code units (the iOS side does the same)
class Hash {
  h = 0x811c9dc5;
  int(v: number) {
    this.h = Math.imul(this.h ^ v, 16777619) >>> 0;
  }
  str(v: string | null) {
    if (v == null) return this.int(-1);
    this.int(v.length);
    for (let i = 0; i < v.length; i++) this.int(v.charCodeAt(i));
  }
}
const lines: string[] = [], full: string[] = [];
// The decoders: the service days, then every route's patterns, runs and every trip's times at every stop
const cal = new Hash();
for (let svc = 0; svc < data.calendar.masks.length; svc++) for (let k = -1; k <= data.calendar.masks[svc].length * 8; k++) cal.int(runsOn(data.calendar, svc, data.calendar.base + k) ? 1 : 0);
lines.push(`C\t${data.calendar.base}\t${data.calendar.masks.length}\t${data.lookBackDays}\t${data.stops.length}\t${cal.h}`);
let tripCount = 0;
for (const route of tables.routes) {
  const h = new Hash();
  for (const p of route.patterns) {
    for (const v of [p.direction, p.wheelchair, p.bikes, p.stops.length]) h.int(v);
    h.str(routeString(route, p.headsign));
    for (let k = 0; k < p.stops.length; k++) {
      h.str(data.stops[p.stops[k]]);
      h.int(p.flags[k]);
      h.str(routeString(route, p.stopHeadsigns[k]));
    }
  }
  const { profiles, trips } = routeTrips(route);
  const ids = routeTripIds(route);
  for (let p = 0; p < route.patterns.length; p++) {
    h.int(trips.byPattern[p].length);
    if (trips.byPattern[p].length) h.int(trips.byPattern[p][0]);
    // What the scan goes by: a pattern's runs (one service each, sorted by start), the latest departure per stop position
    h.int(trips.patternRuns[2 * p]);
    h.int(trips.patternRuns[2 * p + 1]);
  }
  for (const v of trips.runFirst) h.int(v);
  for (const v of profiles.maxDep) h.int(v);
  for (let t = 0; t < trips.count; t++) {
    h.str(ids[t]);
    for (const v of [trips.pattern[t], trips.service[t], trips.start[t]]) h.int(v);
    const arr = profiles.arr[trips.profile[t]], dep = profiles.dep[trips.profile[t]];
    h.int(dep.length);
    for (let k = 0; k < dep.length; k++) (h.int(trips.start[t] + arr[k]), h.int(trips.start[t] + dep[k]));
  }
  tripCount += trips.count;
  lines.push(`R\t${route.routeId}\t${route.patterns.length}\t${trips.count}\t${h.h}`);
}
const name = (id: string) => stopNames.get(id) ?? null;
// What the iOS side needs of the stop names: the ends of the trips only the feed has
const usedNames: Record<string, string> = {};
for (const r of realtime) for (const t of r.trips) if (t[4] && stopNames.has(t[4])) usedNames[t[4]] = stopNames.get(t[4])!;
const t0 = performance.now();
const spent = { departures: 0, last: 0, timetable: 0 }, count = { departures: 0, last: 0, timetable: 0 };
let rowCount = 0;
cases.forEach((c, i) => {
  const rt = (stopIds: string[]) => ("rt" in c && c.rt != null ? parseRealtime(realtime[c.rt], stopIds) : EMPTY_REALTIME);
  const t = performance.now();
  let answer: any, line: string;
  if (c.kind === "departures") {
    const { after, ...q } = c.q;
    answer = scheduleDepartures(data, book, rt(c.q.stopIds), after == null ? q : { ...q, after: new Date(after) }, name);
    line = [answer.length, ...answer.map(departureLine)].join("\t");
    rowCount += answer.length;
  } else if (c.kind === "last") {
    answer = lastDeparture(data, book, rt(c.stopIds), { stopIds: c.stopIds, routeIds: c.routeIds }, c.now);
    line = s(answer?.getTime());
  } else {
    answer = scheduleTimetable(data, book, c);
    line = [answer.length, ...answer.map((e: any) => [e.tripId, e.serviceDate, e.departure.getTime(), e.headsign, e.accessible].map(s).join("|"))].join("\t");
  }
  spent[c.kind] += performance.now() - t;
  count[c.kind]++;
  lines.push(`${c.kind[0].toUpperCase()}${i}\t${line}`);
  full.push(createHash("sha1").update(JSON.stringify(answer ?? null)).digest("hex"));
});

writeFileSync(join(folder, "cases.json"), JSON.stringify({ packs: built.packs.map((p) => p.name), stopNames: usedNames, realtime, cases }));
writeFileSync(join(folder, "expected.txt"), lines.join("\n") + "\n");
writeFileSync(join(folder, "full.txt"), full.join("\n") + "\n");
const per = (k: keyof typeof spent) => `${count[k]} ${k} ${(spent[k] / Math.max(1, count[k])).toFixed(3)} ms each`;
console.log(`${tables.routes.length} routes, ${tripCount} trips, ${cases.length} cases (${per("departures")} with ${rowCount} rows, ${per("last")}, ${per("timetable")}; ${realtime.length} with realtime) in ${Math.round(performance.now() - t0)} ms -> ${folder}`);
