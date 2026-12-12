import { connection, generation } from "./db";
import {
  STOP_TIME_UPDATE_COLUMNS,
  VEHICLE_POSITION_COLUMNS,
  ensureFeeds,
  fresh,
  onFeedUpdate,
  type Kind,
} from "./realtimeFeed";

export { vehicleModel } from "./realtimeFeed";

// Realtime data is fetched on demand instead of synced on a schedule (realtimeFeed.ts). Decoded feeds are cached in memory
// and mirrored into TEMP tables, which shadow the (empty) tables of the same name in the read-only static database, so the
// existing SQL joins keep working.

const TABLES = {
  trips: { name: "stop_time_updates", columns: STOP_TIME_UPDATE_COLUMNS },
  vehicles: { name: "vehicle_positions", columns: VEHICLE_POSITION_COLUMNS },
} as const;
/** Per feed: the database its TEMP table was last filled in (-1: its rows changed since), and whether it holds rows */
const loaded: Record<Kind, { generation: number; rows: boolean }> = {
  trips: { generation: -1, rows: false },
  vehicles: { generation: -1, rows: false },
};
// Only the table of the feed that changed needs rebuilding
onFeedUpdate((kind) => (loaded[kind].generation = -1));
let tablesIn = -1;

const load = (kind: Kind) => {
  const db = connection();
  if (tablesIn !== generation) {
    db.exec(`
      CREATE TEMP TABLE IF NOT EXISTS stop_time_updates (${STOP_TIME_UPDATE_COLUMNS.join(", ")});
      CREATE INDEX IF NOT EXISTS temp.idx_stop_time_updates ON stop_time_updates (trip_id, stop_id);
      CREATE TEMP TABLE IF NOT EXISTS vehicle_positions (${VEHICLE_POSITION_COLUMNS.join(", ")});
    `);
    tablesIn = generation;
  }
  const { name, columns } = TABLES[kind];
  const rows = fresh(kind, Date.now());
  db.exec("BEGIN");
  try {
    db.exec(`DELETE FROM temp.${name}`);
    const insert = db.prepare(`INSERT INTO temp.${name} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
    for (const row of rows) insert.run(...row);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  loaded[kind] = { generation, rows: rows.length > 0 };
};

/**
 * Make sure the realtime TEMP tables of these feeds are ready (see ensureFeeds for when this waits on BKK). A query names
 * only the feeds it reads: departures don't wait for the vehicles feed, and a feed that isn't asked for isn't fetched.
 */
export const ensureRealtime = async (kinds: Kind[]) => {
  await ensureFeeds(kinds);
  const now = Date.now();
  for (const kind of kinds) {
    // Also when the feed went stale since (BKK down on a warm instance): its rows must not be served as realtime for hours
    const stale = loaded[kind].rows && !fresh(kind, now).length;
    if (loaded[kind].generation !== generation || stale) load(kind);
  }
};
