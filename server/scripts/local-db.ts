// The local timetable.sqlite as the scripts read it: read-only, with what newer imports add made up in TEMP tables
// (the trains' service days: common/calendar.ts; with `stopTables` the stops snapshot's helper tables).
import { DatabaseSync } from "node:sqlite";
import { prepareLocalCalendar } from "../src/common/calendar.ts";
import { stopTablesSql } from "../src/common/stopsSnapshot.ts";
import type { Db } from "../src/common/schedule.ts";

export const openLocalDb = (file = "./timetable.sqlite", opts: { stopTables?: boolean } = {}): { sqlite: DatabaseSync; db: Db } => {
  const sqlite = new DatabaseSync(file, { readOnly: true });
  const day = prepareLocalCalendar(sqlite);
  if (day) console.log(`(local file without the trains' service days: written out in a TEMP table as of ${day})`);
  if (opts.stopTables && !sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name = 'stop_routes'").get()) sqlite.exec(stopTablesSql(true));
  return {
    sqlite,
    db: {
      all: (sql: string, ...p: any[]) => sqlite.prepare(sql).all(...p) as any[],
      iterate: (sql: string, ...p: any[]) => sqlite.prepare(sql).iterate(...p) as Iterable<any>,
    },
  };
};
