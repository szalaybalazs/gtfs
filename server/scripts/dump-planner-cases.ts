// Writes what the Swift copy of the journey planner needs to be compared with the shared one (app/parity/planner/run.sh):
// the schedule's packs, the stops, the walks file (with WALK_GRAPH) and N planner queries with the shared code's answers.
// Reads the local timetable.sqlite only; no network.
// Run from server/:  npx tsx scripts/dump-planner-cases.ts <folder> [sqlite] [--cases=320]
// PACKS=bkk,rail,volan picks the packs (default: all three, as on a device). WALK_GRAPH=path as in try-planner.ts.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PACKS, buildSchedule } from "../src/common/schedule.ts";
import { openLocalDb } from "./local-db.ts";
import { buildStopsSnapshot } from "../src/common/stopsSnapshot.ts";
import { buildWalkGraph, decodeWalkGraph, encodeWalks, stopWalks } from "../src/common/walks.ts";
// shared/ lives outside this project (loaded at run time, as check-schedule-parity.ts does)
const shared = new URL("../../shared/src/", import.meta.url).href;
const { decodePack, newTables, routeTrips, routeTripIds }: Record<string, any> = await import(shared + "schedule/decode.ts");
const { RouteBook, indexSchedule, parseRealtime }: Record<string, any> = await import(shared + "schedule/engine.ts");
const { buildNetwork, stopsFromSnapshot, stopsNear }: Record<string, any> = await import(shared + "planner/network.ts");
const { planJourneys, planArriveBy, planLater, liveDelays }: Record<string, any> = await import(shared + "planner/plan.ts");
const { updatedJourney, journeyOptions, listed, missesFirst }: Record<string, any> = await import(shared + "planner/live.ts");
const { applyWalks, decodeWalks }: Record<string, any> = await import(shared + "planner/walks.ts");

const args = process.argv.slice(2);
const [out, file = "./timetable.sqlite"] = args.filter((a) => !a.startsWith("--"));
const CASES = Number(args.find((a) => a.startsWith("--cases="))?.slice(8) ?? 320);
if (!out) throw new Error("usage: dump-planner-cases.ts <folder> [sqlite] [--cases=320]");
mkdirSync(out, { recursive: true });

// ---- the data a device has
const { sqlite, db } = openLocalDb(file);
const wanted = (process.env.PACKS ?? "bkk,rail,volan").split(",");
const built = buildSchedule(db, { packs: PACKS.filter((p) => wanted.includes(p.name)) });
const snapshot: any = buildStopsSnapshot(db.all).doc;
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
if (process.env.WALK_GRAPH) {
  const g = process.env.WALK_GRAPH.endsWith(".pbf") ? buildWalkGraph(readFileSync(process.env.WALK_GRAPH)) : decodeWalkGraph(readFileSync(process.env.WALK_GRAPH));
  const inPacks = new Set(built.packs.flatMap((p) => p.stopIds));
  walksBytes = encodeWalks(stops.filter((s: any) => inPacks.has(s.stopId)).map((s: any) => ({ id: s.stopId, lat: s.lat, lon: s.lon })), stopWalks(g, stops.filter((s: any) => inPacks.has(s.stopId)).map((s: any) => ({ id: s.stopId, lat: s.lat, lon: s.lon }))).pairs);
  writeFileSync(join(out, "walks.bin"), walksBytes);
}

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
    if (walksBytes) applyWalks(net, decodeWalks(walksBytes));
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
    out.push(["W", l.role, id(l.from), id(l.to), l.distanceM, l.durationS, unix(baseMs, l.start), ...(c ? [c.availableS, c.marginS, c.hurry?.needS ?? 0, c.hurry ? c.hurry.kmh.toFixed(1) : "-", +c.fragile, +c.missed, unix(baseMs, c.ifMissedArrival)] : ["-"])].join("|"));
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

type Case = { id: string; shift: number; from: any; to: any; walkKmh: number; walks: any; arrive: boolean; at: number; now: number; rt: any; routes: string[] | null; later: number; expect: string[] };
const cases: Case[] = [];
let journeysOut = 0, withDelays = 0, laterSteps = 0, loopRides = 0, onward = 0, onwardKnown = 0, gone = 0, early = 0, unlike = 0, own = 0;
const firstKey = (j: any) => { const r = j.legs.find((l: any) => l.kind === "ride"); return r ? `${r.tripId}@${r.serviceDate}:${r.from.stopId}` : "walk"; };

function run(c: Case) {
  const w = world(c.shift);
  const walks = c.walks && { access: new Map(Object.entries(c.walks.access)), egress: new Map(Object.entries(c.walks.egress)), direct: c.walks.direct };
  const q = { from: c.from, to: c.to, settings: { walkKmh: c.walkKmh }, walks };
  const expect: string[] = [];
  const say = (title: string, baseMs: number, journeys: any[]) => {
    expect.push(`# ${title}`);
    for (const j of journeys) expect.push(...lines(baseMs, j));
    journeysOut += journeys.length;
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
        for (const k of marked) for (const [name, l] of [["planned", first.journeys], ["listed", list]] as const) if (!l.some((j: any) => firstKey(j) === k && !j.legs[0].connection.hurry)) throw new Error(`${c.id}: ${k} is early but can be caught, and is not ${name}`);
        early++;
      }
    }
    // The journeys found from the timetable, as their page would show them now
    const live = base.journeys.map((j: any) => updatedJourney(j, base.baseMs, c.walkKmh, rt, c.now));
    say("live", base.baseMs, live);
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
if (!gone || !early) throw new Error("no case with an early first vehicle");
if (walksBytes && !onwardKnown) throw new Error("no option with a later ride got an arrival");
writeFileSync(join(out, "cases.json"), JSON.stringify({ packs: packBytes.length, walks: !!walksBytes, cases }));
const empty = cases.filter((c) => c.expect.length <= 1).length;
// (of the cases kept: some places had nothing to make early and were passed over)
journeysOut = cases.reduce((n, c) => n + c.expect.filter((l) => l.startsWith("J|")).length, 0);
console.log(`${cases.length} cases in ${out}: ${journeysOut} journeys, ${withDelays} with made-up realtime, ${laterSteps} "Later" steps, ${cases.filter((c) => c.arrive).length} arrive-by, ${cases.filter((c) => c.shift).length} on the night the clocks go back, ${loopRides} rides on a stop called at twice, ${empty} with no journey`);
console.log(`first vehicles made early: ${gone} gone (none offered), ${early} still in reach (all kept); options before a later ride: ${onward}, ${onwardKnown} with an arrival at the destination; journeys planned with realtime: ${own} rides whose two stops moved differently, ${unlike} whose page would move them again`);
