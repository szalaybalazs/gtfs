import { createReadStream, rmSync, statSync } from "node:fs";
import zlib from "node:zlib";
import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { importGtfs, openDb } from "gtfs";
import { Resource } from "sst";
import { buildRouteLines } from "../common/routeLines.ts";
import { PUBLISH_TRIES, SOURCES, currentSignature, storedOf, upToDate, type Stored } from "../common/sources.ts";
import { logEvent } from "../common/log.ts";
import { ScheduleRefused, publishSchedule } from "./publishSchedule.ts";
import { walkGraph } from "./walkGraph.ts";
import { PACKS } from "../common/schedule.ts";
import { stopTablesSql } from "../common/stopsSnapshot.ts";
import { EXPAND_CALENDAR_SQL } from "../common/calendar.ts";
import { packShapes } from "../common/shapePath.ts";
import { mergeStops } from "../common/mergeStops.ts";

// Builds the static timetable SQLite from the agency GTFS zips and uploads it
// to S3, where the API picks it up. Runs as a Fargate task.

const sqlitePath = process.env.SQLITE_PATH ?? "/tmp/timetable.sqlite";
const KEY = "timetable.sqlite.zst";

// Version check: each feed's zip gets a new ETag (or Last-Modified) whenever it republishes. We store their signatures
// with the uploaded database; if none changed, there is nothing new to import (unless its schedule was not published:
// common/sources.ts).
// Also runs on a backup schedule (see sst.config.ts); this check is what keeps those runs cheap.
// Set FORCE_IMPORT=1 to import anyway.
const s3 = new S3Client({});
const sourceSig = await currentSignature();
let stored: Stored = { failed: 0 };
try {
  stored = storedOf((await s3.send(new HeadObjectCommand({ Bucket: Resource.Gtfs.name, Key: KEY }))).Metadata);
} catch {
  // No database uploaded yet: import
}
const storedSig = stored.sig;
console.log(`Source signature: ${sourceSig ?? "none"}, stored: ${storedSig ?? "none"}${stored.failed ? ` (schedule not published, ${stored.failed} tries)` : ""}`);
// IMPORT_PAUSED: scheduled runs do nothing (only an explicit FORCE_IMPORT, e.g. pnpm import:now, imports)
if (process.env.IMPORT_PAUSED && !process.env.FORCE_IMPORT) {
  console.log("Imports are paused (IMPORT_PAUSED); nothing to do.");
  process.exit(0);
}
if (sourceSig && upToDate(stored, sourceSig) && !process.env.FORCE_IMPORT) {
  console.log("Timetable is already up to date; nothing to do.");
  process.exit(0);
}

const startedAt = Date.now();
// Any crash is a failed import (the task exits non-zero, which sends the failure email); a crash inside gtfs-import would otherwise only show in the logs
for (const event of ["uncaughtException", "unhandledRejection"] as const)
  process.on(event, (err) => {
    console.error("Import failed", err);
    logEvent("ImportFailed", { error: String(err) });
    process.exit(1);
  });

rmSync(sqlitePath, { force: true });

await importGtfs({
  agencies: SOURCES,
  sqlitePath,
  csvOptions: { skip_records_with_error: true },
  downloadTimeout: 120_000,
  ignoreDuplicates: false,
  ignoreErrors: false,
  verbose: true,
});

// Indexes the API never uses (GTFS-Flex and timestamp lookups), ~600 MB
const UNUSED_INDEXES = [
  "idx_stop_times_arrival_timestamp",
  "idx_stop_times_departure_timestamp",
  "idx_stop_times_start_pickup_drop_off_window_timestamp",
  "idx_stop_times_pickup_booking_rule_id",
  "idx_stop_times_drop_off_booking_rule_id",
  "idx_stop_times_location_id",
  "idx_stop_times_location_group_id",
];

// Compact and switch to a single-file journal so the uploaded file is self-contained
const db = openDb({ sqlitePath });
for (const index of UNUSED_INDEXES) db.exec(`DROP INDEX IF EXISTS ${index}`);

// Services given only as weekday patterns (MÁV trains) become calendar_dates rows too (see common/calendar.ts)
db.exec(EXPAND_CALENDAR_SQL);

// Volán's copies of BKK's bus stops become BKK's stop (common/mergeStops.ts): first, as everything below reads stop_times.
// All of it or nothing; without it the two stops only overlap on the map.
try {
  const merged = db.transaction(() =>
    mergeStops({ all: (sql, ...p) => db.prepare(sql).all(...p) as any[], run: (sql, ...p) => void db.prepare(sql).run(...p) }))();
  console.log(`stops: ${merged.length} of Volán's merged into BKK's`);
} catch (err) {
  console.error("Merging the stops failed; they stay apart", err);
  logEvent("StopsNotMerged", { error: String(err) });
}

// Per-line markers for the app's legend, precomputed here so the API never
// scans stop_times for them:
// - low_floor: every trip has wheelchair_accessible = 1
// - circular:  most trips end where they start (same stop name)
// - demand:    some stops are request-only (pickup/drop-off type 2 = phone ahead)
// - front_door: some trips board by the front door only (BKK marks the headsign "[Elsőajtós]")
db.exec(`
  DROP TABLE IF EXISTS route_flags;
  CREATE TABLE route_flags AS
  WITH ends AS (
    SELECT trip_id, MIN(stop_sequence) AS first_seq, MAX(stop_sequence) AS last_seq FROM stop_times GROUP BY trip_id
  ),
  circ AS (
    SELECT t.route_id, AVG(s1.stop_name = s2.stop_name) AS share
    FROM ends e
    JOIN trips t ON t.trip_id = e.trip_id
    JOIN stop_times f ON f.trip_id = e.trip_id AND f.stop_sequence = e.first_seq
    JOIN stop_times l ON l.trip_id = e.trip_id AND l.stop_sequence = e.last_seq
    JOIN stops s1 ON s1.stop_id = f.stop_id
    JOIN stops s2 ON s2.stop_id = l.stop_id
    GROUP BY t.route_id
  ),
  marks AS (
    SELECT t.route_id,
      MAX(st.pickup_type = 2 OR st.drop_off_type = 2) AS demand,
      MAX(COALESCE(st.stop_headsign, '') LIKE '%Elsőajtós%' OR COALESCE(t.trip_headsign, '') LIKE '%Elsőajtós%') AS front_door
    FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id
    GROUP BY t.route_id
  )
  SELECT r.route_id,
    COALESCE((SELECT MIN(COALESCE(wheelchair_accessible, 0) = 1) FROM trips WHERE route_id = r.route_id), 0) AS low_floor,
    COALESCE(circ.share > 0.5, 0) AS circular,
    COALESCE(marks.demand, 0) AS demand,
    COALESCE(marks.front_door, 0) AS front_door
  FROM routes r
  LEFT JOIN circ ON circ.route_id = r.route_id
  LEFT JOIN marks ON marks.route_id = r.route_id;
  CREATE UNIQUE INDEX idx_route_flags ON route_flags (route_id);
`);
// Which lines serve each stop and its three most frequent directions, for the stops snapshot (common/stopsSnapshot.ts)
db.exec(stopTablesSql());
// The map's Lines layer, precomputed so the API never rebuilds it from shapes
const lines = buildRouteLines((sql, ...params) => db.prepare(sql).all(...params) as any[]);
db.exec("DROP TABLE IF EXISTS route_lines; CREATE TABLE route_lines (type TEXT NOT NULL, feature TEXT NOT NULL)");
const insertLine = db.prepare("INSERT INTO route_lines (type, feature) VALUES (?, ?)");
db.transaction(() => {
  for (const l of lines) insertLine.run(l.type, JSON.stringify(l.feature));
})();
console.log(`route_lines: ${lines.length} paths`);

// Offline schedule packs (see publishSchedule.ts). A failure here must not stop the API database from updating: it is
// reported by exiting non-zero once the upload below is done.
let scheduleFailed = false;
let scheduleRefused = false;
if (!process.env.SKIP_UPLOAD) {
  try {
    const feed = (db.prepare("SELECT feed_version FROM feed_info").all() as any[]).map((r) => r.feed_version).join(",");
    await publishSchedule({
      s3,
      bucket: Resource.Gtfs.name,
      db: {
        all: (sql, ...p) => db.prepare(sql).all(...p) as any[],
        iterate: (sql, ...p) => db.prepare(sql).iterate(...p) as Iterable<any>,
      },
      // SCHEDULE_PACKS=bkk,rail publishes only those packs (default: all)
      packs: process.env.SCHEDULE_PACKS ? PACKS.filter((p) => process.env.SCHEDULE_PACKS!.split(",").includes(p.name)) : undefined,
      feed,
      // Real walking distances between nearby stops (OpenStreetMap; see walkGraph.ts)
      walkGraph: await walkGraph(s3, Resource.Gtfs.name, { rebuild: !!process.env.REBUILD_WALK_GRAPH }),
      // A pack that lost a third of its trips is not published, unless the owner has looked and says it is right
      allowTripFall: !!process.env.ALLOW_TRIP_FALL,
    });
  } catch (err) {
    scheduleFailed = true;
    scheduleRefused = err instanceof ScheduleRefused;
    logEvent("ScheduleFailed", { error: String(err), refused: scheduleRefused });
  }
}

// The paths of trips, a third of the file as the feeds have them, packed (common/shapePath.ts). Last: the line shapes above
// (route_lines, the schedule's files) read the feeds' table. If it fails the API reads that table as before.
try {
  const insert = new Map<string, ReturnType<typeof db.prepare>>();
  const packed = packShapes({
    exec: (sql) => void db.exec(sql),
    iterate: (sql) => db.prepare(sql).iterate() as Iterable<any>,
    run: (sql, ...p) => {
      if (!insert.has(sql)) insert.set(sql, db.prepare(sql));
      insert.get(sql)!.run(...p);
    },
  });
  console.log(`shape_paths: ${packed.shapes} shapes, ${packed.points} points in ${(packed.bytes / 1e6).toFixed(1)} MB`);
} catch (err) {
  console.error("Packing the shapes failed; they stay as they are", err);
  logEvent("ShapesNotPacked", { error: String(err) });
}

db.pragma("journal_mode = DELETE");
db.exec("VACUUM");
db.close();

console.log(`Uploading ${(statSync(sqlitePath).size / 1e6).toFixed(0)} MB (zstd compressed)`);

if (process.env.SKIP_UPLOAD) process.exit(0);

// A HEAD that failed at the start may work now; if not, keep the stored signature rather than clearing it (clearing makes CheckImport re-import hourly)
const uploadSig = sourceSig ?? (await currentSignature()) ?? storedSig;
// A schedule that was not published is marked on the database, so the next check runs the import again for the same sources
// (up to PUBLISH_TRIES in all). Not after a refusal: the same feeds would be refused again; that one waits for the owner.
const failed = !scheduleFailed ? 0 : scheduleRefused ? PUBLISH_TRIES : (uploadSig === storedSig ? stored.failed : 0) + 1;
const metadata = { ...(uploadSig ? { "source-sig": uploadSig } : {}), ...(failed ? { "publish-failed": String(failed) } : {}) };

await new Upload({
  client: s3,
  params: {
    Bucket: Resource.Gtfs.name,
    Key: KEY,
    Metadata: metadata,
    Body: createReadStream(sqlitePath).pipe(
      zlib.createZstdCompress({
        params: { [zlib.constants.ZSTD_c_compressionLevel]: 6 },
      })
    ),
  },
  queueSize: 8,
  partSize: 32 * 1024 * 1024,
}).done();

console.log("Upload complete");
logEvent("ImportSucceeded", { seconds: Math.round((Date.now() - startedAt) / 1000), scheduleFailed, scheduleRefused, publishFailed: failed });
if (scheduleFailed) process.exit(1);
