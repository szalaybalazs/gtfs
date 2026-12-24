// Checks the metro exits file and the walks measured from exits, as published (docs/schedule-format.md, "Exits"):
// builds the schedule from the local timetable.sqlite through the real publish code (S3 calls captured), decodes the two
// files the way the spec describes, and checks them against the database and each other. ~1 min.
// Usage (from server/): node scripts/check-exits.ts [timetable.sqlite]
// WALK_GRAPH=path, OSM_ENTRANCES=path as in build-schedule.ts. Without a graph only the exits themselves are checked,
// without OpenStreetMap's entrances (a graph stored before they were kept and no OSM_ENTRANCES) only BKK's.
import zlib from "node:zlib";
import { exitLabel } from "../src/common/exits.ts";
import { metroDoors } from "../src/common/metroDoors.ts";
import { decodeWalkGraph, encodeWalkGraph, metres, WALK_PAIR_M } from "../src/common/walks.ts";
import { publishSchedule } from "../src/jobs/publishSchedule.ts";
import { openLocalDb } from "./local-db.ts";
import { localWalkGraph } from "./walk-graph.ts";

let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

// ---- Names (free text): a letter only from a name ending in one bracket with one letter A–Z
const names: [unknown, string, boolean][] = [
  ["Kálvin tér [A]", "A", false], ["Kálvin tér [lift]", "", true], ["Ecseri út [lift » M3 Újpest-Központ]", "", true], ["Kőbánya-Kispest (1-2)", "", false],
  ["Deák Ferenc tér (» Mexikói út)", "", false], ["Örs vezér tere", "", false], ["X [AB]", "", false], ["X [a]", "", false], ["X [Á]", "", false], ["X [1]", "", false],
  ["X [A] felé", "", false], ["X [A] [B]", "", false], ["X [lift] [B]", "", true], ["X [ B ]", "B", false], ["X [liftakna]", "", false], ["X [B", "", false], ["", "", false], [null, "", false], [7, "", false],
];
check(names.every(([name, label, lift]) => exitLabel(name).label === label && exitLabel(name).lift === lift), `${names.length} entrance names give the letter and lift flag expected`);

const places: [string, string][] = [["Deák Ferenc tér (Sütő utca)", "Sütő utca"], ["Újpest-Városkapu (Temesvári utca felé)", "Temesvári utca"], ["Népliget (Volánbusz)", "Volánbusz"], ["Oktogon (» Mexikói út)", ""], ["Forgách utca (Köki felé, dél)", ""], ["Kőbánya-Kispest (1-2)", ""], ["Kálvin tér [A]", ""], ["Rákóczi tér", ""]];
check(places.every(([name, place]) => exitLabel(name).name === place), `${places.length} entrance names give the place expected`);

// ---- A graph stored before the entrances were kept still decodes, without them
{
  const tiny = { lat7: Int32Array.of(475000000, 475001000), lon7: Int32Array.of(190500000, 190501000), wayOff: Int32Array.of(0, 2), nodes: Int32Array.of(0, 1), entrances: [] };
  const v2 = encodeWalkGraph(tiny), v1 = Uint8Array.of(1, ...v2.slice(1, -1));
  const withDoor = decodeWalkGraph(encodeWalkGraph({ ...tiny, entrances: [{ lat7: 475001000, lon7: 190501000, node: 1, ref: "C", refBkk: "LMXKVC", wheelchair: "no", name: "é", lift: true }] }));
  check(decodeWalkGraph(v1).entrances === undefined && decodeWalkGraph(v1).nodes.length === 2 && decodeWalkGraph(v2).entrances?.length === 0 && JSON.stringify(withDoor.entrances) === '[{"lat7":475001000,"lon7":190501000,"node":1,"ref":"C","refBkk":"LMXKVC","wheelchair":"no","name":"é","lift":true}]',
    "a version 1 walking graph decodes without entrances, a version 2 one with them");
}

// ---- The published files
const { db } = openLocalDb(process.argv[2], { stopTables: true });
const graph = localWalkGraph();
const hasOsm = !!(graph.osmEntrances ?? graph.walkGraph?.entrances);
const objects = new Map<string, Buffer>();
const s3 = {
  send: async (cmd: any) => {
    if (cmd.constructor.name === "GetObjectCommand") throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
    objects.set(cmd.input.Key, Buffer.from(cmd.input.Body));
    return {};
  },
};
const log = console.log;
const events: any[] = [];
console.log = (line: string) => events.push(JSON.parse(line));
const { manifest, summary } = await publishSchedule({ s3: s3 as any, bucket: "local", db, feed: "local", ...graph });
console.log = log;
if (!manifest.exits) throw new Error("no exits file was published");
const file = JSON.parse(zlib.brotliDecompressSync(objects.get(manifest.exits.key)!).toString("utf8"));
log(`exits file: ${manifest.exits.bytes} bytes brotli, ${JSON.stringify(summary.exits)}`);
check(manifest.exits.bytes < 15_000, `the exits file is under 15 KB (${manifest.exits.bytes} bytes)`);
check(file.v === 1, "version 1");

// Decoded as the spec says
type ExitRow = { lat: number; lon: number; label: string; flags: number; name: string };
type Link = { exit: number; out: number; in: number };
type PlatformRow = { stopId: string; station: number; links: Link[]; walkExit: Map<string, number> };
const stations: { id: string; exits: ExitRow[]; platforms: PlatformRow[]; changes: { a: string; b: string; ab: number; ba: number }[] }[] = [];
const platforms = new Map<string, PlatformRow>();
for (const [id, lat, lon, exits, plats, changes] of file.stations) {
  const st = { id, exits: exits.map(([dLat, dLon, label, flags, name]: any[]) => ({ lat: lat + dLat / 1e6, lon: lon + dLon / 1e6, label, flags, name: name ?? "" })), platforms: [] as PlatformRow[], changes: [] as any[] };
  for (const [stopId, links, walks] of plats) {
    const p: PlatformRow = { stopId, station: stations.length, links: links.map(([exit, out, back]: number[]) => ({ exit, out, in: back ?? out })), walkExit: new Map() };
    for (const [exit, ids] of walks) for (const other of ids) p.walkExit.set(other, exit);
    st.platforms.push(p);
    platforms.set(stopId, p);
  }
  for (const [a, b, ab, ba] of changes) st.changes.push({ a: st.platforms[a].stopId, b: st.platforms[b].stopId, ab, ba: ba ?? ab });
  stations.push(st);
}
const WHEELCHAIR = 1, LIFT = 2, OSM_ONLY = 4;

// Every metro platform of the schedule has an exit
const stationOfStop = new Map<string, string>(), at = new Map<string, { lat: number; lon: number }>();
const snapshot = JSON.parse(zlib.brotliDecompressSync(objects.get(manifest.stations.key)!).toString("utf8"));
for (const [stationId, , lat, lon, , list] of snapshot.stations)
  for (const [stopId, , dLat, dLon] of list) {
    stationOfStop.set(stopId, stationId);
    if (dLat != null) at.set(stopId, { lat: lat + dLat / 1e5, lon: lon + dLon / 1e5 });
  }
const metroLines = new Map<string, Set<string>>();
for (const r of db.all("SELECT DISTINCT st.stop_id AS stop, r.route_short_name AS line FROM routes r JOIN trips t ON t.route_id = r.route_id JOIN stop_times st ON st.trip_id = t.trip_id WHERE r.route_type = 1")) {
  if (!metroLines.has(r.stop)) metroLines.set(r.stop, new Set());
  metroLines.get(r.stop)!.add(r.line);
}
const without = [...metroLines.keys()].filter((id) => !(platforms.get(id)?.links.length ?? 0));
check(metroLines.size > 90 && !without.length, `each of the ${metroLines.size} metro platforms has an exit${without.length ? ` (not: ${without.join(", ")})` : ""}`);
check([...platforms.values()].every((p) => stations[p.station].id === stationOfStop.get(p.stopId)), "a station's id is the stops snapshot's station of its platforms");
const links = [...platforms.values()].flatMap((p) => p.links.map((l) => ({ ...l, p })));
check(links.every((l) => l.exit >= 0 && l.exit < stations[l.p.station].exits.length && (l.out >= 0 || l.in >= 0) && [l.out, l.in].every((s) => s === -1 || (s >= 15 && s <= 315))), `${links.length} platform–exit links: 15 to 315 s each, the exit one of the station's`);
const oneWay = links.filter((l) => l.out < 0 || l.in < 0);
check(oneWay.length > 0 && oneWay.every((l) => /^Újpest/.test(snapshot.stations.find((s: any[]) => s[0] === stations[l.p.station].id)?.[1])), `${oneWay.length} links go one way only, all at Újpest-központ and Újpest-városkapu`);

// Kálvin tér
const kalvin = stations[platforms.get("F01289")!.station];
const m3 = platforms.get("F01289")!;
const kalvinLetters = kalvin.exits.filter((e) => !(e.flags & OSM_ONLY)).map((e) => e.label).filter(Boolean).sort().join("");
check(kalvinLetters === "ABCDEFG" && kalvin.exits.some((e) => e.flags & LIFT && e.flags & WHEELCHAIR && !e.label), `Kálvin tér has exits A–G and a step-free lift (${kalvin.exits.map((e) => e.label || (e.flags & LIFT ? "lift" : "?")).join(" ")})`);
log(`     Kálvin tér, M3 platform F01289: ${m3.links.map((l) => `${kalvin.exits[l.exit].label || (kalvin.exits[l.exit].flags & LIFT ? "lift" : "?")} ${l.out}${l.in !== l.out ? "/" + l.in : ""} s`).join(", ")}`);
check(m3.links.length >= 8 && m3.links.every((l) => l.out === l.in && l.out >= 120 && l.out <= 240), "Kálvin tér's M3 platform reaches all of them in 120 to 240 s");
const change = (a: string, b: string) => stations.flatMap((s) => s.changes).find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
check(["056227", "056228"].every((m4) => ["F01289", "F01290"].every((p) => change(m4, p)?.ab === 90 && change(m4, p)?.ba === 90)), "M3 ↔ M4 at Kálvin tér is 90 s, each of the four platform pairs, both ways");
check(change("F00954", "F00960")?.ab === 105 && change("F00954", "F00962")?.ab === 135 && change("F00960", "F00962")?.ab === 135, "Deák Ferenc tér: M2 ↔ M3 105 s, M1 ↔ M3 135 s, M1 ↔ M2 135 s");
const changes = stations.flatMap((s) => s.changes);
const sameLine = changes.filter((c) => [...(metroLines.get(c.a) ?? [])].some((l) => metroLines.get(c.b)?.has(l)));
check(changes.length > 0 && !sameLine.length && !change("F01289", "F01290") && !change("056227", "056228"), `${changes.length} changes, none between two platforms of one line`);

// The halls under four junctions are walked through, and are no exits: every way out there has a letter or is a lift, at the hall's seconds and its own
for (const [name, stopId, letters, seconds] of [["Astoria", "F01018", "ABCDEFGHIJ", 90], ["Blaha Lujza tér", "F01291", "ABCDEFGHI", 90], ["Batthyány tér", "F00062", "ABCD", 0], ["Határ út", "F01541", "AB", 0]] as const) {
  const p = platforms.get(stopId)!, own = stations[p.station].exits;
  const bare = p.links.filter((l) => !own[l.exit].label && !(own[l.exit].flags & LIFT));
  const has = [...new Set(p.links.map((l) => own[l.exit].label).filter(Boolean))].sort().join("");
  check(!bare.length && has === letters && (!seconds || p.links.every((l) => l.out >= seconds)), `${name}: exits ${has} and ${p.links.filter((l) => own[l.exit].flags & LIFT).length} lifts, no hall among them (${[...new Set(p.links.map((l) => l.out))].sort((a, b) => a - b).join(", ")} s)`);
}

// Deák Ferenc tér: five letters, and the exit without one by its street
{
  const p = platforms.get("F00960")!, own = p.links.map((l) => stations[p.station].exits[l.exit]);
  check([..."ABCDE"].every((l) => own.some((e) => e.label === l)) && own.some((e) => !e.label && e.name === "Sütő utca"), `Deák Ferenc tér, M2: exits ${own.map((e) => e.label || e.name || (e.flags & LIFT ? "lift" : "?")).join(", ")}`);
}

// The doors (common/metroDoors.ts): every platform of M2, M3 and M4, nothing missing from the list
{
  const { doc, gaps } = metroDoors(db.all), [perCar, rows] = file.doors ?? [0, []];
  check(!gaps.length && JSON.stringify(doc) === JSON.stringify(file.doors), `the doors are published, no station missing${gaps.length ? `: ${gaps.join("; ")}` : ""}`);
  check(rows.length === 81 && rows.every(([id, cars, , spots]: any) => platforms.has(id) && spots.length && spots.every(([c, d]: number[]) => c >= 1 && c <= cars && d >= 1 && d <= perCar)), `${rows.length} platforms have a carriage and door`);
}

// Corvin-negyed: BKK's letters stay, the difference is logged
const corvin = stations[platforms.get("F01188")!.station];
const corvinLetters = corvin.exits.filter((e) => !(e.flags & OSM_ONLY)).map((e) => e.label).filter(Boolean).sort().join("");
check(corvinLetters === "ABCDEFGHI", `Corvin-negyed keeps BKK's letters A–I (${corvinLetters})`);
const differ = events.filter((e) => e.event === "ExitLetterDiffers");
if (hasOsm) {
  check(differ.some((e) => e.stop === "LM3CNI" && e.bkk === "H" && e.osm === "I" && e.kept === "H"), `the letters that differ are logged: ${differ.map((e) => `${e.station} ${e.stop} BKK ${e.bkk}, OpenStreetMap ${e.osm}`).join("; ")}`);
  const lehel = stations[platforms.get("F02613")!.station];
  const added = lehel.exits.map((e, k) => ({ ...e, k })).filter((e) => e.flags & OSM_ONLY);
  check(["J", "K", "L", "M"].every((l) => added.some((e) => e.label === l)), `Lehel tér has the exits only OpenStreetMap knows: ${added.map((e) => e.label || "?").join(" ")}`);
  check(added.every((e) => ["F02613", "F02614"].every((p) => platforms.get(p)!.links.some((l) => l.exit === e.k && l.out > 0 && l.out === l.in))), "each of them reaches both platforms, in the station's usual seconds");
  const osmOnly = stations.flatMap((s) => s.exits).filter((e) => e.flags & OSM_ONLY).length;
  check(osmOnly === (summary.exits as any).osmOnly && osmOnly > 0, `${osmOnly} exits are OpenStreetMap's alone`);
} else log("skip OpenStreetMap's entrances: none given (BKK's exits alone)");

// ---- The walks file against the exits file
if (manifest.walks) {
  const bytes = zlib.brotliDecompressSync(objects.get(manifest.walks.key)!);
  let pos = 0;
  const u = () => {
    let r = 0, mul = 1, b: number;
    do {
      b = bytes[pos++];
      r += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return r;
  };
  if (u() !== 1) throw new Error("walks: version");
  const ids: string[] = [];
  for (let i = 0, n = u(), prev = ""; i < n; i++) {
    const shared = u(), len = u();
    ids.push((prev = prev.slice(0, shared) + bytes.subarray(pos, (pos += len)).toString("utf8")));
  }
  const walk = new Map<string, number>();
  for (let i = 0; i < ids.length; i++) for (let k = u(), j = i; k > 0; k--) walk.set(`${ids[i]} ${ids[(j += u() + 1)]}`, u());
  const metresOf = (a: string, b: string) => walk.get(a < b ? `${a} ${b}` : `${b} ${a}`);
  let listed = 0, missing = 0, unlinked = 0, far = 0, onlyByExit = 0, twoExits = 0, byLift = 0, onlyByPoint = 0;
  const usual = (p: PlatformRow) => {
    const all = p.links.map((l) => stations[p.station].exits[l.exit]);
    return all.some((e) => !(e.flags & LIFT)) ? all.filter((e) => !(e.flags & LIFT)) : all;
  };
  for (const p of platforms.values())
    for (const [other, exit] of p.walkExit) {
      listed++;
      if (!(metresOf(p.stopId, other)! > 0)) missing++;
      if (!p.links.some((l) => l.exit === exit)) unlinked++;
      const q = platforms.get(other);
      if (q && p.stopId < other) twoExits++;
      if (q && !q.walkExit.has(p.stopId)) missing++;
      // A pair is there because the stops, or the exits walked between, are near
      const e = stations[p.station].exits[exit];
      const b = q?.walkExit.has(p.stopId) ? stations[q.station].exits[q.walkExit.get(p.stopId)!] : at.get(other)!;
      const stopsApart = metres(at.get(p.stopId)!.lat, at.get(p.stopId)!.lon, at.get(other)!.lat, at.get(other)!.lon);
      if (stopsApart > WALK_PAIR_M && (!q || p.stopId < other)) onlyByExit++;
      if (metres(e.lat, e.lon, b.lat, b.lon) > metresOf(p.stopId, other)! + 1) far++;
      if (e.flags & LIFT && usual(p).some((x) => !(x.flags & LIFT))) byLift++;
      // Pairs the stops' own points make, though no exit is within reach of the other end
      const ends = q?.walkExit.has(p.stopId) ? usual(q) : [at.get(other)!];
      if ((!q || p.stopId < other) && !usual(p).some((x) => ends.some((y) => metres(x.lat, x.lon, y.lat, y.lon) <= WALK_PAIR_M))) onlyByPoint++;
    }
  check(listed > 1000 && !missing && !unlinked, `${listed} ends of walks start at an exit: each is a walk of the walks file, from an exit of that platform (${twoExits} walks have an exit at both ends)`);
  check(!far, "no such walk is shorter than the straight line between its ends");
  check(!byLift, "no walk starts at a lift where the platform has another exit");
  const metroPairs = [...walk].filter(([k, m]) => m > 0 && k.split(" ").some((id) => platforms.has(id)));
  const plain = metroPairs.filter(([k]) => { const [a, b] = k.split(" "); return !platforms.get(a)?.walkExit.has(b) && !platforms.get(b)?.walkExit.has(a); });
  const insideOnly = plain.every(([k]) => { const [a, b] = k.split(" "); return platforms.has(a) && platforms.has(b) && platforms.get(a)!.station === platforms.get(b)!.station; });
  check(insideOnly, `the ${plain.length} walks of a metro platform not measured from an exit are all between platforms of one station`);
  log(`walks file: ${manifest.walks.bytes} bytes, ${manifest.walks.pairs} pairs (${[...walk.values()].filter((m) => !m).length} with no walk), ${metroPairs.length} with a metro platform; ${onlyByExit} are there because of an exit (the stops are over ${WALK_PAIR_M} m apart): ${manifest.walks.pairs - onlyByExit} pairs without exits; ${onlyByPoint} are kept for the stops' points alone (no exit within ${WALK_PAIR_M} m of the other end)`);
  // An example a person can check on a map
  const ex = [...m3.walkExit].map(([other, exit]) => `${other} ${kalvin.exits[exit].label || "lift"} ${metresOf("F01289", other)} m`).slice(0, 12).join(", ");
  log(`     Kálvin tér M3 platform F01289 walks: ${ex}…`);
} else log("skip the walks: no WALK_GRAPH");

log(failed ? `${failed} checks FAILED` : "all checks passed");
process.exit(failed ? 1 : 0);
