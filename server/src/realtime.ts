import { connection, generation } from "./db";
import {
  STOP_TIME_UPDATE_COLUMNS,
  VEHICLE_POSITION_COLUMNS,
  ensureFeeds,
  fresh,
  onFeedUpdate,
  type Row,
} from "./realtimeFeed";

export { vehicleModel } from "./realtimeFeed";

// Realtime data is fetched on demand instead of synced on a schedule (realtimeFeed.ts). Decoded feeds are cached in memory
// and mirrored into TEMP tables, which shadow the (empty) tables of the same name in the read-only static database, so the
// existing SQL joins keep working.

let loadedGeneration = -1;
/** Whether the TEMP tables hold rows of each feed: once a feed is too old to serve, they are emptied too */
const holds = { trips: false, vehicles: false };
// The TEMP tables need rebuilding from the new rows
onFeedUpdate(() => (loadedGeneration = -1));

const fill = (table: string, columns: string[], rows: Row[]) => {
  const db = connection();
  db.exec(`DELETE FROM temp.${table}`);
  const insert = db.prepare(
    `INSERT INTO temp.${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
  );
  for (const row of rows) insert.run(...row);
};

const load = () => {
  const db = connection();
  db.exec(`
    CREATE TEMP TABLE IF NOT EXISTS stop_time_updates (${STOP_TIME_UPDATE_COLUMNS.join(", ")});
    CREATE INDEX IF NOT EXISTS temp.idx_stop_time_updates ON stop_time_updates (trip_id, stop_id);
    CREATE TEMP TABLE IF NOT EXISTS vehicle_positions (${VEHICLE_POSITION_COLUMNS.join(", ")});
  `);
  const now = Date.now();
  db.exec("BEGIN");
  try {
    const trips = fresh("trips", now);
    const vehicles = fresh("vehicles", now);
    fill("stop_time_updates", STOP_TIME_UPDATE_COLUMNS, trips);
    fill("vehicle_positions", VEHICLE_POSITION_COLUMNS, vehicles);
    db.exec("COMMIT");
    holds.trips = trips.length > 0;
    holds.vehicles = vehicles.length > 0;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  loadedGeneration = generation;
};

/** Make sure the realtime TEMP tables are ready (see ensureFeeds for when this waits on BKK). */
export const ensureRealtime = async () => {
  await ensureFeeds(["trips", "vehicles"]);
  // Also when a feed went stale since (BKK down on a warm instance): its rows must not be served as realtime for hours
  const now = Date.now();
  const stale = (holds.trips && !fresh("trips", now).length) || (holds.vehicles && !fresh("vehicles", now).length);
  if (loadedGeneration !== generation || stale) load();
};
