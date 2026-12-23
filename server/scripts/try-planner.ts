// Tries the experimental offline journey planner (shared/src/planner, design: shared/docs/planner.md) on the local
// timetable.sqlite: plans named Budapest trips, checks invariants (also against an independent connection scan), measures
// query time and memory, and compares the pruning bounds. Reads only; no network.
// Run from server/:  npx tsx scripts/try-planner.ts [sqlite] [--samples=300] [--quiet]
// WALK_GRAPH=path (an .osm.pbf extract or a stored walking graph): with OpenStreetMap's walks between stops, as the walks file
// gives them on a device (common/walks.ts).
import { readFileSync } from "node:fs";
import v8 from "node:v8";
import vm from "node:vm";
import { PACKS, buildSchedule } from "../src/common/schedule.ts";
import { openLocalDb } from "./local-db.ts";
import { buildStopsSnapshot } from "../src/common/stopsSnapshot.ts";
import { buildWalkGraph, decodeWalkGraph, encodeWalks, stopWalks } from "../src/common/walks.ts";
// shared/ lives outside this project (loaded at run time, as check-schedule-parity.ts does)
const shared = new URL("../../shared/src/", import.meta.url).href;
const { decodePack, newTables, routeTrips, routeTripIds, runsOn }: Record<string, any> = await import(shared + "schedule/decode.ts");
const { RouteBook, indexSchedule, dayNumber, serviceBase }: Record<string, any> = await import(shared + "schedule/engine.ts");
const { buildNetwork, stopsFromSnapshot, timetableFor }: Record<string, any> = await import(shared + "planner/network.ts");
const { planJourneys, DEFAULT_SETTINGS }: Record<string, any> = await import(shared + "planner/plan.ts");
const { buildHubTable, exactBounds, minGraph }: Record<string, any> = await import(shared + "planner/bounds.ts");
const { workspace }: Record<string, any> = await import(shared + "planner/raptor.ts");
const { applyWalks, decodeWalks }: Record<string, any> = await import(shared + "planner/walks.ts");

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--")) ?? "./timetable.sqlite";
const SAMPLES = Number(args.find((a) => a.startsWith("--samples="))?.slice(10) ?? 300);
v8.setFlagsFromString("--expose-gc");
const gc: () => void = vm.runInNewContext("gc");
const mem = () => {
  gc();
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
};
const MB = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

// ---- the data the apps have on the device: the schedule's packs and the stops snapshot. PACKS=bkk,rail,volan picks the
// packs (default bkk: the named trips and the timings below are Budapest's)
const { sqlite, db } = openLocalDb(file);
let t0 = performance.now();
const wanted = (process.env.PACKS ?? "bkk").split(",");
const built = buildSchedule(db, { packs: PACKS.filter((p) => wanted.includes(p.name)) });
const snapshot: any = buildStopsSnapshot(db.all).doc;
sqlite.close();
// Only bytes cross over, as on a device
const packBytes = built.packs.map((p) => new Uint8Array(p.raw));
let walksBytes: Uint8Array | null = null;
if (process.env.WALK_GRAPH) {
  const g = process.env.WALK_GRAPH.endsWith(".pbf") ? buildWalkGraph(readFileSync(process.env.WALK_GRAPH)) : decodeWalkGraph(readFileSync(process.env.WALK_GRAPH));
  const inPacks = new Set(built.packs.flatMap((p) => p.stopIds));
  const ws: { id: string; lat: number; lon: number }[] = [];
  for (const [, , lat, lon, , list] of snapshot.stations) for (const [id, , dLat, dLon] of list) if (dLat != null && inPacks.has(id)) ws.push({ id, lat: lat + dLat / 1e5, lon: lon + dLon / 1e5 });
  walksBytes = encodeWalks(ws, stopWalks(g, ws).pairs);
}
const input = { stations: JSON.stringify(snapshot) };
console.log(`schedule (${wanted.join(", ")}) built from ${file} in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

const m0 = mem();
const tables = newTables();
for (const b of packBytes) decodePack(b, tables);
const data = indexSchedule("local", null, tables);
const routes: any[] = tables.routes;
const book = new RouteBook(tables.meta, routes.map((r: any) => r.routeId));
// The snapshot as the clients parse it (shared/src/stopsSnapshot.ts)
const raw = JSON.parse(input.stations);
const stations = raw.stations.map(([stationId, name, lat, lon, , stops]: any[]) => ({
  stationId, name, lat, lon,
  stops: stops.map(([stopId, , dLat, dLon]: any[]) => ({ stopId, lat: dLat == null ? NaN : lat + dLat / 1e5, lon: dLon == null ? NaN : lon + dLon / 1e5 })),
}));
const m1 = mem();
t0 = performance.now();
const net = buildNetwork(data, stopsFromSnapshot(stations));
if (walksBytes) applyWalks(net, decodeWalks(walksBytes));
const tNet = performance.now() - t0;
const m2 = mem();
const DATE = "2026-11-25";
t0 = performance.now();
const tt = timetableFor(net, DATE);
const tDay = performance.now() - t0;
const m3 = mem();
t0 = performance.now();
minGraph(net);
const tGraph = performance.now() - t0;
workspace(net, tt);
const m4 = mem();
let usable = 0;
for (const u of net.usable) usable += u;
let walked = 0, noWalk = 0;
for (const w of net.fpWalk) w > 0 ? walked++ : w < 0 && noWalk++;
console.log(`${routes.length} routes, ${data.stops.length} stops (${usable} served with a position), ${net.fpTo.length} footpaths <= 400 m${walksBytes ? `: ${walked} with OpenStreetMap's walk, ${noWalk} with none` : " (estimated)"}`);
console.log(`timetable ${DATE}: ${tt.lines.length} lines, ${tt.trips} trips (with the evening before and the morning after)`);
console.log(`build: network ${tNet.toFixed(0)} ms, day timetable ${tDay.toFixed(0)} ms (decodes every route's trips), bounds graph ${tGraph.toFixed(0)} ms`);
console.log(`memory: decoded schedule (patterns only) + parsed stops snapshot ${MB(m1 - m0)}; planner extra: network ${MB(m2 - m1)}, day timetable incl. all trips decoded ${MB(m3 - m2)}, bounds graph + search scratch ${MB(m4 - m3)}; total extra ${MB(m4 - m1)}`);

// ---- helpers
const S = DEFAULT_SETTINGS;
const at = (iso: string) => new Date(`${iso}+01:00`).getTime();
const hm = (sec: number) => {
  const s = ((Math.round(sec) % 86400) + 86400) % 86400;
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}${sec >= 86400 ? "⁺¹" : ""}`;
};
const min = (sec: number) => (Math.abs(sec) < 60 ? `${Math.round(sec)} s` : `${Math.round(sec / 6) / 10} min`.replace(".0 ", " "));

function print(j: any, settings: any = S) {
  const head = `${hm(j.departure)} → ${hm(j.arrival)}  ${Math.round((j.arrival - j.departure) / 60)} min, ${j.rides} ride${j.rides === 1 ? "" : "s"}, walk ${j.walkM} m`;
  let note = "";
  if (j.hurry) note = j.hurry.gainS != null ? `  ⇒ ${min(j.hurry.gainS)} earlier than the safe ${hm(j.hurry.safeArrival)}, for ${min(j.hurry.needS)} made up` : `  (no safe option)`;
  console.log(`  [${j.labels.join(", ") || "alternative"}] ${head}${note}`);
  for (const l of j.legs) {
    if (l.kind === "ride") {
      console.log(`      ${hm(l.dep)} ${String(l.line).padEnd(5)} ${l.from.name} → ${l.to.name} ${hm(l.arr)}  (towards ${l.headsign ?? "?"}, ${l.stopsBetween} stops between)`);
      continue;
    }
    const c = l.connection;
    let line = `      ${hm(l.start)} walk ${l.distanceM} m, ${min(l.durationS)}`;
    if (l.role === "transfer" && l.distanceM === 0) line = `      ${hm(l.start)} change at the same stop`;
    if (l.role === "transfer" && l.distanceM > 0) line += ` to ${l.to.name}`;
    if (l.role === "access") line += ` to ${l.to.name}`;
    if (c?.hurry) line += `   ⚡ HURRY: ${min(c.availableS)} until it leaves; be there ${min(c.hurry.needS)} sooner (${c.hurry.kmh > settings.walkKmh ? `${c.hurry.kmh} km/h instead of ${settings.walkKmh}` : `your pace is enough, with only ${min(c.marginS)} to spare`})${c.ifMissedArrival != null ? `; if missed: arrive ${hm(c.ifMissedArrival)} (+${min(c.ifMissedArrival - j.arrival)})` : ""}`;
    else if (c?.fragile) line += `   ⚠ FRAGILE: ${min(c.marginS)} to spare${c.ifMissedArrival != null ? `; if missed: arrive ${hm(c.ifMissedArrival)} (+${min(c.ifMissedArrival - j.arrival)})` : ""}`;
    else if (c && l.role === "transfer") line += `   (${min(c.marginS)} to spare)`;
    console.log(line);
  }
}

// ---- invariants, checked against the schedule itself (not the planner's own structures)
const haversine = (a: any, b: any) => {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.sqrt(h));
};
const tripIndex = new Map<any, Map<string, number>>();
const failures: string[] = [];
/**
 * A change between two platforms at one point (H8's at Mátyásföld alsó) found by the hurry search: nothing to walk, so nothing to
 * hurry, and it is called safe with less than the slack to spare (T-81, found there; ordinary plans do it too). Counted, not failed.
 */
const tight = (j: any, settings: any = S) => j.kind === "safe" && j.legs.some((l: any) => l.role === "transfer" && l.from.stopId !== l.to.stopId && l.durationS === 0 && l.connection.availableS < settings.slackS && l.connection.availableS >= settings.hurrySlackS);
let tightOnes = 0;
let checkedJourneys = 0, checkedRides = 0, checkedConnections = 0;
function check(name: string, q: any, res: any, settings: any = S) {
  const fail = (msg: string) => failures.push(`${name}: ${msg}`);
  const T = (q.departAt - res.baseMs) / 1000;
  const day0 = dayNumber(res.date);
  const paceS = (m: number, kmh: number) => (m * settings.detour * 3.6) / kmh;
  for (const j of res.journeys) {
    checkedJourneys++;
    if (tight(j, settings)) tightOnes++;
    if (!q.aboard && j.departure < T) fail(`leaves ${hm(j.departure)} before the query time`);
    let clock = j.departure;
    let prevRide: any = null;
    for (let i = 0; i < j.legs.length; i++) {
      const l = j.legs[i];
      if (l.kind === "ride") {
        checkedRides++;
        if (l.dep < clock || l.arr < l.dep) fail(`times go backwards at ${l.line} ${hm(l.dep)}`);
        clock = l.arr;
        prevRide = l;
        // the ride exists: this trip runs on its service date and is at both stops at these times, boarding/alighting allowed
        const route = data.routeById.get(l.routeId);
        if (!route) { fail(`unknown route ${l.routeId}`); continue; }
        let ids = tripIndex.get(route);
        if (!ids) tripIndex.set(route, (ids = new Map(routeTripIds(route).map((id: string, k: number) => [id, k]))));
        const t = ids!.get(l.tripId);
        if (t === undefined) { fail(`unknown trip ${l.tripId}`); continue; }
        const { trips, profiles } = routeTrips(route);
        if (!runsOn(data.calendar, trips.service[t], dayNumber(l.serviceDate))) fail(`trip ${l.tripId} does not run on ${l.serviceDate}`);
        const off = trips.start[t] + (dayNumber(l.serviceDate) - day0) * 86400;
        const pat = route.patterns[trips.pattern[t]], arr = profiles.arr[trips.profile[t]], dep = profiles.dep[trips.profile[t]];
        const a = data.stopNumber.get(l.from.stopId), b = data.stopNumber.get(l.to.stopId);
        let ok = false;
        for (let x = 0; x < pat.stops.length && !ok; x++) {
          if (pat.stops[x] !== a || off + dep[x] !== l.dep - l.delayS || (pat.flags[x] >> 2 === 1 && !(q.aboard && i === 1))) continue; // (aboard: the stop left last, whoever could board there)
          for (let y = x + 1; y < pat.stops.length; y++) if (pat.stops[y] === b && off + arr[y] === l.arr - l.arrDelayS && (pat.flags[y] & 3) !== 1 && y - x - 1 === l.stopsBetween) ok = true;
        }
        if (!ok) fail(`${l.line} ${l.tripId} is not at ${l.from.name} ${hm(l.dep)} → ${l.to.name} ${hm(l.arr)} in the schedule`);
        continue;
      }
      // walks: the stated duration is the walk at the personal pace over the stated geometry, and it fits before the next ride
      if (l.start < clock) fail(`walk starts ${hm(l.start)} before ${hm(clock)}`);
      const straight = haversine(l.from, l.to);
      // a change with OpenStreetMap's walk: that / detour stands for the straight line (network.ts fpMetres)
      let eq = straight;
      if (l.role === "transfer" && l.from.stopId !== l.to.stopId) {
        const a = data.stopNumber.get(l.from.stopId), b = data.stopNumber.get(l.to.stopId);
        for (let k = net.fpOff[a]; k < net.fpOff[a + 1]; k++) if (net.fpTo[k] === b && net.fpWalk[k] > 0) eq = net.fpWalk[k] / settings.detour;
        for (let k = net.fpOff[a]; k < net.fpOff[a + 1]; k++) if (net.fpTo[k] === b && net.fpWalk[k] < 0) fail(`a change ${l.from.name} → ${l.to.name} where OpenStreetMap has no walk`);
      }
      const need = Math.ceil(paceS(eq, settings.walkKmh));
      if (Math.abs(need - l.durationS) > 2) fail(`walk ${l.role} takes ${l.durationS} s, recomputed ${need} s`);
      const next = j.legs[i + 1];
      if (l.role === "egress" || l.role === "direct") {
        if (l.start + l.durationS !== j.arrival) fail(`arrival ${hm(j.arrival)} is not the last walk's end`);
        clock = l.start + l.durationS;
        continue;
      }
      checkedConnections++;
      const c = l.connection;
      const from = l.role === "access" ? j.departure : q.aboard ? Math.max(Math.ceil(T), prevRide.arr) : prevRide.arr;
      if (c.availableS !== next.dep - from) fail(`available time wrong at ${l.to.name}`);
      const sameStop = l.role === "transfer" && l.from.stopId === l.to.stopId;
      if (l.role === "transfer" && !sameStop && straight > settings.maxTransferM + 1) fail(`transfer walk of ${Math.round(straight)} m`);
      if (l.role === "access" && straight > settings.maxAccessM + 1 && haversine(q.from, l.to) > 6001) fail(`access walk of ${Math.round(straight)} m`);
      if (c.hurry) {
        // not possible at the personal pace with the slack, possible at the hurried pace with the smaller one
        if (need + settings.slackS <= c.availableS) fail(`hurry flagged on a connection that holds at ${hm(next.dep)}`);
        const fast = Math.ceil(paceS(eq, settings.walkKmh * settings.hurryFactor)) + settings.hurrySlackS;
        if (fast > c.availableS + 2) fail(`hurried walk (${fast} s) does not fit ${c.availableS} s at ${l.to.name}`);
        if (c.hurry.kmh > settings.walkKmh * settings.hurryFactor + 0.06) fail(`hurry pace ${c.hurry.kmh} km/h above the limit`);
        if (Math.abs(c.hurry.needS - (need + settings.slackS - c.availableS)) > 2) fail(`hurry need wrong`);
      } else if (need + settings.slackS > c.availableS + 2 && !(need === 0 && !sameStop && c.availableS >= settings.hurrySlackS)) fail(`connection at ${l.to.name} ${hm(next.dep)}: ${c.availableS} s for a ${need} s walk + ${settings.slackS} s`);
      if (c.fragile !== (l.role === "transfer" && !c.hurry && c.marginS < settings.fragileMarginS)) fail(`fragile flag wrong`);
      if (c.ifMissedArrival != null && c.ifMissedArrival < j.arrival) fail(`missing a connection arrives earlier (${hm(c.ifMissedArrival)} < ${hm(j.arrival)})`);
      clock = from; // the ride's own check compares its departure with the walk's start
    }
    if (clock !== j.arrival) fail(`arrival ${hm(j.arrival)} != end of legs ${hm(clock)}`);
    if ((j.kind === "hurry") !== j.legs.some((l: any) => l.connection?.hurry)) fail(`kind does not match the legs`);
    if (j.hurry?.gainS != null && (j.hurry.gainS < settings.hurryMinGainS || j.hurry.gainS < settings.hurryGainRatio * j.hurry.needS)) fail(`hurry option below the thresholds`);
  }
  // no option is at least as good as another in every respect, and no route twice
  const key = (j: any) => [j.arrival, j.rides, j.walkS, j.effortS, j.fragile];
  for (const a of res.journeys)
    for (const b of res.journeys) {
      if (a === b) continue;
      const ka = key(a), kb = key(b);
      if (ka.every((x, i) => x <= kb[i]) && ka.some((x, i) => x < kb[i])) fail(`${hm(b.departure)}→${hm(b.arrival)} is dominated by ${hm(a.departure)}→${hm(a.arrival)}`);
      const sig = (j: any) => j.kind + "|" + j.legs.filter((l: any) => l.kind === "ride").map((l: any) => l.lineId).join(">");
      if (a.rides && sig(a) === sig(b)) fail(`the same lines twice: ${sig(a)}`);
    }
  const safe = res.journeys.filter((j: any) => j.kind === "safe");
  if (safe.length && !safe.some((j: any) => j.labels.includes("fastest"))) fail(`no fastest label`);
}

// ---- an independent earliest-arrival search (connection scan) with the same walking rules, to check the fastest safe arrival
type Conns = { n: number; from: Int32Array; to: Int32Array; dep: Int32Array; arr: Int32Array; trip: Int32Array; flags: Uint8Array; trips: number; uid: Map<string, number> };
function connections(date: string): Conns {
  const day = dayNumber(date);
  const rows: number[][] = [];
  let uid = 0;
  const uids = new Map<string, number>();
  for (const route of data.routes) {
    const { trips, profiles } = routeTrips(route);
    for (let t = 0; t < trips.count; t++)
      for (let o = -1; o <= 1; o++) {
        if (!runsOn(data.calendar, trips.service[t], day + o)) continue;
        const pat = route.patterns[trips.pattern[t]], arr = profiles.arr[trips.profile[t]], dep = profiles.dep[trips.profile[t]];
        const s = trips.start[t] + o * 86400;
        uid++;
        uids.set(`${route.routeId}|${t}|${o}`, uid);
        for (let k = 0; k + 1 < pat.stops.length; k++) rows.push([pat.stops[k], pat.stops[k + 1], s + dep[k], s + arr[k + 1], uid, (pat.flags[k] >> 2 !== 1 ? 1 : 0) | ((pat.flags[k + 1] & 3) !== 1 ? 2 : 0)]);
      }
  }
  rows.sort((a, b) => a[2] - b[2]); // stable: a trip's connections stay in order
  const n = rows.length;
  const c: Conns = { n, from: new Int32Array(n), to: new Int32Array(n), dep: new Int32Array(n), arr: new Int32Array(n), trip: new Int32Array(n), flags: new Uint8Array(n), trips: uid + 1, uid: uids };
  rows.forEach((r, i) => { c.from[i] = r[0]; c.to[i] = r[1]; c.dep[i] = r[2]; c.arr[i] = r[3]; c.trip[i] = r[4]; c.flags[i] = r[5]; });
  return c;
}
const BIG = 0x3fffffff;
const connCache = new Map<string, Conns>();
/** `on`: already riding this trip (its place in the route's trips), so many seconds late, instead of starting on foot */
function scan(date: string, q: any, settings: any = S, riding: { route: any; t: number; o: number; late: number; board: number } | null = null): number {
  if (!connCache.has(date)) connCache.set(date, connections(date));
  const c = connCache.get(date)!;
  const T = Math.ceil((q.departAt - serviceBase(date)) / 1000);
  const spm = (settings.detour * 3.6) / settings.walkKmh;
  const near = (p: any, radius: number) => {
    const out: [number, number][] = [];
    for (let s = 0; s < net.n; s++) if (net.usable[s]) { const d = haversine(p, { lat: net.lat[s], lon: net.lon[s] }); if (d <= radius) out.push([s, d]); }
    return out;
  };
  const ready = new Int32Array(net.n).fill(BIG), egress = new Int32Array(net.n).fill(BIG);
  if (!riding) for (const [s, d] of near(q.from, settings.maxAccessM)) ready[s] = T + Math.ceil(d * spm) + settings.slackS;
  for (const [s, d] of near(q.to, settings.maxAccessM)) egress[s] = Math.ceil(d * spm);
  const on = new Uint8Array(c.trips);
  let best = BIG;
  const reach = (s: number, a: number) => {
    if (a + egress[s] < best) best = a + egress[s];
    if (a + settings.slackS < ready[s]) ready[s] = a + settings.slackS;
    for (let k = net.fpOff[s]; k < net.fpOff[s + 1]; k++) {
      const w = net.fpWalk[k];
      if (w < 0 || net.fpDist[k] > settings.maxTransferM) continue;
      const r = a + Math.ceil((w > 0 ? w / settings.detour : net.fpDist[k]) * spm) + settings.slackS;
      if (r < ready[net.fpTo[k]]) ready[net.fpTo[k]] = r;
    }
  };
  let own = -1;
  if (riding) {
    const { route, t, o, late, board } = riding, { trips, profiles } = routeTrips(route), pat = route.patterns[trips.pattern[t]];
    own = c.uid.get(`${route.routeId}|${t}|${o}`)!;
    for (let k = board + 1; k < pat.stops.length; k++)
      if ((pat.flags[k] & 3) !== 1) reach(pat.stops[k], Math.max(T, trips.start[t] + o * 86400 + profiles.arr[trips.profile[t]][k] + late));
  }
  let lo = 0, hi = c.n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (c.dep[mid] >= T) hi = mid; else lo = mid + 1; }
  for (let i = lo; i < c.n && c.dep[i] < best; i++) {
    const tr = c.trip[i];
    if (tr === own) continue; // (at its live times above)
    if (!on[tr]) {
      if (!(c.flags[i] & 1) || ready[c.from[i]] > c.dep[i]) continue;
      on[tr] = 1;
    }
    if (!(c.flags[i] & 2)) continue;
    reach(c.to[i], c.arr[i]);
  }
  return best;
}

// ---- named trips
const P = (name: string, lat: number, lon: number) => ({ name, lat, lon });
const places = {
  gazdagret: P("Gazdagrét, Torbágy utca", 47.471, 18.996),
  wekerle: P("Wekerletelep, Kós Károly tér", 47.4567, 19.123),
  rozsadomb: P("Rózsadomb, Apostol utca", 47.518, 19.031),
  bosnyak: P("Zugló, Bosnyák tér", 47.519, 19.113),
  matyasfold: P("Mátyásföld, Imre utca", 47.508, 19.201),
  hidegkut: P("Pesthidegkút, Templom utca", 47.563, 18.956),
  rakospalota: P("Rákospalota, Kossuth utca", 47.564, 19.126),
  albertfalva: P("Albertfalva, Fehérvári út", 47.444, 19.044),
  deak: P("Deák Ferenc tér", 47.4975, 19.055),
  szellkalman: P("Széll Kálmán tér", 47.5075, 19.0247),
  corvinus: P("Corvinus Egyetem, Fővám tér", 47.4862, 19.0583),
  infopark: P("Infopark", 47.4705, 19.0597),
  keleti: P("Keleti pályaudvar", 47.5003, 19.084),
  ujpest: P("Újpest-központ", 47.5605, 19.0897),
  kobanyaKispest: P("Kőbánya-Kispest", 47.4634, 19.1497),
  bekasmegyer: P("Békásmegyer, Hatvany Lajos utca", 47.5985, 19.049),
  csepel: P("Csepel, Szent Imre tér", 47.429, 19.068),
  rakoskeresztur: P("Rákoskeresztúr, városközpont", 47.4785, 19.252),
  budafok: P("Budafok, Városház tér", 47.427, 19.039),
  huvosvolgy: P("Hűvösvölgy", 47.542, 18.964),
  szarvascsarda: P("Pestszentlőrinc, Szarvas csárda tér", 47.441, 19.183),
  florian: P("Óbuda, Flórián tér", 47.5417, 19.04),
  airport: P("Liszt Ferenc Airport 2", 47.433, 19.261),
  szentendre: P("Szentendre, HÉV", 47.661, 19.076),
  oktogon: P("Oktogon", 47.5053, 19.0633),
  moricz: P("Móricz Zsigmond körtér", 47.4777, 19.0473),
};
const named: [string, any, any, string][] = [
  ["Morning rush, Buda hills to a Pest university", places.gazdagret, places.corvinus, "2026-11-25T07:32:00"],
  ["Morning rush, garden suburb to the centre", places.wekerle, places.deak, "2026-11-25T07:41:00"],
  ["Morning rush, across the river", places.rozsadomb, places.infopark, "2026-11-25T08:03:00"],
  ["Suburb to suburb (east to north)", places.matyasfold, places.rakospalota, "2026-11-25T10:15:00"],
  ["Suburb to suburb (south Buda to south Pest)", places.budafok, places.szarvascsarda, "2026-11-25T14:20:00"],
  ["Evening rush, centre to outer Buda", places.oktogon, places.hidegkut, "2026-11-25T17:12:00"],
  ["Evening rush, north to south", places.bekasmegyer, places.csepel, "2026-11-25T16:48:00"],
  ["Short hop in the centre", places.keleti, places.moricz, "2026-11-25T12:05:00"],
  ["To the airport", places.szellkalman, places.airport, "2026-11-25T05:10:00"],
  ["Late evening, crossing midnight", places.ujpest, places.rakoskeresztur, "2026-11-25T23:38:00"],
  ["Night service after midnight", places.moricz, places.bosnyak, "2026-11-26T00:47:00"],
  ["HÉV from outside the city", places.szentendre, places.kobanyaKispest, "2026-11-25T18:30:00"],
];
const plan = (q: any) => planJourneys(net, book, q);
const queryOf = ([, from, to, time]: [string, any, any, string], settings?: any) => ({ from, to, departAt: at(time), settings });

// The machine is shared: a query's time is the median of three runs
const timed = (q: any): [number, any] => {
  const ms: number[] = [];
  let res: any;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    res = plan(q);
    ms.push(performance.now() - t);
  }
  return [ms.sort((a, b) => a - b)[1], res];
};
// warm-up (JIT, lazy decodes)
for (let i = 0; i < 3; i++) for (const n of named) plan(queryOf(n));

console.log(`\n================ named trips (walking ${S.walkKmh} km/h, hurry = ${S.walkKmh * S.hurryFactor} km/h, detour x${S.detour}, slack ${S.slackS} s) ================`);
const namedMs: number[] = [];
for (const n of named) {
  const q = queryOf(n);
  const [ms, res] = timed(q);
  namedMs.push(ms);
  check(n[0], q, res);
  console.log(`\n${n[0]}: ${n[1].name} → ${n[2].name}, leave ${n[3].slice(11, 16)}   [${ms.toFixed(1)} ms, ${res.runs} searches, ${res.journeys.length} options]`);
  if (!res.journeys.length) console.log("  no journey found");
  for (const j of res.journeys) print(j);
}

// ---- a sample of random trips: invariants, the independent check, timings, how often hurrying pays
let seed = 20261125;
const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff), seed / 0x80000000);
const usableStops: number[] = [];
for (let s = 0; s < net.n; s++) if (net.usable[s] && tt.slOff[s + 1] > tt.slOff[s]) usableStops.push(s);
const somewhere = () => {
  const s = usableStops[Math.floor(rand() * usableStops.length)];
  // up to ~350 m off the stop
  return { name: `near ${net.name[s]}`, lat: net.lat[s] + (rand() - 0.5) * 0.006, lon: net.lon[s] + (rand() - 0.5) * 0.009 };
};
const hours = ["06:50", "07:35", "08:10", "11:20", "15:45", "17:05", "19:30", "22:40", "23:50"];
const sample: [string, any, any, string][] = Array.from({ length: SAMPLES }, (_, i) => {
  const h = hours[i % hours.length];
  return [`sample ${i}`, somewhere(), somewhere(), `2026-11-25T${h}:${String(Math.floor(rand() * 60)).padStart(2, "0")}`];
});
const sampleMs: number[] = [];
let slowest: { ms: number; n: any } = { ms: 0, n: null };
const results: any[] = [];
let runs = 0;
for (const n of sample) {
  const q = queryOf(n);
  const [ms, res] = timed(q);
  sampleMs.push(ms);
  if (ms > slowest.ms) slowest = { ms, n };
  runs += res.runs;
  check(n[0], q, res);
  results.push(res);
}
const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((a.length * p) / 100))];
const stats = (a: number[]) => `median ${pct(a, 50).toFixed(1)} ms, p95 ${pct(a, 95).toFixed(1)} ms, max ${Math.max(...a).toFixed(1)} ms`;
console.log(`\n================ timing (Node ${process.version}, after warm-up) ================`);
console.log(`(each query's time is the median of three runs)`);
console.log(`named trips (${named.length}):  ${stats(namedMs)}`);
console.log(`random trips (${SAMPLES}): ${stats(sampleMs)}; ${(runs / SAMPLES).toFixed(1)} searches per query on average`);
{
  const res = plan(queryOf(slowest.n));
  const f = res.journeys.find((j: any) => j.labels.includes("fastest"));
  console.log(`slowest: ${slowest.n[1].name} → ${slowest.n[2].name} at ${slowest.n[3].slice(11, 16)}: ${slowest.ms.toFixed(1)} ms, ${res.runs} searches, ${res.journeys.length} options${f ? `, fastest ${Math.round((f.arrival - f.departure) / 60)} min with ${f.rides} rides` : ""}`);
  if (process.env.DEBUG_SLOW) { console.log(JSON.stringify(slowest.n)); for (const j of res.journeys) print(j); }
}
const mEnd = mem();
console.log(`memory after ${(SAMPLES + named.length) * 3 + named.length * 3} queries: ${MB(mEnd - m1)} above the decoded schedule (trip ids of used routes are decoded on demand)`);

// independent check of the fastest safe arrival
t0 = performance.now();
scan(DATE, queryOf(named[0]));
const tConn = performance.now() - t0;
const conns = connCache.get(DATE)!;
let same = 0, later = 0, earlier = 0, none = 0, scanMs = 0;
const laterBy: number[] = [];
const checkSet = [...named, ...sample.slice(0, Math.min(SAMPLES, 150))];
for (const n of checkSet) {
  const q = queryOf(n);
  const res = n[0].startsWith("sample") ? results[sample.indexOf(n)] : plan(q);
  const withRides = res.journeys.filter((j: any) => j.kind === "safe" && j.rides > 0);
  const mine = withRides.length ? Math.min(...withRides.map((j: any) => j.arrival)) : BIG;
  const t = performance.now();
  const ref = scan(res.date, q);
  scanMs += performance.now() - t;
  const walkOnly = res.journeys.find((j: any) => j.rides === 0);
  if (ref === BIG && mine === BIG) none++;
  else if (mine === ref) same++;
  else if (mine > ref) {
    // legitimate only when walking all the way is at least as fast, or the reference needs more rides than maxRides
    if (walkOnly && walkOnly.arrival <= ref) same++;
    else { later++; laterBy.push(mine - ref); }
  } else {
    earlier++;
    failures.push(`${n[0]}: planner arrives ${hm(mine)}, earlier than the reference scan ${hm(ref)}`);
  }
}

// ---- on a vehicle already (T-81): random trips under way, on time and late, some standing at a stop
const aboardSays: string[] = [];
{
  let equal = 0, longer = 0, none = 0, stay = 0, off = 0, standing = 0, late = 0;
  const ms: number[] = [];
  const compact = (d: string) => d.replace(/-/g, "");
  for (let i = 0; i < SAMPLES; i++) {
    const line = tt.lines[Math.floor(rand() * tt.lines.length)], k = Math.floor(rand() * line.n), last = line.stops.length - 1;
    const delay = i % 3 === 1 ? 60 + Math.floor(rand() * 900) : 0, start = line.start[k] + delay, dep = line.dep[k], arr = line.arr[k];
    // Every fourth: standing at a stop on the way, where the timetable has it wait
    let at0 = start + dep[0] + Math.floor(rand() * Math.max(1, arr[last] - dep[0]));
    const waits = Array.from({ length: Math.max(0, last - 1) }, (_, p) => p + 1).filter((p) => dep[p] - arr[p] > 1);
    if (i % 4 === 3 && waits.length) { const p = waits[Math.floor(rand() * waits.length)]; at0 = start + arr[p] + 1; }
    if (at0 < 3600 || at0 > 86_000 || at0 >= start + arr[last]) continue;
    const tripId = routeTripIds(line.route)[line.trip[k]], serviceDate = new Date((tt.day + line.day[k]) * 86_400_000).toISOString().slice(0, 10);
    const report = { seq: 1, stopId: data.stops[line.stops[0]], arrivalDelay: delay, departureDelay: delay, arrivalTime: null, departureTime: null };
    const delays = delay ? { of: (id: string, d: string) => (id === tripId && compact(d) === compact(serviceDate) ? [report] : undefined), routes: new Set([line.route.routeId]), days: new Map() } : null;
    const to = somewhere(), q: any = { from: to, to, departAt: serviceBase(DATE) + at0 * 1000, aboard: { routeId: line.route.routeId, tripId, serviceDate }, delays };
    const name = `aboard ${i} (${book.meta.get(line.route.routeId)?.shortName} ${tripId} ${hm(at0)}${delay ? ` +${delay} s` : ""} → ${to.name})`;
    const t = performance.now(), res = plan(q);
    ms.push(performance.now() - t);
    check(name, q, res);
    let board = 0;
    while (start + dep[board + 1] <= at0) board++;
    if (start + arr[board + 1] < at0) standing++;
    if (delay) late++;
    for (const j of res.journeys) {
      const r = j.legs[1];
      if (r?.kind !== "ride" || r.tripId !== tripId || r.serviceDate !== serviceDate) { failures.push(`${name}: a journey doesn't begin with the vehicle`); continue; }
      if (r.from.stopId !== data.stops[line.stops[board]]) failures.push(`${name}: boarded at ${r.from.name}, not the stop left last`);
      if (r.dep > at0 || r.dep !== start + dep[board]) failures.push(`${name}: left ${hm(r.dep)}`);
      if (r.delayS !== delay || r.arrDelayS !== delay) failures.push(`${name}: ${r.delayS}/${r.arrDelayS} s late`);
      if (j.legs[2]?.start < at0) failures.push(`${name}: off before now`);
      if (j.legs.some((l: any, n: number) => n > 1 && l.kind === "ride" && l.tripId === tripId && l.serviceDate === serviceDate)) failures.push(`${name}: back on the same vehicle`);
      if (j.legs.some((l: any) => l.connection?.missed)) failures.push(`${name}: a change missed from the start`);
      j.rides === 1 ? stay++ : off++;
    }
    const safe = res.journeys.filter((j: any) => j.kind === "safe" && !tight(j)), mine = safe.length ? Math.min(...safe.map((j: any) => j.arrival)) : BIG;
    const ref = scan(DATE, q, S, { route: line.route, t: line.trip[k], o: line.day[k], late: delay, board });
    if (mine === BIG && ref === BIG) none++;
    else if (mine === ref) equal++;
    else if (mine < ref) failures.push(`${name}: arrives ${hm(mine)}, earlier than the reference ${hm(ref)}`);
    else {
      // legitimate only when the reference needs more rides than allowed
      const more = plan({ ...q, settings: { maxRides: 8 } }).journeys.filter((j: any) => j.kind === "safe");
      if (more.length && Math.min(...more.map((j: any) => j.arrival)) === ref) longer++;
      else failures.push(`${name}: arrives ${mine === BIG ? "never" : hm(mine)}, the reference ${hm(ref)}`);
    }
  }
  // Not under way, or cancelled: nothing
  const line = tt.lines.find((l: any) => l.n > 3 && l.start[1] > 30_000)!, aboard = { routeId: line.route.routeId, tripId: routeTripIds(line.route)[line.trip[1]], serviceDate: new Date((tt.day + line.day[1]) * 86_400_000).toISOString().slice(0, 10) };
  const ask = (s: number, delays: any = null) => plan({ from: places.deak, to: places.deak, departAt: serviceBase(DATE) + s * 1000, aboard, delays }).journeys.length;
  const s1 = line.start[1] + line.dep[1][0], e1 = line.start[1] + line.arr[1][line.stops.length - 1];
  if (!ask(s1 + 1) || ask(s1 - 1) || ask(e1) || ask(s1 + 1, { of: () => null, routes: new Set([aboard.routeId]), days: new Map() })) failures.push("aboard: a vehicle not started, at its end or cancelled is planned from (or one just started isn't)");
  aboardSays.push(`on a vehicle already: ${ms.length} trips (${late} late, ${standing} standing at a stop), ${stats(ms)}; fastest arrival equal to the reference in ${equal}, later in ${longer} (needs more than ${S.maxRides} rides), no journey in ${none}; ${stay} journeys stay on, ${off} change`);
}
console.log(`\n================ checks ================`);
for (const s of aboardSays) console.log(s);
console.log(`changes between two platforms at one point with less than ${S.slackS} s, called safe: ${tightOnes} journeys (known)`);
console.log(`independent connection scan (${conns.n} connections, built in ${(tConn / 1000).toFixed(1)} s, ${(scanMs / checkSet.length).toFixed(0)} ms per query): fastest safe arrival equal in ${same} of ${checkSet.length}, planner later in ${later}${later ? ` (by ${laterBy.map((x) => min(x)).join(", ")}: needs more than ${S.maxRides} rides, or was dropped as dominated by walking)` : ""}, earlier in ${earlier}, no journey in ${none}`);
console.log(`invariants on ${checkedJourneys} journeys, ${checkedRides} rides, ${checkedConnections} connections: ${failures.length ? `${failures.length} FAILURES` : "all hold"}`);
for (const f of failures.slice(0, 25)) console.log(`  FAIL ${f}`);

// ---- how often does hurrying pay, and are transfers fragile
let withHurry = 0, withFragile = 0, options = 0, labelled: Record<string, number> = {};
const gains: number[] = [], needs: number[] = [];
let bestExample: { n: any; j: any; score: number } | null = null;
results.forEach((res, i) => {
  options += res.journeys.length;
  const h = res.journeys.filter((j: any) => j.kind === "hurry" && j.hurry.gainS != null);
  if (h.length) {
    withHurry++;
    const top = h.reduce((a: any, b: any) => (b.hurry.gainS > a.hurry.gainS ? b : a));
    gains.push(top.hurry.gainS);
    needs.push(top.hurry.needS);
    const score = top.hurry.gainS / Math.max(30, top.hurry.needS);
    if (!bestExample || score > bestExample.score) bestExample = { n: sample[i], j: top, score };
  }
  const f = res.journeys.find((j: any) => j.labels.includes("fastest"));
  if (f?.fragile) withFragile++;
  for (const j of res.journeys) for (const l of j.labels) labelled[l] = (labelled[l] ?? 0) + 1;
});
console.log(`\n================ what the sample says ================`);
console.log(`options per query: ${(options / SAMPLES).toFixed(1)}; labels: ${Object.entries(labelled).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`a worthwhile hurry option exists in ${withHurry} of ${SAMPLES} queries (${Math.round((100 * withHurry) / SAMPLES)} %)${gains.length ? `; median gain ${min(pct(gains, 50))} for ${min(pct(needs, 50))} made up; best gain ${min(Math.max(...gains))}` : ""}`);
console.log(`the fastest safe journey has a fragile transfer in ${withFragile} of ${SAMPLES} queries (${Math.round((100 * withFragile) / SAMPLES)} %)`);
if (bestExample) {
  const { n } = bestExample as any;
  console.log(`\nbest hurry example of the sample: ${n[1].name} (${n[1].lat.toFixed(4)}, ${n[1].lon.toFixed(4)}) → ${n[2].name} (${n[2].lat.toFixed(4)}, ${n[2].lon.toFixed(4)}), leave ${n[3].slice(11, 16)}`);
  for (const j of results[sample.indexOf(n)].journeys) print(j);
}
// The owner's case: the same trip for a slow and a fast walker
{
  const n = named[1];
  console.log(`\nwalking speed is personal: ${n[1].name} → ${n[2].name}, leave ${n[3].slice(11, 16)}`);
  for (const kmh of [4, 5, 6, 7]) {
    const res = plan(queryOf(n, { walkKmh: kmh }));
    check(`${n[0]} at ${kmh} km/h`, queryOf(n), res, { ...S, walkKmh: kmh });
    const f = res.journeys.find((j: any) => j.labels.includes("fastest"));
    const h = res.journeys.filter((j: any) => j.kind === "hurry").sort((a: any, b: any) => a.arrival - b.arrival)[0];
    console.log(`  ${kmh} km/h: fastest safe arrives ${f ? hm(f.arrival) : "-"}${h ? `; hurrying (${min(h.hurry.needS)} made up) arrives ${hm(h.arrival)}` : ""}`);
  }
}

// ---- pruning bounds: none / exact per-query Dijkstra / hub table ("interchange to interchange" estimates)
console.log(`\n================ pruning bounds and rough estimates ================`);
const ws = workspace(net, tt);
const bench = (label: string, settings: any) => {
  const all = [...named, ...sample.slice(0, 120)];
  for (const n of all.slice(0, 40)) plan(queryOf(n, settings));
  ws.scans = 0;
  let r = 0;
  const ms: number[] = [];
  const arrivals: number[] = [];
  for (const n of all) {
    const [one, res] = timed(queryOf(n, settings));
    ms.push(one);
    r += res.runs / 1;
    arrivals.push(res.journeys.find((j: any) => j.labels.includes("fastest"))?.arrival ?? -1);
  }
  console.log(`  ${label.padEnd(44)} ${stats(ms)}; ${(ws.scans / all.length / 3).toFixed(0)} line scans, ${(r / all.length).toFixed(1)} searches per query`);
  return arrivals;
};
t0 = performance.now();
const mh0 = mem();
net.hubs = buildHubTable(net, 64);
const tHub = performance.now() - t0;
const hubBytes = 64 * 2 * net.n * 2;
console.log(`hub table: 64 hubs x ${net.n} stops, to and from: ${MB(hubBytes)} (measured ${MB(mem() - mh0)}), built in ${tHub.toFixed(0)} ms on this machine`);
const refA = bench("plain search only, no bounds", { alternatives: false, bounds: "none" });
const hubA = bench("plain search only, hub table bounds", { alternatives: false, bounds: "hubs" });
const exA = bench("plain search only, exact bounds", { alternatives: false, bounds: "exact" });
bench("full plan, no bounds", { bounds: "none" });
bench("full plan, hub table bounds", { bounds: "hubs" });
bench("full plan, exact bounds (default)", { bounds: "exact" });
const differ = (a: number[], b: number[]) => a.filter((x, i) => x !== b[i]).length;
console.log(`  fastest arrival differs from the unpruned search: hub ${differ(refA, hubA)}, exact ${differ(refA, exA)} queries (must be 0)`);
if (differ(refA, hubA) + differ(refA, exA)) failures.push("pruning changed a fastest arrival");
// How good is a rough, timetable-free estimate as a first answer? bound / real duration from the query time
{
  const spmH = (S.detour * 3.6) / (S.walkKmh * S.hurryFactor);
  const ratios: number[] = [], waitFree: number[] = [];
  let tb = 0;
  [...named, ...sample].forEach((n, i) => {
    const q = queryOf(n);
    const res = i < named.length ? plan(q) : results[i - named.length];
    const f = res.journeys.find((j: any) => j.labels.includes("fastest"));
    if (!f || !f.rides) return;
    const egr: number[] = [], sec: number[] = [];
    for (let s = 0; s < net.n; s++) if (net.usable[s]) { const d = haversine(q.to, { lat: net.lat[s], lon: net.lon[s] }); if (d <= S.maxAccessM) { egr.push(s); sec.push(d * spmH); } }
    const t = performance.now();
    const lb = exactBounds(net, egr, sec, spmH);
    tb += performance.now() - t;
    let est = BIG;
    for (let s = 0; s < net.n; s++) if (net.usable[s]) { const d = haversine(q.from, { lat: net.lat[s], lon: net.lon[s] }); if (d <= S.maxAccessM) est = Math.min(est, d * spmH + lb[s]); }
    const T = (q.departAt - res.baseMs) / 1000;
    ratios.push(est / (f.arrival - T));
    waitFree.push(f.arrival - T - est);
  });
  console.log(`  rough estimate (fastest rides, no waiting, hurried walks) vs the real fastest safe journey from the query time: median ${Math.round(pct(ratios, 50) * 100)} % of it (p5 ${Math.round(pct(ratios, 5) * 100)} %, p95 ${Math.round(pct(ratios, 95) * 100)} %); it is short by a median ${min(pct(waitFree, 50))}, p95 ${min(pct(waitFree, 95))}; one exact bound costs ${(tb / ratios.length).toFixed(2)} ms`);
}

console.log(failures.length ? `\nFAILED: ${failures.length} problems` : `\nOK`);
process.exit(failures.length ? 1 : 0);
