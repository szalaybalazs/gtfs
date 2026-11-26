// Builds twice, the second time from the first build's dictionaries (as the next import would), and checks that nothing changed.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { buildSchedule } from "../src/common/schedule.ts";

const sqlite = new DatabaseSync(process.argv[2] ?? "./timetable.sqlite", { readOnly: true });
const db = {
  all: (sql: string, ...p: any[]) => sqlite.prepare(sql).all(...p) as any[],
  iterate: (sql: string, ...p: any[]) => sqlite.prepare(sql).iterate(...p) as Iterable<any>,
};
const agencies = ["BKK", "HEV"];
const digest = (b: ReturnType<typeof buildSchedule>) =>
  new Map([...b.shards].map(([k, v]) => [k, createHash("sha1").update(v.raw).digest("hex")]));
const a = buildSchedule(db, { agencies, prevStops: [], prevServices: [] });
// Pretend the dictionary also holds a removed stop and a removed service from an earlier version
const b = buildSchedule(db, { agencies, prevStops: ["GONE_STOP", ...a.stops], prevServices: ["GONE_SERVICE", ...a.services] });
const da = digest(a), dbb = digest(b);
// With an extra entry at the front every number shifts by one, so this run is NOT expected to match: it shows what a prepend would cost
const shifted = [...da].filter(([k, v]) => dbb.get(k) !== v).length;
const c = buildSchedule(db, { agencies, prevStops: [...a.stops, "GONE_STOP"], prevServices: [...a.services, "GONE_SERVICE"] });
const dc = digest(c);
const unchanged = [...da].filter(([k, v]) => dc.get(k) === v).length;
console.log(`removed stop kept at the END of the dictionary: ${unchanged}/${da.size} shards identical (expect all)`);
console.log(`(for contrast, an entry inserted at the FRONT changes ${shifted}/${da.size} shards: why the dictionary is append-only)`);
