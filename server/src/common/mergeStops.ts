import { distanceM } from "./stations.ts";

/**
 * Where a Volán bus calls at a BKK bus stop the feeds have two stops, often on the very same point: BKK's, with the code, the
 * accessibility and live times, and Volán's, with another spelling of the name. On the map one covered the other.
 * The rule: a Volán stop within MERGE_M of a BKK bus stop is that stop (the closest one). The import moves its calls there and
 * drops it, so everything built afterwards knows one stop. Farther apart they stay two (a terminal's bays, the other side of
 * the road). BKK's is kept for what it knows, not for its place: both are about equally well placed.
 */
export const MERGE_M = 6;

type Db = { all: (sql: string, ...p: any[]) => any[]; run: (sql: string, ...p: any[]) => void };
type Stop = { id: string; name: string; lat: number; lon: number };
export type StopMerge = { from: Stop; to: Stop; metres: number };

export function findStopMerges(all: Db["all"]): StopMerge[] {
  const stops = all(`SELECT stop_id AS id, stop_name AS name, stop_lat AS lat, stop_lon AS lon FROM stops
                     WHERE stop_lat IS NOT NULL AND (location_type IS NULL OR location_type IN (0, '')) ORDER BY stop_id`) as Stop[];
  const volan = stops.filter((s) => s.id.startsWith("hkir")), others = stops.filter((s) => !s.id.startsWith("hkir"));
  // Not a railway's, tram's or metro's stop: those are other places. (One where nothing calls is just a pin.)
  const onlyOthers = (id: string) => {
    const types = all(`SELECT DISTINCT r.agency_id AS agency, r.route_type AS type FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id
                       JOIN routes r ON r.route_id = t.route_id WHERE st.stop_id = ?`, id);
    return types.length > 0 && !types.some((t) => t.agency === "BKK" && [3, 11, 800].includes(t.type));
  };
  const merges: StopMerge[] = [];
  for (const from of volan) {
    const near = others
      .filter((s) => Math.abs(s.lat - from.lat) < 0.0001 && Math.abs(s.lon - from.lon) < 0.0001)
      .map((to) => ({ from, to, metres: distanceM(from.lat, from.lon, to.lat, to.lon) }))
      .filter((m) => m.metres <= MERGE_M && !onlyOthers(m.to.id))
      .sort((a, b) => a.metres - b.metres);
    if (near[0]) merges.push(near[0]);
  }
  return merges;
}

/** Before anything is derived from stop_times (stop_routes, the packs). */
export function mergeStops(db: Db): StopMerge[] {
  const merges = findStopMerges(db.all);
  for (const { from, to } of merges) {
    db.run("UPDATE stop_times SET stop_id = ? WHERE stop_id = ?", to.id, from.id);
    db.run("DELETE FROM stops WHERE stop_id = ?", from.id);
  }
  return merges;
}
