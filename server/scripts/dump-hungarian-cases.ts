// Every stop name and line number of the local timetable.sqlite as a Hungarian sentence has them (shared/src/hungarian.ts), for
// comparing with the iOS twin: app/parity/hungarian/run.sh calls it.
// Usage (from server/): npx tsx scripts/dump-hungarian-cases.ts <folder>   writes names.txt, lines.txt and expected.txt there (~5 s)
//        npx tsx scripts/dump-hungarian-cases.ts --review   writes web/review/names.json, BKK's and HÉV's stop names for the
//        review page (~40 s): run it after a new timetable
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { openLocalDb } from "./local-db.ts";
const { hungarianStop, hungarianLine, spoken }: Record<string, any> = await import(new URL("../../shared/src/hungarian.ts", import.meta.url).href);

const folder = process.argv[2];
if (!folder) throw new Error("usage: npx tsx scripts/dump-hungarian-cases.ts <folder> | --review");
const review = folder === "--review";
const { db } = openLocalDb(undefined, { stopTables: review });
const column = (sql: string): string[] => (db.all(sql) as { v: string }[]).map((r) => r.v);
if (review) {
  const city = column("SELECT DISTINCT s.stop_name AS v FROM stops s JOIN stop_routes sr ON sr.stop_id = s.stop_id JOIN routes r ON r.route_id = sr.route_id WHERE r.agency_id IN ('BKK', 'HEV') ORDER BY 1");
  const names = [...new Set(city.map((n) => spoken(n)))];
  writeFileSync(new URL("../../web/review/names.json", import.meta.url), JSON.stringify(names, null, 1) + "\n");
  console.log(`${names.length} names written to web/review/names.json`);
} else {
  const names = column("SELECT DISTINCT stop_name AS v FROM stops WHERE stop_name <> '' ORDER BY 1");
  const lines = column("SELECT DISTINCT route_short_name AS v FROM routes WHERE route_short_name <> '' ORDER BY 1");
  writeFileSync(join(folder, "names.txt"), names.join("\n"));
  writeFileSync(join(folder, "lines.txt"), lines.join("\n"));
  writeFileSync(join(folder, "expected.txt"), [...names.map((n) => ["at", "to", "from"].map((c) => hungarianStop(n, c)).join(" | ")), ...lines.map((l) => hungarianLine(l))].join("\n") + "\n");
}
