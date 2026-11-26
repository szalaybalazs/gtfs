import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { MAX_AGE_MS, STOP_TIME_UPDATE_COLUMNS, ensureFeeds, feeds, fresh, onFeedUpdate, setForced, type Row } from "./realtimeFeed";

// Realtime deltas only: GET /realtime?stops=<id>,<id>…  (no SQLite, no timetable download: a small, fast cold start).
// The apps compute scheduled departures from the offline schedule (/schedule/…) and merge these on top. Same semantics as the
// stop_time_updates joins in the GraphQL `departures` resolver, which stays as the fallback.
//
// &fresh=1 (pull to refresh): data at most FORCED_TTL_MS old; cached apart from the normal answer, and only briefly.
//
// Response (v1), compact on purpose (it is fetched every few seconds per open stop):
// {
//   v: 1,
//   at: unix seconds the feed was fetched (null: no fresh data, schedule only), h: feed header timestamp,
//   trips: [[tripId, startDate "YYYYMMDD" | null, liveRouteId | null, lastSeq | null, lastStopId | null]],
//            lastSeq/lastStopId: the trip's last stop that isn't skipped, over the whole trip (for trips the schedule lacks)
//   u: [[tripIndex, stopId, stopSequence | null, arrivalDelay | null, departureDelay | null, arrivalTime | null, departureTime | null, skipped 0/1]]
//            only the requested stops; times are unix seconds
//   c: [[tripId, startDate | null]]  cancelled trips (all of them: the client knows which ones stop here)
// }

const MAX_STOPS = 60;
const col = Object.fromEntries(STOP_TIME_UPDATE_COLUMNS.map((c, i) => [c, i])) as Record<string, number>;

type Index = {
  byStop: Map<string, Row[]>;
  last: Map<string, { seq: number | null; stop: string | null }>;
  cancelled: [string, string | null][];
};
let index: Index | null = null;
onFeedUpdate((kind) => kind === "trips" && (index = null));

/** Trip key: the same trip id can come for two service days */
const tripKey = (r: Row) => `${r[col.trip_id]}|${r[col.trip_start_date] ?? ""}`;

const build = (rows: Row[]): Index => {
  const byStop = new Map<string, Row[]>();
  const last = new Map<string, { seq: number | null; stop: string | null }>();
  const cancelled: [string, string | null][] = [];
  for (const r of rows) {
    if (r[col.schedule_relationship] === "CANCELED" && r[col.stop_id] == null) {
      if (r[col.trip_id] != null) cancelled.push([String(r[col.trip_id]), (r[col.trip_start_date] as string) ?? null]);
      continue;
    }
    const stop = r[col.stop_id];
    if (stop == null) continue;
    const list = byStop.get(String(stop));
    if (list) list.push(r);
    else byStop.set(String(stop), [r]);
    if (r[col.schedule_relationship] !== "SKIPPED") {
      const k = tripKey(r);
      const seq = r[col.stop_sequence] as number | null;
      const prev = last.get(k);
      if (!prev || (seq != null && (prev.seq == null || seq > prev.seq))) last.set(k, { seq, stop: String(stop) });
    }
  }
  return { byStop, last, cancelled };
};

const num = (x: Row[number]) => (x == null || x === "" ? null : Number(x));

export const realtimeFor = (stopIds: string[], now = Date.now()) => {
  const rows = fresh("trips", now);
  if (!rows.length) return { v: 1, at: null, h: null, trips: [], u: [], c: [] };
  index ??= build(rows);
  const trips: (string | number | null)[][] = [];
  const tripIndex = new Map<string, number>();
  const u: (string | number | null)[][] = [];
  for (const stop of stopIds)
    for (const r of index.byStop.get(stop) ?? []) {
      const k = tripKey(r);
      let ti = tripIndex.get(k);
      if (ti === undefined) {
        const last = index.last.get(k);
        ti = trips.length;
        tripIndex.set(k, ti);
        trips.push([r[col.trip_id], r[col.trip_start_date] ?? null, r[col.route_id] ?? null, last?.seq ?? null, last?.stop ?? null]);
      }
      u.push([
        ti,
        stop,
        num(r[col.stop_sequence]),
        num(r[col.arrival_delay]),
        num(r[col.departure_delay]),
        num(r[col.arrival_timestamp]),
        num(r[col.departure_timestamp]),
        r[col.schedule_relationship] === "SKIPPED" ? 1 : 0,
      ]);
    }
  return { v: 1, at: Math.floor(feeds.trips.fetchedAt / 1000), h: feeds.trips.header || null, trips, u, c: index.cancelled };
};

const response = (status: number, body: unknown, maxAge: number) => ({
  statusCode: status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    // CloudFront (the Router) keys on the query string, so everyone looking at the same stops shares one response for a few seconds
    "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store",
    "access-control-allow-origin": "*",
  },
  body: JSON.stringify(body),
});

export const handler = async (event: APIGatewayProxyEventV2) => {
  const stopIds = [...new Set((event.queryStringParameters?.stops ?? "").split(",").map((s) => s.trim()).filter(Boolean))]
    .sort()
    .slice(0, MAX_STOPS);
  if (!stopIds.length) return response(400, { error: "stops required" }, 0);
  const forced = event.queryStringParameters?.fresh === "1";
  setForced(forced);
  await ensureFeeds(["trips"]);
  const body = realtimeFor(stopIds);
  // Fresh data: cache 5 s. Nothing fresh (BKK down): cache briefly so a burst of clients doesn't hammer the Lambda either
  const age = Date.now() - feeds.trips.fetchedAt;
  return response(200, body, forced ? 1 : body.at == null || age > MAX_AGE_MS ? 3 : 5);
};
