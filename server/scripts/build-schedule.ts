// Builds the offline schedule from a local timetable.sqlite and prints sizes; uploads nothing.
// Usage: node scripts/build-schedule.ts [path/to/timetable.sqlite]
import { DatabaseSync } from "node:sqlite";
import { publishSchedule } from "../src/jobs/publishSchedule.ts";
import { stopTablesSql } from "../src/common/stopsSnapshot.ts";

const sqlite = new DatabaseSync(process.argv[2] ?? "./timetable.sqlite", { readOnly: true });
// An older local database without the import's helper tables: build them as TEMP tables (the file stays read-only)
if (!sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name = 'stop_routes'").get()) sqlite.exec(stopTablesSql(true));
const db = {
  all: (sql: string, ...p: any[]) => sqlite.prepare(sql).all(...p) as any[],
  iterate: (sql: string, ...p: any[]) => sqlite.prepare(sql).iterate(...p) as Iterable<any>,
};
const { summary } = await publishSchedule({
  s3: undefined,
  bucket: "",
  db,
  agencies: (process.env.SCHEDULE_AGENCIES ?? "BKK,HEV").split(","),
  feed: "local",
  dryRun: true,
});
console.log(`${(Number(summary.totalBytes) / 1024).toFixed(0)} KB brotli in ${summary.shards} shards, ${summary.trips} trips, ${summary.seconds}s`);
console.log(`routes ${summary.routesBytes} B, stations ${(Number(summary.stationsBytes) / 1024).toFixed(0)} KB brotli`);
