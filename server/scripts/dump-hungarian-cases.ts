// Every stop name and line number of the local timetable.sqlite as a Hungarian sentence has them (shared/src/hungarian.ts), for
// comparing with the iOS twin: app/parity/hungarian/run.sh calls it.
// Usage (from server/): npx tsx scripts/dump-hungarian-cases.ts <folder>   writes names.txt, lines.txt and expected.txt there (~5 s)
//        npx tsx scripts/dump-hungarian-cases.ts --review   writes web/review/names.json, BKK's and HÉV's stop names and their
//        lines for the review page (~40 s): run it after a new timetable
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildStopsSnapshot } from "../src/common/stopsSnapshot.ts";
import { openLocalDb } from "./local-db.ts";
const { hungarianStop, hungarianLine, spoken }: Record<string, any> = await import(new URL("../../shared/src/hungarian.ts", import.meta.url).href);

const folder = process.argv[2];
if (!folder) throw new Error("usage: npx tsx scripts/dump-hungarian-cases.ts <folder> | --review");
const lists = JSON.parse(readFileSync(new URL("../../shared/src/hungarian.json", import.meta.url), "utf8"));
const review = folder === "--review";
const { db } = openLocalDb(undefined, { stopTables: review });
const column = (sql: string): string[] => (db.all(sql) as { v: string }[]).map((r) => r.v);
if (review) {
  const { routes, stations } = buildStopsSnapshot(db.all).doc as { routes: string[][]; stations: any[] };
  const isCity = (i: number) => cityLines.has(routes[i][0]);
  const cityLines = new Set(column("SELECT CAST(route_id AS TEXT) AS v FROM routes WHERE agency_id IN ('BKK', 'HEV')"));
  // The lines of every stop of a name, under it as it is said: "Batthyány tér M+H" and "Batthyány tér" are one
  const at = new Map<string, Set<number>>();
  for (const [, station, , , , stops] of stations)
    for (const [, , , , , lines, own] of stops) {
      const name = spoken(own ?? station);
      if (!at.has(name)) at.set(name, new Set());
      for (const l of lines) at.get(name)!.add(l);
    }
  // BKK's and HÉV's names, and those on the exceptions list that only trains or Volán have
  const listed = new Set<string>(Object.values(lists.names as Record<string, string[]>).flat());
  const names = [...at].filter(([name, lines]) => listed.has(name) || [...lines].some(isCity)).sort(([a], [b]) => a.localeCompare(b, "hu"));
  const used = [...new Set(names.flatMap(([, lines]) => [...lines]))], index = new Map(used.map((r, i) => [r, i]));
  const rows = names.map(([name, lines]) => `  ${JSON.stringify(name)}: ${JSON.stringify([...lines].map((l) => index.get(l)))}`);
  writeFileSync(new URL("../../web/review/names.json", import.meta.url), `{\n "routes": [\n${used.map((r) => `  ${JSON.stringify(routes[r])}`).join(",\n")}\n ],\n "names": {\n${rows.join(",\n")}\n }\n}\n`);
  console.log(`${names.length} names, ${used.length} lines written to web/review/names.json; listed but no such stop: ${[...listed].filter((n) => !at.has(n)).join(", ") || "none"}`);
} else {
  const names = column("SELECT DISTINCT stop_name AS v FROM stops WHERE stop_name <> '' ORDER BY 1");
  const lines = column("SELECT DISTINCT route_short_name AS v FROM routes WHERE route_short_name <> '' ORDER BY 1");
  writeFileSync(join(folder, "names.txt"), names.join("\n"));
  writeFileSync(join(folder, "lines.txt"), lines.join("\n"));
  writeFileSync(join(folder, "expected.txt"), [...names.map((n) => ["at", "to", "from", "reach"].map((c) => hungarianStop(n, c)).join(" | ")), ...lines.map((l) => hungarianLine(l))].join("\n") + "\n");
}
