// Round trip: builds the packs from the local timetable.sqlite, decodes them with the apps' decoder (shared/) and checks that
// every trip comes back as the database has it (stops, times, boarding flags, headsigns, route, service days), that the
// trips left out are the ones the rules leave out, and that a stop is marked covered exactly when no trip left out calls there.
// Run from server/:  npx tsx scripts/check-schedule-roundtrip.ts [sqlite]      Exits 1 on any difference.
import { BUDAPEST_BOX, buildSchedule } from "../src/common/schedule.ts";
import { openLocalDb } from "./local-db.ts";
const shared = new URL("../../shared/src/schedule/", import.meta.url).href;
const { decodePack, newTables, routeString, routeTripIds, routeTrips, runsOn }: Record<string, any> = await import(shared + "decode.ts");
const { indexSchedule, dayNumber }: Record<string, any> = await import(shared + "engine.ts");

const { db } = openLocalDb(process.argv[2]);
const built = buildSchedule(db);
const tables = newTables();
for (const p of built.packs) decodePack(new Uint8Array(p.raw), tables);
const data = indexSchedule("local", null, tables);

let bad = 0;
const fail = (msg: string) => {
  if (++bad <= 20) console.log("DIFFERENT", msg);
};

// trip id -> where it was decoded
const where = new Map<string, [any, number]>();
for (const route of data.routes) routeTripIds(route).forEach((id: string, t: number) => (where.has(id) ? fail(`trip ${id} twice`) : where.set(id, [route, t])));

const first = dayNumber(built.firstDay), final = dayNumber(built.lastDay);
const days = new Map<string, number[]>();
for (const d of db.all("SELECT service_id, date FROM calendar_dates WHERE exception_type = 1")) {
  const day = dayNumber(String(d.date));
  if (day >= first && day <= final) days.set(d.service_id, [...(days.get(d.service_id) ?? []), day]);
}
const lastDay = Math.max(...[...days.values()].flat());
const agency = new Map<string, string>(db.all("SELECT route_id, agency_id FROM routes").map((r) => [String(r.route_id), String(r.agency_id)]));
const meta = new Map<string, any>(db.all("SELECT * FROM trips").map((t) => [t.trip_id, t]));
const box = new Set<string>(
  db.all("SELECT stop_id FROM stops WHERE stop_lon BETWEEN ? AND ? AND stop_lat BETWEEN ? AND ?", ...BUDAPEST_BOX.lon, ...BUDAPEST_BOX.lat).map((s) => s.stop_id)
);
const partly = new Set<string>();
// The rule of common/headsign.ts written out again, to keep this check independent: the feed's headsign, else the last stop's name
const names = new Map<string, string>(db.all("SELECT stop_id, stop_name FROM stops").map((s) => [s.stop_id, s.stop_name ?? ""]));
const headsign = (t: any, rows: any[]) => (String(t.trip_headsign ?? "").trim() ? String(t.trip_headsign) : names.get(rows[rows.length - 1].stop_id) ?? "");
let seen = 0, dead = 0, outside = 0, calls = 0;

const check = (id: string, rows: any[]) => {
  const t = meta.get(id);
  const a = agency.get(t.route_id) ?? "";
  const rule = a === "BKK" || a === "HEV" ? "bkk" : a === "198" || a === "134" || a === "1743" ? "rail" : a.startsWith("hkir_V") ? "volan" : null;
  const alive = days.has(t.service_id);
  const found = where.get(id);
  const expected = rule === "bkk" || (rule === "rail" && alive) || (rule === "volan" && alive && rows.some((x) => box.has(x.stop_id)));
  if (!expected) {
    if (found) fail(`trip ${id} should be left out`);
    if (!alive && rule) dead++;
    else {
      outside++;
      for (const x of rows) partly.add(x.stop_id);
    }
    return;
  }
  if (!found) return fail(`trip ${id} is missing`);
  seen++;
  const [route, i] = found;
  const { trips, profiles } = routeTrips(route);
  const p = route.patterns[trips.pattern[i]];
  const arr = profiles.arr[trips.profile[i]], dep = profiles.dep[trips.profile[i]];
  if (route.routeId !== String(t.route_id)) fail(`trip ${id} route ${route.routeId}`);
  if (p.stops.length !== rows.length || arr.length !== rows.length) return fail(`trip ${id}: ${p.stops.length} stops, ${rows.length} in the database`);
  if (p.direction !== (t.direction_id ?? -1) || p.wheelchair !== (t.wheelchair_accessible ?? 0) || p.bikes !== (t.bikes_allowed ?? 0)) fail(`trip ${id} direction/wheelchair/bikes`);
  if ((routeString(route, p.headsign) ?? "") !== headsign(t, rows)) fail(`trip ${id} headsign`);
  rows.forEach((x, k) => {
    calls++;
    if (data.stops[p.stops[k]] !== x.stop_id) fail(`trip ${id} stop ${k}`);
    if (trips.start[i] + arr[k] !== x.a || trips.start[i] + dep[k] !== x.d) fail(`trip ${id} time at stop ${k}: ${trips.start[i] + arr[k]}/${trips.start[i] + dep[k]}, database ${x.a}/${x.d}`);
    if (p.flags[k] !== (x.p ?? 0) * 4 + (x.o ?? 0)) fail(`trip ${id} flags at stop ${k}`);
    if ((routeString(route, p.stopHeadsigns[k]) ?? "") !== (x.h ?? "")) fail(`trip ${id} stop headsign at ${k}`);
  });
  const runs = new Set(days.get(t.service_id) ?? []);
  for (let d = first - 1; d <= lastDay + 130; d++) if (runsOn(data.calendar, trips.service[i], d) !== runs.has(d)) return fail(`trip ${id} service day ${d}`);
};

let cur: string | null = null;
let rows: any[] = [];
for (const row of db.iterate("SELECT trip_id, stop_id, arrival_timestamp a, departure_timestamp d, pickup_type p, drop_off_type o, stop_headsign h FROM stop_times ORDER BY trip_id, stop_sequence")) {
  if (row.trip_id !== cur) {
    if (cur != null) check(cur, rows);
    cur = row.trip_id;
    rows = [];
  }
  rows.push(row);
}
if (cur != null) check(cur, rows);
if (seen !== where.size) fail(`${where.size} trips decoded, ${seen} of them in the database`);

let covered = 0;
data.stops.forEach((id: string, n: number) => {
  if ((data.covered[n] === 1) === partly.has(id)) fail(`stop ${id} covered flag ${data.covered[n]}`);
  covered += data.covered[n];
});
console.log(`${seen} trips (${calls} calls) identical to the database; left out: ${dead} without a day from ${built.firstDay} to ${built.lastDay}, ${outside} Volán runs that never touch the Budapest box`);
console.log(`${data.stops.length} stops, ${covered} fully covered, ${data.stops.length - covered} only partly (the API answers for those); ${bad} differences`);
process.exit(bad ? 1 : 0);
