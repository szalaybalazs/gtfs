// Cases for comparing the iOS app's line and trip pages (app/timetable/Models/Schedule/ScheduleRoutes.swift) with the API's
// resolvers on the local timetable.sqlite, without realtime. app/parity/routes/run.sh calls it. The web's and Android's twin
// (shared/src/schedule/routes.ts) is compared here: exits 1 when a line or trip differs.
// Usage (from server/): npx tsx scripts/dump-route-cases.ts <folder> [timetable.sqlite]
// Writes <folder>/<pack>.pack (unpacked), cases.json (the stops' places, the questions) and expected.txt.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prepareLocalCalendar } from "../src/common/calendar.ts";
import { lineIndex } from "../src/common/routeVariants.ts";
import { buildSchedule } from "../src/common/schedule.ts";
import { connection, openLocal } from "../src/db.ts";
import { resolvers } from "../src/resolvers.ts";
import { openLocalDb } from "./local-db.ts";
const shared = new URL("../../shared/src/schedule/", import.meta.url).href;
const { decodePack, newTables, routeTripIds, routeTrips, runsOn }: Record<string, any> = await import(shared + "decode.ts");
const { RouteBook, indexSchedule }: Record<string, any> = await import(shared + "engine.ts");

const { scheduleDirections, scheduleTrip }: Record<string, any> = await import(shared + "routes.ts");
const { EMPTY_REALTIME }: Record<string, any> = await import(shared + "engine.ts");

const folder = process.argv[2];
if (!folder) {
  console.log("usage: npx tsx scripts/dump-route-cases.ts <folder> [timetable.sqlite]");
  process.exit(1);
}
const file = process.argv[3] ?? "./timetable.sqlite";
mkdirSync(folder, { recursive: true });
// No realtime: the resolver's feed refresh fails at once (and never reaches BKK)
globalThis.fetch = (async () => {
  throw new Error("offline");
}) as any;
const quiet = console.error;
console.error = () => {};

const { db } = openLocalDb(file);
const built = buildSchedule(db);
const tables = newTables();
for (const p of built.packs) {
  writeFileSync(join(folder, `${p.name}.pack`), p.raw);
  decodePack(new Uint8Array(p.raw), tables);
}
const data = indexSchedule("local", null, tables);
const book = new RouteBook(tables.meta, tables.routes.map((r: any) => r.routeId));
openLocal(file);
prepareLocalCalendar(connection());
const R = resolvers as any;

const places = Object.fromEntries(db.all("SELECT stop_id, stop_name, stop_lat, stop_lon FROM stops").map((s) => [s.stop_id, [s.stop_name, s.stop_lat, s.stop_lon]]));
const lines: string[] = [];

const packed = new Set<string>(tables.routes.flatMap((r: any) => routeTripIds(r)));
const ofRoute = new Map<string, { trip_id: string; n: number }[]>();
for (const t of db.all("SELECT t.route_id, t.trip_id, COUNT(*) AS n FROM trips t JOIN stop_times st ON st.trip_id = t.trip_id GROUP BY t.trip_id")) ofRoute.set(t.route_id, (ofRoute.get(t.route_id) ?? []).concat(t));
const index = lineIndex(db.all("SELECT * FROM routes") as any[]);
const partial: string[] = [];
const whole = (line: string) => {
  const trips = (index.variants.get(line) ?? [line]).flatMap((r) => ofRoute.get(r) ?? []);
  return trips.some((t) => t.n > 1) && trips.every((t) => packed.has(t.trip_id));
};
const ids = [...new Set<string>(tables.routes.map((r: any) => book.canonical(r.routeId)))].sort();
for (const routeId of ids) {
  // The packs leave out trips (Volán away from Budapest, trips that no longer run): such a line is the API's to complete, and so
  // is one of one-stop runs only (a train cut at the border)
  if (!whole(routeId)) { partial.push(routeId); continue; }
  const dirs = await R.Route.directions({ route_id: routeId });
  lines.push([`L\t${routeId}`, ...dirs.map((d: any) => [d.directionId, d.headsign, d.headsigns.join(";"), d.stops.map((s: any) => s.stopId ?? s.stop_id).join(",")].join("|"))].join("\t"));
}

// Every 400th trip, on the first day it runs from the calendar's start
const trips: [string, string, string][] = [];
let n = 0;
for (const route of tables.routes) {
  const { trips: t } = routeTrips(route), tripIds = routeTripIds(route);
  for (let i = 0; i < t.count; i++) {
    if (n++ % 400) continue;
    for (let d = data.calendar.base; d < data.calendar.base + 200; d++) {
      if (!runsOn(data.calendar, t.service[i], d)) continue;
      trips.push([tripIds[i], new Date(d * 86_400_000).toISOString().slice(0, 10), route.routeId]);
      break;
    }
  }
}
for (const [tripId, date] of trips) {
  const t = await R.Query.trip(null, { id: tripId, serviceDate: date });
  lines.push([`T\t${tripId}\t${date}\t${t.headsign}`, ...t.stops.map((s: any) => [s.stop.stopId ?? s.stop.stop_id, Date.parse(s.arrival) / 1000, Date.parse(s.departure) / 1000].join("|"))].join("\t"));
}
writeFileSync(join(folder, "cases.json"), JSON.stringify({ packs: built.packs.map((p) => p.name), places, now: Date.now() / 1000, lines: ids.filter((id) => !partial.includes(id)), trips }));
writeFileSync(join(folder, "expected.txt"), lines.join("\n") + "\n");
console.error = quiet;
const place = (id: string) => (places[id] ? { name: places[id][0], lat: places[id][1], lon: places[id][2] } : null);
const twin = [
  ...ids.filter((id) => !partial.includes(id)).map((id) =>
    [`L\t${id}`, ...scheduleDirections(data, book, id, place).map((d: any) => [d.directionId, d.headsign, d.headsigns.join(";"), d.stops.join(",")].join("|"))].join("\t")),
  // With the line, and (every third) without it: the ways a page asks
  ...trips.map(([tripId, serviceDate, routeId], i) => {
    const t = scheduleTrip(data, book, EMPTY_REALTIME, { tripId, serviceDate, routeId: i % 3 === 2 ? null : routeId });
    return [`T\t${tripId}\t${serviceDate}\t${t?.headsign}`, ...(t?.calls ?? []).map((c: any) => [c.stopId, c.arrival / 1000, c.departure / 1000].join("|"))].join("\t");
  }),
];
const wrong = lines.flatMap((l, i) => (twin[i] === l ? [] : [i]));
console.log(`shared/src/schedule/routes.ts: ${lines.length - wrong.length}/${lines.length} lines and trips identical to the resolvers`);
for (const i of wrong.slice(0, 4)) console.log(`< ${lines[i].slice(0, 400)}\n> ${twin[i]?.slice(0, 400)}`);
console.log(`${ids.length - partial.length} lines (${partial.length} more the packs have only in part, left out), ${trips.length} trips -> ${folder}`);
process.exit(wrong.length ? 1 : 0);
