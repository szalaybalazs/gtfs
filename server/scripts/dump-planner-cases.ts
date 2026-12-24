// Writes what the Swift copy of the journey planner needs to be compared with the shared one (app/parity/planner/run.sh):
// the schedule's packs, the stops, the walks file (with WALK_GRAPH; a metro platform's walks measured from its exits, as
// published), the metro exits file and N planner queries with the shared code's answers. NO_EXITS=1: without the exits file
// (every stop a point, as before it existed).
// Reads the local timetable.sqlite only; no network.
// Run from server/:  npx tsx scripts/dump-planner-cases.ts <folder> [sqlite] [--cases=320]
// PACKS=bkk,rail,volan picks the packs (default: all three, as on a device). WALK_GRAPH=path as in try-planner.ts.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PACKS, buildSchedule } from "../src/common/schedule.ts";
import { openLocalDb } from "./local-db.ts";
import { buildStopsSnapshot } from "../src/common/stopsSnapshot.ts";
import { buildWalkGraph, decodeWalkGraph, encodeWalks, stopWalks } from "../src/common/walks.ts";
import { metroDoors } from "../src/common/metroDoors.ts";
import { encodeExits, exitAccess, mergeOsmEntrances, readExits } from "../src/common/exits.ts";
// shared/ lives outside this project (loaded at run time, as check-schedule-parity.ts does)
const shared = new URL("../../shared/src/", import.meta.url).href;
const { decodePack, newTables, routeTrips, routeTripIds }: Record<string, any> = await import(shared + "schedule/decode.ts");
const { RouteBook, indexSchedule, parseRealtime, serviceBase }: Record<string, any> = await import(shared + "schedule/engine.ts");
const { buildNetwork, stopsFromSnapshot, stopsNear, timetableFor }: Record<string, any> = await import(shared + "planner/network.ts");
const { planJourneys, planArriveBy, planLater, liveDelays }: Record<string, any> = await import(shared + "planner/plan.ts");
const { updatedJourney, journeyOptions, listed, missesFirst }: Record<string, any> = await import(shared + "planner/live.ts");
const { earlierRides }: Record<string, any> = await import(shared + "planner/earlier.ts");
const { canCatch, caughtRide, journeyStep, restFrom, withRest }: Record<string, any> = await import(shared + "planner/journeyMode.ts");
const { applyWalks, decodeWalks }: Record<string, any> = await import(shared + "planner/walks.ts");
const { decodeExits }: Record<string, any> = await import(shared + "planner/exits.ts");

const args = process.argv.slice(2);
const [out, file = "./timetable.sqlite"] = args.filter((a) => !a.startsWith("--"));
const CASES = Number(args.find((a) => a.startsWith("--cases="))?.slice(8) ?? 320);
if (!out) throw new Error("usage: dump-planner-cases.ts <folder> [sqlite] [--cases=320]");
mkdirSync(out, { recursive: true });

// ---- the data a device has
// (with the stop tables: the exits need each platform's lines, to tell a change between two lines)
const { sqlite, db } = openLocalDb(file, { stopTables: true });
const wanted = (process.env.PACKS ?? "bkk,rail,volan").split(",");
const built = buildSchedule(db, { packs: PACKS.filter((p) => wanted.includes(p.name)) });
const snapshot: any = buildStopsSnapshot(db.all).doc;
// The metro exits, as the publisher reads them (src/jobs/publishSchedule.ts)
const linesOf = new Map<string, string[]>(), stationOf = new Map<string, string>();
for (const [stationId, , , , , list] of snapshot.stations as any[])
  for (const [stopId, , , , , routeNumbers] of list) {
    stationOf.set(stopId, stationId);
    linesOf.set(stopId, (routeNumbers ?? []).map((n: number) => String(snapshot.routes[n]?.[0])));
  }
const metro = process.env.NO_EXITS ? null : readExits(db.all, (stopId) => linesOf.get(stopId) ?? []);
const doors = metroDoors(db.all);
if (doors.gaps.length) throw new Error(`metro doors: ${doors.gaps.join("; ")}`);
sqlite.close();
const packBytes = built.packs.map((p) => new Uint8Array(p.raw));
packBytes.forEach((b, i) => writeFileSync(join(out, `pack-${i}.bin`), b));
const stations = snapshot.stations.map(([stationId, name, lat, lon, , stops]: any[]) => ({
  stationId, name, lat, lon,
  stops: stops.map(([stopId, , dLat, dLon]: any[]) => ({ stopId, lat: dLat == null ? NaN : lat + dLat / 1e5, lon: dLon == null ? NaN : lon + dLon / 1e5 })),
}));
const stops = stopsFromSnapshot(stations);
writeFileSync(join(out, "stops.json"), JSON.stringify(stops));
let walksBytes: Uint8Array | null = null;
const inPacks = new Set(built.packs.flatMap((p) => p.stopIds));
const walkStops = stops.filter((s: any) => inPacks.has(s.stopId)).map((s: any) => ({ id: s.stopId, lat: s.lat, lon: s.lon }));
let walkPairs: any;
if (process.env.WALK_GRAPH) {
  const g = process.env.WALK_GRAPH.endsWith(".pbf") ? buildWalkGraph(readFileSync(process.env.WALK_GRAPH)) : decodeWalkGraph(readFileSync(process.env.WALK_GRAPH));
  if (metro && g.entrances) mergeOsmEntrances(metro, g.entrances);
  walkPairs = stopWalks(g, walkStops, metro ? exitAccess(metro, walkStops) : undefined).pairs;
  walksBytes = encodeWalks(walkStops, walkPairs);
  writeFileSync(join(out, "walks.bin"), walksBytes);
}
let exitsText: string | null = null;
if (metro) {
  const { doc, counts } = encodeExits(metro, { keep: (stopId) => inPacks.has(stopId), stationOf: (stopId) => stationOf.get(stopId), stops: walkStops, walks: walkPairs, doors: doors.doc });
  if (counts.platforms) writeFileSync(join(out, "exits.json"), (exitsText = JSON.stringify(doc)));
}
// Where to stand on the metro: every two platforms of a line, every next line
if (exitsText) {
  const { decodeDoors, trainPlan }: Record<string, any> = await import(shared + "planner/metroDoors.ts");
  const table = decodeDoors(exitsText), lines: string[] = [];
  for (const from of table.platforms.keys()) for (const to of table.platforms.keys()) for (const next of [null, "M1", "M2", "M3", "M4", "4", "6", "9", ""]) {
    const p = trainPlan(table, from, to, next);
    lines.push(`${from}|${to}|${next ?? "-"}|${p ? `${p.cars} ${p.doors} ${p.frontRight ? 1 : 0} ${p.spots.map((s: any) => `${s.car}.${s.door}.${s.place ?? ""}`).join(",")}` : "none"}`);
  }
  writeFileSync(join(out, "doors.txt"), lines.join("\n"));
}
const exitsTable = exitsText ? decodeExits(exitsText) : null;
// The published seconds of a change inside a station, by "from to"
const changeS = new Map<string, number>();
for (const st of exitsTable?.stations ?? []) for (const [a, b, ab, ba] of st.changes) (changeS.set(`${st.platforms[a].stopId} ${st.platforms[b].stopId}`, ab), changeS.set(`${st.platforms[b].stopId} ${st.platforms[a].stopId}`, ba));

// The schedule as it is, and with its calendar moved by whole weeks (`shift` days): the night the clocks go back is in no
// local file, so a few cases put this timetable's Sunday on it
const worlds = new Map<number, any>();
function world(shift: number) {
  let w = worlds.get(shift);
  if (!w) {
    const tables = newTables();
    for (const b of packBytes) decodePack(b, tables);
    tables.maskBase = tables.maskBase.map((d: number) => d + shift);
    const data = indexSchedule("local", null, tables);
    const book = new RouteBook(tables.meta, tables.routes.map((r: any) => r.routeId));
    const net = buildNetwork(data, stops);
    applyWalks(net, walksBytes ? decodeWalks(walksBytes) : null, exitsText ? decodeExits(exitsText) : null);
    worlds.set(shift, (w = { data, book, net }));
  }
  return w;
}
const { data, net } = world(0);

// ---- an answer as text, the same on both sides (main.swift writes these lines too)
const unix = (baseMs: number, s: number | null | undefined) => (s == null ? "-" : String(Math.round(baseMs / 1000) + s));
const id = (p: any) => p.stopId ?? "-";
function rideLine(baseMs: number, r: any) {
  return ["R", r.lineId, r.headsign ?? "-", r.tripId, r.serviceDate, r.from.stopId, r.to.stopId, r.via.map(id).join(","), unix(baseMs, r.dep), unix(baseMs, r.arr), r.delayS, r.arrDelayS, +r.live, +r.cancelled, r.fromSeq, r.toSeq].join("|");
}
function lines(baseMs: number, j: any): string[] {
  const out = [["J", j.kind === "hurry" ? 1 : 0, j.labels.join(","), unix(baseMs, j.departure), unix(baseMs, j.arrival), j.walkM, j.walkS, j.effortS, j.hurry?.gainS ?? "-"].join("|")];
  for (const l of j.legs) {
    if (l.kind === "ride") {
      out.push(rideLine(baseMs, l));
      continue;
    }
    const c = l.connection;
    const exit = (e: any) => (e ? `${e.station}.${e.index}.${e.label}${e.name}${e.lift ? "*" : ""}` : "-");
    out.push(["W", l.role, id(l.from), id(l.to), l.distanceM, l.durationS, unix(baseMs, l.start), ...(c ? [c.availableS, c.marginS, c.hurry?.needS ?? 0, c.hurry ? c.hurry.kmh.toFixed(1) : "-", +c.fragile, +c.missed, unix(baseMs, c.ifMissedArrival)] : ["-"]), l.stationS, l.minS, exit(l.fromExit), exit(l.toExit)].join("|"));
  }
  return out;
}

// ---- cases
let seed = 20261211;
const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff), seed / 0x80000000);
const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)];
const served = new Uint8Array(net.n);
for (const r of data.routes) for (const p of r.patterns) for (const s of p.stops) if (s < net.n && net.usable[s]) served[s] = 1;
const inTown = (s: number) => net.lat[s] > 47.3 && net.lat[s] < 47.7 && net.lon[s] > 18.9 && net.lon[s] < 19.35;
const all: number[] = [], town: number[] = [];
for (let s = 0; s < net.n; s++) if (served[s]) (all.push(s), inTown(s) && town.push(s));
// Stops some trip calls at twice (243, 197, 281, 60A, Volán's loops)
const loops: number[] = [];
for (const r of data.routes) {
  const { trips } = routeTrips(r);
  r.patterns.forEach((p: any, k: number) => {
    if (!trips.byPattern[k]?.length) return;
    const seen = new Set<number>();
    for (const s of p.stops) {
      if (seen.has(s) && s < net.n && net.usable[s] && !loops.includes(s)) loops.push(s);
      seen.add(s);
    }
  });
}
const near = (s: number, spread = 1) => ({ name: `near ${net.name[s]}`, lat: +(net.lat[s] + (rand() - 0.5) * 0.006 * spread).toFixed(6), lon: +(net.lon[s] + (rand() - 0.5) * 0.009 * spread).toFixed(6) });
const HOURS = ["00:20", "05:10", "06:50", "07:35", "08:10", "11:20", "15:45", "17:05", "19:30", "22:40", "23:50"];
const DAYS = ["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"];
const KMH = [5, 5, 4, 5.5, 6.5];

/** Where a ride's stops are in its trip (0-based), from the schedule itself */
function calls(w: any, r: any): [number, number] {
  const route = w.data.routeById.get(r.routeId);
  const t = routeTripIds(route).indexOf(r.tripId);
  const pattern = route.patterns[routeTrips(route).trips.pattern[t]].stops;
  const want = [r.from, ...r.via, r.to].map((p: any) => w.data.stopNumber.get(p.stopId));
  for (let i = 0; i + want.length <= pattern.length; i++) if (want.every((s: number, k: number) => pattern[i + k] === s)) return [i, i + want.length - 1];
  throw new Error(`ride ${r.tripId} not in its pattern`);
}

/** A /realtime answer made up for these journeys' vehicles: late, early, with delays or only times, cancelled, skipped */
function realtime(w: any, baseMs: number, journeys: any[], atMs: number) {
  const trips: any[] = [], u: any[] = [], c: any[] = [];
  const seen = new Set<string>();
  for (const j of journeys)
    for (const r of j.legs) {
      if (r.kind !== "ride" || seen.has(r.tripId)) continue;
      seen.add(r.tripId);
      const x = rand();
      if (x < 0.15) continue;
      const ymd = r.serviceDate.replace(/-/g, "");
      if (x < 0.23) {
        c.push([r.tripId, rand() < 0.8 ? ymd : null]);
        continue;
      }
      const [board, alight] = calls(w, r);
      const route = w.data.routeById.get(r.routeId);
      const pattern = route.patterns[routeTrips(route).trips.pattern[routeTripIds(route).indexOf(r.tripId)]].stops;
      trips.push([r.tripId, rand() < 0.8 ? ymd : null, r.routeId, pattern.length, w.data.stops[pattern[pattern.length - 1]]]);
      const ti = trips.length - 1;
      const d = pick([-45, 0, 30, 90, 180, 420, 900]), d2 = d + pick([0, 0, -30, 60]);
      // ("bkk": as BKK's feed has it, the delays always 0 and the truth in the times)
      const how = pick(["delay", "time", "both", "bkk"]);
      const row = (stopId: string, seq: number | null, delay: number, sched: number, skipped = 0) => {
        const time = Math.round(baseMs / 1000) + sched + delay, d = how === "time" ? null : how === "bkk" ? 0 : delay;
        u.push([ti, stopId, seq, d, d, how === "delay" ? null : time, how === "delay" ? null : time, skipped]);
      };
      // The other call of a stop the trip calls at twice comes first, with another delay: the sequence says which is meant
      const twice = (pos: number) => { const k = pattern.findIndex((s: number, i: number) => s === pattern[pos] && i !== pos); if (k >= 0) row(w.data.stops[pattern[pos]], k + 1, d + 1200, (pos === board ? r.dep : r.arr) + (k - pos) * 60); };
      twice(board);
      row(r.from.stopId, rand() < 0.9 ? board + 1 : null, d, r.dep, rand() < 0.05 ? 1 : 0);
      twice(alight);
      row(r.to.stopId, rand() < 0.9 ? alight + 1 : null, d2, r.arr);
    }
  return { v: 1, at: Math.round(atMs / 1000), h: null, trips, u, c };
}

/**
 * A /realtime answer (as BKK's: delays 0, real times) that makes first vehicles early. "gone": each journey's first vehicle
 * leaves before you can be at its stop even hurrying (two minutes ago, or just too soon). "early": the fastest journey's
 * leaves a minute sooner and there is time for that. `marked`: the (trip, stop) pairs moved.
 */
function madeEarly(w: any, baseMs: number, journeys: any[], atMs: number, how: "gone" | "early", marked: Set<string>) {
  const trips: any[] = [], u: any[] = [];
  const T = Math.ceil((atMs - baseMs) / 1000), base = Math.round(baseMs / 1000);
  const seen = new Set<string>();
  for (const j of journeys) {
    const walk = j.legs[0], r = j.legs[1];
    if (r?.kind !== "ride" || seen.has(r.tripId)) continue;
    let dep = r.dep - 60;
    if (how === "gone") dep = Math.min(r.dep - 1, rand() < 0.5 ? T - 120 : T + Math.floor(walk.durationS / 1.3) - 20);
    else if (walk.start - T < 120 || !j.labels.includes("fastest")) continue;
    seen.add(r.tripId);
    marked.add(`${r.tripId}@${r.serviceDate}:${r.from.stopId}`);
    const [board, alight] = calls(w, r);
    trips.push([r.tripId, r.serviceDate.replace(/-/g, ""), r.routeId, 0, ""]);
    u.push([trips.length - 1, r.from.stopId, board + 1, 0, 0, base + dep, base + dep, 0], [trips.length - 1, r.to.stopId, alight + 1, 0, 0, base + r.arr + dep - r.dep, base + r.arr + dep - r.dep, 0]);
  }
  return { v: 1, at: Math.round(atMs / 1000), h: null, trips, u, c: [] };
}

type Case = { id: string; shift: number; from: any; to: any; walkKmh: number; walks: any; arrive: boolean; at: number; now: number; rt: any; routes: string[] | null; later: number; /** the platforms of a stop picked as an end */ fromStops?: string[]; toStops?: string[]; /** journey mode is tried on it: ms after each vehicle of its first journey leaves */ started?: number; /** on this vehicle already (T-81) */ aboard?: { routeId: string; tripId: string; serviceDate: string }; expect: string[] };
const cases: Case[] = [];
let exitWalks = 0, exitLetters = 0, changesHeld = 0, farPairs = 0;
/** Early first vehicles a fresh plan left for a journey as good without them */
let replaced = 0;
/** What must hold of every walk once the exits are in: an exit's seconds are in the walk's time, a change inside a station takes its published seconds at least */
function checkWalks(c: Case, journeys: any[]) {
  for (const j of journeys)
    for (const l of j.legs) {
      if (l.kind !== "walk") continue;
      const exits = [l.fromExit, l.toExit].filter(Boolean);
      if (!exitsTable && (exits.length || l.stationS || l.minS)) throw new Error(`${c.id}: an exit without the exits file`);
      if (exits.length) {
        exitWalks++;
        exitLetters += exits.filter((e: any) => e.label).length;
        if (l.stationS < 15 * exits.length || l.durationS < l.stationS) throw new Error(`${c.id}: a walk through ${exits.length} exit(s) takes ${l.durationS} s, ${l.stationS} s of it inside`);
        if (l.role === "transfer" && l.durationS < Math.ceil((l.distanceM - 0.5) * 3.6 / c.walkKmh) + l.stationS) throw new Error(`${c.id}: a change through an exit is shorter than its walk and its seconds`);
        if (l.role === "transfer" && Math.hypot((l.from.lat - l.to.lat) * 111195, (l.from.lon - l.to.lon) * 75000) > 420) farPairs++;
      } else if (l.stationS) throw new Error(`${c.id}: seconds inside a station without an exit`);
      if (l.role === "transfer") {
        const sec = changeS.get(`${l.from.stopId} ${l.to.stopId}`);
        if (sec != null && sec >= 0 && (l.durationS < sec || l.minS !== sec)) throw new Error(`${c.id}: the change ${l.from.stopId} to ${l.to.stopId} takes ${l.durationS} s, under its ${sec} s`);
        if (sec != null && sec >= 0) changesHeld++;
      }
    }
}
/** Journeys put together by journey mode, and those of them that lost the rides before */
let started = 0, caughtLate = 0, dropped = 0;
let journeysOut = 0, withDelays = 0, laterSteps = 0, loopRides = 0, onward = 0, onwardKnown = 0, missedUnknown = 0, missedMoved = 0, gone = 0, early = 0, unlike = 0, own = 0;
const firstKey = (j: any) => { const r = j.legs.find((l: any) => l.kind === "ride"); return r ? `${r.tripId}@${r.serviceDate}:${r.from.stopId}` : "walk"; };

function run(c: Case) {
  const w = world(c.shift);
  if (c.aboard) {
    const delays = c.rt ? liveDelays(parseRealtime(c.rt, []), new Set(c.routes)) : null;
    const res = planJourneys(w.net, w.book, { from: c.from, to: c.to, departAt: c.at, settings: { walkKmh: c.walkKmh }, aboard: c.aboard, delays });
    c.expect = ["# aboard", ...res.journeys.flatMap((j: any) => lines(res.baseMs, j))];
    checkWalks(c, res.journeys);
    return;
  }
  const walks = c.walks && { access: new Map(Object.entries(c.walks.access)), egress: new Map(Object.entries(c.walks.egress)), direct: c.walks.direct };
  const q = { from: c.from, to: c.to, settings: { walkKmh: c.walkKmh }, walks, fromStops: c.fromStops && new Set(c.fromStops), toStops: c.toStops && new Set(c.toStops) };
  const expect: string[] = [];
  const say = (title: string, baseMs: number, journeys: any[]) => {
    expect.push(`# ${title}`);
    for (const j of journeys) expect.push(...lines(baseMs, j));
    journeysOut += journeys.length;
    checkWalks(c, journeys);
    for (const j of journeys) for (const l of j.legs) if (l.kind === "ride" && (l.fromSeq || l.toSeq)) loopRides++;
  };
  const base = c.arrive ? planArriveBy(w.net, w.book, { ...q, arriveBy: c.at, now: c.now }) : planJourneys(w.net, w.book, { ...q, departAt: c.at });
  say("base", base.baseMs, base.journeys);
  let first = base, delays: any = null;
  const marked = new Set<string>();
  const made: string | null = typeof c.rt === "string" ? c.rt : null;
  if (made) c.rt = madeEarly(w, base.baseMs, base.journeys, c.at, made as "gone" | "early", marked);
  if (c.rt === true || made) {
    if (!made) c.rt = realtime(w, base.baseMs, base.journeys, c.at);
    c.routes = [...new Set([...base.journeys.flatMap((j: any) => j.legs.filter((l: any) => l.kind === "ride").map((l: any) => l.routeId)), ...c.rt.trips.map((t: any) => t[2])])].sort() as string[];
  }
  if (c.rt) {
    withDelays++;
    const rt = parseRealtime(c.rt, []);
    if (!c.arrive) {
      delays = liveDelays(rt, new Set(c.routes));
      first = planJourneys(w.net, w.book, { ...q, departAt: c.at, delays });
      say("delayed", first.baseMs, first.journeys);
      // A plan and its page read the feed alike: laying the same realtime over the plan changes no time
      for (const j of first.journeys) {
        const page = updatedJourney(j, first.baseMs, c.walkKmh, rt, c.at);
        if (missesFirst(page)) throw new Error(`${c.id}: planned with realtime, yet its first vehicle can't be caught`);
        if (page.departure !== j.departure || page.arrival !== j.arrival) unlike++;
        for (const l of j.legs) if (l.kind === "ride" && l.delayS !== l.arrDelayS) own++;
      }
      // What the list shows of the journeys found before the realtime came
      const list = listed(base.journeys.map((journey: any) => ({ baseMs: base.baseMs, journey })), c.walkKmh, rt, Math.max(c.now, c.at)).map((p: any) => p.journey);
      say("listed", base.baseMs, list);
      if (made === "gone") {
        // The owner's rule: a first vehicle that has left is offered by no list
        for (const j of [...first.journeys, ...list]) if (marked.has(firstKey(j))) throw new Error(`${c.id}: offers ${firstKey(j)}, which has left`);
        gone += marked.size;
      }
      if (made === "early" && marked.size) {
        // Early, but there is time for it: it stays, leaving a minute sooner
        for (const k of marked) for (const [name, l] of [["planned", first.journeys], ["listed", list]] as const) {
          if (l.some((j: any) => firstKey(j) === k && !j.legs[0].connection.hurry)) continue;
          // Planned afresh it may give way to a journey that is as good without it (a minute sooner it can start no later
          // than another way to the same onward ride): as early an arrival, no more rides, no more walking
          const was = base.journeys.find((j: any) => firstKey(j) === k), rides = (j: any) => j.legs.filter((x: any) => x.kind === "ride").length, walk = (j: any) => j.legs.reduce((n: number, x: any) => n + (x.kind === "walk" ? x.durationS : 0), 0);
          if (name === "planned" && was && !l.some((j: any) => firstKey(j) === k) && l.some((j: any) => j.arrival <= was.arrival && rides(j) <= rides(was) && walk(j) <= walk(was))) { replaced++; continue; }
          throw new Error(`${c.id}: ${k} is early but can be caught, and is not ${name}`);
        }
        early++;
      }
    }
    // The journeys found from the timetable, as their page would show them now
    const live = base.journeys.map((j: any) => updatedJourney(j, base.baseMs, c.walkKmh, rt, c.now, { net: w.net, book: w.book }));
    say("live", base.baseMs, live);
    // A change that is missed where the plan had no way on: does the arrival move?
    base.journeys.forEach((j: any, k: number) => {
      const bare = updatedJourney(j, base.baseMs, c.walkKmh, rt, c.now);
      const n = bare.legs.filter((l: any) => l.kind === "walk" && l.role !== "access" && l.connection?.missed && l.connection.ifMissedArrival == null).length;
      if (n) (missedUnknown += n, live[k].arrival !== bare.arrival && missedMoved++);
    });
    live.slice(0, 2).forEach((j: any, k: number) => {
      const o = journeyOptions(w.net, w.book, j, base.baseMs, c.now, rt);
      expect.push(`# options ${k} ${o.stops.join(",")}`);
      const later = (leg: number) => j.legs.slice(leg + 1).some((l: any) => l.kind === "ride");
      for (const [leg, rides] of [...o.found].sort((a: any, b: any) => a[0] - b[0]))
        for (const r of rides) {
          expect.push(`${leg} ${rideLine(base.baseMs, r)}|${unix(base.baseMs, r.destinationArrival)}`);
          if (later(leg)) (onward++, r.destinationArrival != null && onwardKnown++);
        }
    });
  }
  // Started (T-71): at each vehicle of the first journey the earlier ones and the plans from there, each put in its place
  const j = base.journeys.find((j: any) => j.rides > 0);
  if (j && cases.length % 3 === 0) {
    c.started = [-240_000, 90_000][(cases.length / 3) % 2];
    const rt = c.rt ? parseRealtime(c.rt, []) : { updates: [], byTripStop: new Map(), cancelled: new Map(), stops: new Set() };
    const settings = q.settings, to = { to: q.to, settings, toStops: q.toStops, delays };
    j.legs.forEach((ride: any, at: number) => {
      if (ride.kind !== "ride") return;
      const now = base.baseMs + ride.dep * 1000 + c.started!;
      // Caught although called missed (T-83): as the journey is, and with the feed's times after it
      const caught = caughtRide(j, at), told = updatedJourney(caught, base.baseMs, c.walkKmh, rt, now), cs = journeyStep(told, base.baseMs, now);
      expect.push(`# caught ${at} ${cs.step.kind} ${cs.trouble?.kind ?? "-"}`, ...lines(base.baseMs, caught), ...lines(base.baseMs, told));
      if (at > 1) {
        // The vehicle before comes 20 min late: missed, then caught, and a feed that says so again doesn't undo it
        const before = j.legs[at - 2], sched = base.baseMs / 1000 + before.arr - before.arrDelayS;
        const update = { trip: { tripId: before.tripId, startDate: before.serviceDate.replace(/-/g, ""), routeId: before.routeId }, stopId: before.to.stopId, seq: before.toSeq || null, skipped: false, arrivalDelay: null, departureDelay: null, arrivalTime: sched + before.arrDelayS + 1200, departureTime: null };
        const late = { updates: [update], byTripStop: new Map([[`${before.tripId}|${before.to.stopId}`, [update]]]), cancelled: new Map(), stops: new Set() };
        const lost = updatedJourney(j, base.baseMs, c.walkKmh, late, now), left = base.baseMs + ride.dep * 1000;
        const t = journeyStep(lost, base.baseMs, left).trouble;
        if (t?.kind === "missed" && t.at === at) {
          if (!canCatch(t, base.baseMs, left - 60_000) || canCatch(t, base.baseMs, left - 61_000)) throw new Error(`${c.id}: "I caught it" at the wrong time`);
          let on = caughtRide(lost, at);
          for (let k = 0; k < 2; k++) {
            const s = journeyStep(on, base.baseMs, left - 30_000);
            if (s.step.kind !== "ride" || s.step.at !== at || s.trouble?.at <= at) throw new Error(`${c.id}: caught, and yet ${s.step.kind} ${s.trouble?.kind}`);
            if (on.arrival !== j.arrival) throw new Error(`${c.id}: caught, but arrives ${on.arrival - j.arrival} s later`);
            update.arrivalTime += 60;
            on = updatedJourney(on, base.baseMs, c.walkKmh, late, now);
          }
          caughtLate++;
        }
      }
      const put = (title: string, rest: any, baseMs: number) => {
        const whole = withRest(j, base.baseMs, at, { journey: rest, baseMs }, now).journey, s = journeyStep(whole, base.baseMs, now);
        // (not `say`: two walks put together are no change inside a station any more, which checkWalks would ask for)
        expect.push(`# ${title} ${at} ${s.step.kind} ${s.trouble?.kind ?? "-"}`, ...lines(base.baseMs, whole));
        started++;
        if (at > 1 && firstKey(whole) !== firstKey(j)) dropped++;
        for (const [i, l] of whole.legs.entries()) {
          const next = whole.legs[i + 1];
          if (next && l.kind === "walk" && l.connection && l.connection.availableS !== next.dep - l.start) throw new Error(`${c.id}: a swapped journey's times don't fit`);
        }
        return s;
      };
      const sooner = earlierRides(w.net, w.book, j, base.baseMs, at, now, [], to, rt, [2, 3, 50][at % 3]);
      expect.push(`# sooner ${at} ${sooner.more}`);
      for (const e of sooner.list) {
        const first = e.rest.legs.find((l: any) => l.kind === "ride"), s = put(e.left ? "left" : "ahead", e.rest, base.baseMs);
        // The vehicle you say you are on is never one you can't have caught
        if (s.trouble?.kind === "missed" && s.trouble.ride.tripId === first.tripId) throw new Error(`${c.id}: ${first.tripId} was chosen and counts as missed`);
      }
      const { from, departAt } = restFrom(j, base.baseMs, at, now);
      const plan = planJourneys(w.net, w.book, { ...to, from, fromStops: new Set([from.stopId]), departAt });
      for (const p of plan.journeys.slice(0, 3)) put("rest", p, plan.baseMs);
    });
  }
  // "Later", as the list asks for it
  const key = (j: any) => j.legs.filter((l: any) => l.kind === "ride").map((r: any) => `${r.tripId}@${r.serviceDate}:${r.from.stopId}`).join(">") || "walk";
  const seen = new Set<string>(first.journeys.map(key));
  let last = { at: c.at, departures: first.journeys.filter((j: any) => j.rides > 0 && j.kind !== "hurry").map((j: any) => first.baseMs + j.departure * 1000) };
  for (let k = 0; k < c.later; k++) {
    const more = planLater(w.net, w.book, { ...q, delays }, last, seen);
    laterSteps++;
    say(`later ${k} ${Math.round(more.last.at / 1000)} ${+more.ended}`, more.baseMs, more.journeys);
    for (const j of more.journeys) seen.add(key(j));
    last = more.last;
    if (more.ended) break;
  }
  c.expect = expect;
}

for (let i = 0; i < CASES; i++) {
  const kind = i % 8;
  // 7: around a stop some trip calls at twice; the last few: the night the clocks go back (the calendar moved 4 weeks: 2026-11-22 is 10-25)
  const dst = i >= CASES - 8;
  const loop = kind === 7 && loops.length > 0 && !dst;
  const a = loop ? pick(loops) : pick(rand() < 0.85 ? town : all);
  let b = pick(rand() < 0.85 ? town : all);
  if (loop) {
    // Somewhere the looping line goes, or just around the corner
    const st = [...stopsNear(net, net.lat[a], net.lon[a], rand() < 0.5 ? 700 : 4000).stops].filter((s: number) => served[s]);
    b = st.length ? pick(st) : b;
  }
  const from = near(a, loop ? 0.3 : 1), to = near(b, loop ? 0.3 : 1);
  const day = dst ? "2026-10-25" : pick(DAYS), hour = dst ? pick(["00:05", "00:20", "00:35", "01:30", "02:30"]) : pick(HOURS);
  // (the first 00:xx and 01:xx of that night are summer time)
  const at = new Date(`${day}T${hour}:00${dst ? "+02:00" : "+01:00"}`).getTime() + Math.floor(rand() * 20) * 60_000;
  let walks: any = null;
  if (kind === 1 || (kind === 5 && rand() < 0.5)) {
    // What a router would have said of some of the walks at the ends
    const some = (p: any) => {
      const r = stopsNear(net, p.lat, p.lon, 1500), o: Record<string, number> = {};
      r.stops.forEach((s: number, k: number) => { if (rand() < 0.7) o[data.stops[s]] = Math.round(r.dist[k] * (1 + rand() * 0.9) * 10) / 10; });
      return o;
    };
    walks = { access: some(from), egress: some(to), direct: rand() < 0.5 ? Math.round(Math.hypot((from.lat - to.lat) * 111195, (from.lon - to.lon) * 75000) * 1.25 * 10) / 10 : null };
  }
  const arrive = kind === 2;
  const c: Case = {
    id: `${i} ${["leave", "walks", "arrive", "delays", "later", "later+delays", "live", "loop"][kind]}${dst ? " dst" : ""}`, shift: dst ? -28 : 0, from, to, walkKmh: pick(KMH), walks, arrive, at,
    now: arrive ? at - (rand() < 0.5 ? 3 * 3600_000 : 40 * 60_000) : at + (kind === 6 ? Math.floor(rand() * 600) * 1000 : 0),
    rt: kind === 3 || kind === 5 || kind === 6 || (kind === 7 && i % 16 === 7) || (kind === 2 && i % 16 === 2) ? true : null, routes: null,
    later: kind === 4 || kind === 5 ? 3 : loop && i % 16 === 15 ? 2 : 0, expect: [],
  };
  run(c);
  cases.push(c);
}
// ---- a first vehicle that is early: gone (never offered) or still in reach (stays), 12 each
for (let i = 0, tries = 0; i < 24 && tries < 200; tries++) {
  const how = i < 12 ? "gone" : "early";
  const at = new Date(`${pick(DAYS)}T${pick(HOURS.slice(1, 9))}:00+01:00`).getTime() + Math.floor(rand() * 20) * 60_000;
  const c: Case = { id: `${cases.length} ${how}`, shift: 0, from: near(pick(town)), to: near(pick(town)), walkKmh: pick(KMH), walks: null, arrive: false, at, now: at, rt: how, routes: null, later: i % 4 === 0 ? 1 : 0, expect: [] };
  const before = how === "gone" ? gone : early;
  run(c);
  // (nothing to make early there: another place)
  if ((how === "gone" ? gone : early) === before) continue;
  cases.push(c);
  i++;
}
// ---- the owner's evening on Múzeum körút: the 9 calls at Kálvin tér, then at Astoria, and both can be walked to. It is
// boarded at Astoria (leave later, same arrival), from the timetable and with the bus early.
for (const [k, rt] of ["2026-11-25T22:19:00+01:00", "2026-11-25T22:19:00+01:00", "2026-11-28T22:10:00+01:00", "2026-11-28T22:10:00+01:00"].map((t, k) => [t, k % 2 ? "early" : null] as const).entries()) {
  const c: Case = { id: `${cases.length} boarding`, shift: 0, from: { name: "Múzeum körút", lat: 47.4921, lon: 19.0608 }, to: { name: "Podmaniczky utca", lat: 47.5086, lon: 19.0593 }, walkKmh: 5, walks: null, arrive: false, at: new Date(rt[0]).getTime(), now: new Date(rt[0]).getTime(), rt: rt[1], routes: null, later: 0, expect: [] };
  run(c);
  if (typeof c.rt === "string") c.rt = null;
  const nine = c.expect.filter((l) => l.startsWith("R|") && l.split("|")[1].endsWith("0090"));
  if (!nine.length && k < 2) throw new Error(`${c.id}: no 9 found`);
  for (const l of nine) if (net.name[data.stopNumber.get(l.split("|")[5])] !== "Astoria") throw new Error(`${c.id}: the 9 is boarded at ${net.name[data.stopNumber.get(l.split("|")[5])]}`);
  cases.push(c);
}
// ---- the owner's morning on the 64 (T-70): it goes on to Hűvösvölgy, where the trams leave. Nobody gets off at Bátori László
// utca to walk there for the same tram.
for (const [k, [time, kmh]] of ([["09:31", 5], ["09:31", 5.5], ["09:31", 5], ["10:31", 4]] as const).entries()) {
  const at = new Date(`2026-11-25T${time}:00+01:00`).getTime();
  const c: Case = { id: `${cases.length} alighting`, shift: 0, from: { name: "Községház utca", lat: 47.5665, lon: 18.959 }, to: { name: "Nagyajtai utca", lat: 47.5194, lon: 18.9995 }, walkKmh: kmh, walks: null, arrive: false, at, now: at, rt: k === 2 ? "early" : null, routes: null, later: 0, expect: [] };
  run(c);
  if (typeof c.rt === "string") c.rt = null;
  const on = c.expect.flatMap((l, i) => (l.startsWith("R|0640|") && c.expect[i + 1]?.startsWith("W|transfer") ? [l.split("|")[6]] : []));
  if (!on.length) throw new Error(`${c.id}: no change from the 64 found`);
  for (const s of on) if (net.name[data.stopNumber.get(s)] === "Bátori László utca") throw new Error(`${c.id}: the 64 is left at Bátori László utca`);
  cases.push(c);
}
// ---- through the metro: changes inside Deák Ferenc tér, Kálvin tér and Keleti pályaudvar, journeys that start or end beside
// an exit, Újpest-központ (its platforms' exits go one way only), a side-platform station of the M1 (Bajza utca)
const METRO: [string, number, number, string, number, number][] = [
  ["Kálvin tér", 47.4893, 19.0622, "Nyugati pályaudvar", 47.5103, 19.0571],
  ["Oktogon", 47.5052, 19.0633, "Széll Kálmán tér", 47.5072, 19.0249],
  ["Arany János utca", 47.5026, 19.0540, "Blaha Lujza tér", 47.4965, 19.0700],
  ["Corvin-negyed", 47.4858, 19.0708, "Szent Gellért tér", 47.4836, 19.0530],
  ["Bikás park", 47.4646, 19.0322, "Puskás Ferenc Stadion", 47.5003, 19.1052],
  ["Újpest-központ", 47.5603, 19.0899, "Deák Ferenc tér", 47.4974, 19.0548],
  ["Bajza utca", 47.5108, 19.0703, "Vörösmarty tér", 47.4965, 19.0508],
  ["Rákóczi tér", 47.4927, 19.0718, "Lehel tér", 47.5175, 19.0627],
];
const before = cases.length;
for (const [k, [a, aLat, aLon, b, bLat, bLon]] of METRO.entries())
  for (const back of [false, true]) {
    const from = { name: a, lat: aLat, lon: aLon }, to = { name: b, lat: bLat, lon: bLon };
    const at = new Date(`2026-11-25T${["08:10", "13:30", "22:40"][k % 3]}:00+01:00`).getTime();
    const some = (p: any) => {
      // What a router would say of the walks to the stops and the exits around
      const o: Record<string, number> = {};
      const r = stopsNear(net, p.lat, p.lon, 1500);
      r.stops.forEach((s: number, i: number) => { if (rand() < 0.7) o[data.stops[s]] = Math.round(r.dist[i] * (1 + rand() * 0.9) * 10) / 10; });
      for (const e of net.exits?.refs ?? []) if (rand() < 0.7) o[e.key] = Math.round(Math.hypot((p.lat - e.lat) * 111195, (p.lon - e.lon) * 75000) * (1 + rand() * 0.9) * 10) / 10;
      return o;
    };
    const walks = k % 2 ? { access: some(back ? to : from), egress: some(back ? from : to), direct: null } : null;
    const c: Case = { id: `${cases.length} metro ${back ? b : a}`, shift: 0, from: back ? to : from, to: back ? from : to, walkKmh: [5, 4, 6.5][k % 3], walks, arrive: false, at, now: at, rt: k % 4 === 2 ? true : null, routes: null, later: k % 4 === 1 ? 1 : 0, expect: [] };
    run(c);
    cases.push(c);
  }
// ---- a stop picked as an end: its platforms are there, no walk to the middle of the stop and no exit
const PICKED = ["Kálvin tér", "Széll Kálmán tér", "Deák Ferenc tér", "Szent János Kórház", "Hűvösvölgy", "Örs vezér tere", "Nyugati pályaudvar", "Móricz Zsigmond körtér"];
let atPlatform = 0;
const metroEnd = cases.length;
for (const [k, name] of PICKED.entries()) {
  const of = (n: string) => {
    const all = stations.filter((s: any) => s.name.replace(/ [MH+ ]+$/, "") === n), st = all.sort((a: any, b: any) => b.stops.length - a.stops.length)[0];
    if (!st) throw new Error(`no stop called ${n}`);
    return { at: { name: st.name, lat: st.lat, lon: st.lon }, stops: st.stops.map((s: any) => s.stopId) };
  };
  const a = of(name), b = of(PICKED[(k + 3) % PICKED.length]), at = new Date(`2026-11-25T${["08:10", "13:30", "18:20"][k % 3]}:00+01:00`).getTime();
  // (a stop to a stop, then a place to a stop, then a stop to a place)
  const from = k % 3 === 1 ? null : a, to = k % 3 === 2 ? null : b;
  const c: Case = { id: `${cases.length} stop ${name}`, shift: 0, from: from?.at ?? near(pick(town)), to: to?.at ?? near(pick(town)), walkKmh: pick(KMH), walks: null, arrive: k === 4, at, now: at - (k === 4 ? 3 * 3600_000 : 0), rt: k % 4 === 3 ? true : null, routes: null, later: k % 4 === 1 ? 2 : 0, fromStops: from?.stops, toStops: to?.stops, expect: [] };
  run(c);
  for (const l of c.expect) {
    const [w, role, f, t, m, sec] = l.split("|"), own = role === "access" ? from?.stops.includes(t) : role === "egress" && to?.stops.includes(f);
    if (w !== "W" || !own) continue;
    if (f !== t || +m || +sec) throw new Error(`${c.id}: ${m} m, ${sec} s between the stop picked and its own platform`);
    atPlatform++;
  }
  cases.push(c);
}
// ---- on a vehicle already (T-81): trips under way, on time and late, some standing at a stop, a few not under way or cancelled
let onBoard = 0, nowhere = 0;
for (let i = 0, tries = 0; i < 60 && tries < 1000; tries++) {
  const day = pick(DAYS), base = serviceBase(day), tt = timetableFor(net, day);
  const line = pick(tt.lines) as any, k = Math.floor(rand() * line.n), last = line.stops.length - 1;
  const late = i % 3 === 1 ? 60 + Math.floor(rand() * 900) : 0, start = line.start[k] + late, dep = line.dep[k], arr = line.arr[k];
  let at0 = start + dep[0] + Math.floor(rand() * Math.max(1, arr[last] - dep[0]));
  const waits = Array.from({ length: Math.max(0, last - 1) }, (_, p) => p + 1).filter((p) => dep[p] - arr[p] > 1);
  if (i % 4 === 3 && waits.length) at0 = start + arr[pick(waits)] + 1;
  if (i % 20 === 19) at0 = i % 40 === 19 ? start + dep[0] - 5 : start + arr[last];
  if (at0 < 3600 || at0 > 86_000) continue;
  const tripId = routeTripIds(line.route)[line.trip[k]], serviceDate = new Date((tt.day + line.day[k]) * 86_400_000).toISOString().slice(0, 10), ymd = serviceDate.replace(/-/g, "");
  const cancelled = i % 20 === 9, at = base + at0 * 1000;
  const rt = late || cancelled ? { v: 1, at: Math.round(at / 1000), h: null, trips: [[tripId, ymd, line.route.routeId, line.stops.length, data.stops[line.stops[last]]]], u: late ? [[0, data.stops[line.stops[0]], 1, late, late, null, null, 0]] : [], c: cancelled ? [[tripId, ymd]] : [] } : null;
  const to = near(pick(rand() < 0.85 ? town : all));
  const c: Case = { id: `${cases.length} aboard`, shift: 0, from: to, to, walkKmh: pick(KMH), walks: null, arrive: false, at, now: at, rt, routes: rt ? [line.route.routeId] : null, later: 0, aboard: { routeId: line.route.routeId, tripId, serviceDate }, expect: [] };
  run(c);
  if (cancelled || i % 20 === 19) { if (c.expect.length > 1) throw new Error(`${c.id}: planned from a vehicle that isn't under way`); nowhere++; }
  else if (c.expect.length > 1) onBoard++;
  cases.push(c);
  i++;
}
if (onBoard < 30 || !nowhere) throw new Error(`only ${onBoard} journeys from a vehicle, ${nowhere} from none`);
if (!atPlatform) throw new Error("no journey starts or ends at a platform of the stop picked");
const metroWalks = cases.slice(before, metroEnd).reduce((n, c) => n + c.expect.filter((l) => l.startsWith("W|") && !l.endsWith("|-|-")).length, 0);
if (exitsTable && !metroWalks) throw new Error("no walk through a metro exit in the metro cases");
if (exitsTable && !changesHeld) throw new Error("no change inside a metro station in any case");
if (!caughtLate) throw new Error("no missed change caught");
if (!started || !dropped) throw new Error("no started journey swapped, or none that lost the rides before");
if (!gone || !early) throw new Error("no case with an early first vehicle");
if (walksBytes && !onwardKnown) throw new Error("no option with a later ride got an arrival");
console.log(`on a vehicle already: ${onBoard} with journeys, ${nowhere} not under way or cancelled`);
writeFileSync(join(out, "cases.json"), JSON.stringify({ packs: packBytes.length, walks: !!walksBytes, exits: !!exitsText, cases }));
const empty = cases.filter((c) => c.expect.length <= 1).length;
// (of the cases kept: some places had nothing to make early and were passed over)
journeysOut = cases.reduce((n, c) => n + c.expect.filter((l) => l.startsWith("J|")).length, 0);
console.log(`${cases.length} cases in ${out}: ${journeysOut} journeys, ${withDelays} with made-up realtime, ${laterSteps} "Later" steps, ${cases.filter((c) => c.arrive).length} arrive-by, ${cases.filter((c) => c.shift).length} on the night the clocks go back, ${loopRides} rides on a stop called at twice, ${empty} with no journey`);
console.log(exitsTable ? `metro exits: ${net.exits.refs.length} exits, ${net.exits.platforms.length} platforms; ${exitWalks} walks through an exit (${exitLetters} exit letters, ${farPairs} changes between stops over 420 m apart), ${changesHeld} changes inside a station held to their seconds` : "no exits file: every stop is a point");
console.log(`missed changes the plan had no way on for: ${missedUnknown}, journeys of theirs whose arrival moved with the next vehicle: ${missedMoved}`);
console.log(`first vehicles made early: ${gone} gone (none offered), ${early} still in reach (all kept${replaced ? `, ${replaced} left for a journey as good without it` : ""}); options before a later ride: ${onward}, ${onwardKnown} with an arrival at the destination; journeys planned with realtime: ${own} rides whose two stops moved differently, ${unlike} whose page would move them again`);
console.log(`started journeys with another way on in place of the rest: ${started}, ${dropped} without the rides before`);
