import { routeTypeName } from "../constants.ts";
import { routeColors, routeVariantIndex, trainLabel } from "./routeVariants.ts";
import { buildStations, STATION_STOPS_SQL, type StopRow } from "./stations.ts";

// The stops snapshot the apps keep: every stop group with its stops, positions, directions and lines (all operators).
// Built once per import and published with the offline schedule (schedule/stations/<hash>.br, see docs/schedule-format.md).
// Deterministic on purpose (stable query order, no version or time inside), so its key changes only when its content does.

export type All = (sql: string, ...params: unknown[]) => any[];

/**
 * The import's helper tables the snapshot reads: lines per stop, and the three most frequent directions per stop (non-final
 * stops only). `temp` creates them as TEMP tables (a read-only local database, scripts/build-schedule.ts).
 */
export const stopTablesSql = (temp = false) => {
  const t = temp ? "TEMP " : "";
  const p = temp ? "temp." : "";
  return `
  DROP TABLE IF EXISTS ${p}stop_routes;
  CREATE ${t}TABLE stop_routes AS
    SELECT DISTINCT st.stop_id AS stop_id, t.route_id AS route_id
    FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id;
  CREATE INDEX IF NOT EXISTS ${p}idx_stop_routes_stop ON stop_routes (stop_id);
  DROP TABLE IF EXISTS ${p}stop_headsigns;
  CREATE ${t}TABLE stop_headsigns AS
  SELECT stop_id, trip_headsign AS headsign, n FROM (
    SELECT st.stop_id, t.trip_headsign, COUNT(*) AS n,
           ROW_NUMBER() OVER (PARTITION BY st.stop_id ORDER BY COUNT(*) DESC, t.trip_headsign) AS rk
    FROM stop_times st
    JOIN trips t ON t.trip_id = st.trip_id
    JOIN (SELECT trip_id, MAX(stop_sequence) AS last_seq FROM stop_times GROUP BY trip_id) l ON l.trip_id = st.trip_id
    WHERE t.trip_headsign IS NOT NULL AND st.stop_sequence < l.last_seq
    GROUP BY st.stop_id, t.trip_headsign
  ) WHERE rk <= 3;
  CREATE INDEX IF NOT EXISTS ${p}idx_stop_headsigns_stop ON stop_headsigns (stop_id);
`;
};

/** "Hűvösvölgy [Elsőajtós]" -> "Hűvösvölgy" */
const cleanHeadsign = (h: string) => h.replace(/\s*\[Elsőajtós\]/i, "").trim();

/**
 * Shape (v3): { v, routes: [[routeId, shortName, color, textColor, type]], headsigns: [text…],
 *   stations: [[stationId, name, lat, lon, [route index…], [[stopId, code, dLat, dLon, [headsign index…], [route index…], name?]…]]] }.
 * A stop's own `name` is the feed's ("Fővám tér M"), there only when it isn't the station's: what the API calls the stop on a
 * line's or a trip's page (T-59).
 * routeId is the public (line) id; lines collapse to one badge per (agency, label, colour). Stop positions are offsets from
 * the station in 1e-5° (about 1 m). Without the import's stop_routes table, no lines (hasRoutes false).
 */
export const buildStopsSnapshot = (all: All) => {
  const has = (name: string) => all("SELECT 1 FROM sqlite_master WHERE name = ? UNION ALL SELECT 1 FROM sqlite_temp_master WHERE name = ?", name, name).length > 0;
  const hasRoutes = has("stop_routes");
  const routeList = all("SELECT * FROM routes ORDER BY route_id");
  const { canonical } = routeVariantIndex(routeList);
  const routeRows = new Map<string, any>(routeList.map((r) => [String(r.route_id), r]));
  const stopRoutes = new Map<string, string[]>();
  if (hasRoutes)
    for (const r of all("SELECT stop_id, route_id FROM stop_routes ORDER BY stop_id, route_id")) {
      const list = stopRoutes.get(r.stop_id);
      if (list) list.push(String(r.route_id));
      else stopRoutes.set(r.stop_id, [String(r.route_id)]);
    }
  const headsigns = new Map<string, string[]>();
  if (has("stop_headsigns"))
    for (const r of all("SELECT stop_id, headsign FROM stop_headsigns ORDER BY stop_id, n DESC, headsign")) {
      const h = cleanHeadsign(r.headsign);
      const list = headsigns.get(r.stop_id);
      if (!list) headsigns.set(r.stop_id, [h]);
      else if (!list.includes(h)) list.push(h);
    }
  const stops = new Map<string, any>();
  for (const s of all("SELECT stop_id, stop_code, stop_name, stop_lat, stop_lon FROM stops")) stops.set(s.stop_id, s);

  const routes: (string | null)[][] = [];
  const routeIndex = new Map<string, number>();
  const indexOf = (r: any) => {
    const id = canonical.get(String(r.route_id)) ?? String(r.route_id);
    let i = routeIndex.get(id);
    if (i === undefined) {
      i = routes.length;
      routeIndex.set(id, i);
      const c = routeColors(r);
      routes.push([id, trainLabel(r), c.color, c.textColor, routeTypeName(r.route_type) ?? null]);
    }
    return i;
  };
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  // Distinct lines serving any of these stops, in the feed's sort order, one badge per (agency, label, colour)
  const linesAt = (stopIds: string[]) => {
    const ids = new Set<string>();
    for (const sid of stopIds) for (const rid of stopRoutes.get(sid) ?? []) ids.add(rid);
    const seen = new Set<string>();
    return [...ids]
      .map((rid) => routeRows.get(rid))
      .filter(Boolean)
      .sort((a, b) => (a.route_sort_order ?? 1e9) - (b.route_sort_order ?? 1e9))
      .filter((r) => {
        const key = `${r.agency_id}|${trainLabel(r)}|${r.route_color}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(indexOf);
  };
  const headsignTable: string[] = [];
  const headsignIndex = new Map<string, number>();
  const headsignRef = (h: string) => {
    let i = headsignIndex.get(h);
    if (i === undefined) {
      i = headsignTable.length;
      headsignIndex.set(h, i);
      headsignTable.push(h);
    }
    return i;
  };
  const stations = buildStations(all(STATION_STOPS_SQL) as StopRow[]).map((st) => [
    st.stationId,
    st.name,
    round(st.lat),
    round(st.lon),
    linesAt(st.stopIds),
    st.stopIds.map((sid) => {
      const s = stops.get(sid);
      return [
        sid,
        s?.stop_code ?? null,
        s ? Math.round((s.stop_lat - st.lat) * 1e5) : null,
        s ? Math.round((s.stop_lon - st.lon) * 1e5) : null,
        (headsigns.get(sid) ?? []).map(headsignRef),
        linesAt([sid]),
        ...(s?.stop_name && s.stop_name !== st.name ? [s.stop_name] : []),
      ];
    }),
  ]);
  return { hasRoutes, doc: { v: 3, routes, headsigns: headsignTable, stations } };
};
