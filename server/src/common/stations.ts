// Stop groups ("stations"), shared by the API (src/stations.ts) and the stops snapshot built at import (stopsSnapshot.ts).

const CLUSTER_RADIUS_M = 400;

export type Station = {
  stationId: string;
  name: string;
  lat: number;
  lon: number;
  stopIds: string[];
};


/** "Budapest, Széll Kálmán tér M (Csaba utca)" -> "Széll Kálmán tér" */
export function normaliseName(name: string) {
  return name
    .replace(/^Budapest,\s*/i, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s+(M\+H|M|H|HÉV)$/u, "")
    .trim();
}

export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number) {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.sqrt(h));
}

export type StopRow = { stop_id: string; stop_name: string | null; stop_lat: number; stop_lon: number };

/** The stops to group, in a stable order (the clustering depends on it) */
export const STATION_STOPS_SQL =
  "SELECT stop_id, stop_name, stop_lat, stop_lon FROM stops WHERE stop_lat IS NOT NULL AND (location_type IS NULL OR location_type = 0 OR location_type = '') ORDER BY stop_id";

/**
 * The BKK feed has no parent_station, so stops are grouped by normalised name, then split into clusters of stops within
 * CLUSTER_RADIUS_M of each other (the same street name can exist in several districts). A station's id is its lowest
 * stop_id, so it stays stable as long as that stop exists. Sorted by name.
 */
export function buildStations(rows: StopRow[]): Station[] {
  const byName = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = normaliseName(row.stop_name ?? row.stop_id).toLocaleLowerCase("hu");
    const list = byName.get(key);
    if (list) list.push(row);
    else byName.set(key, [row]);
  }

  const stations: Station[] = [];
  for (const group of byName.values()) {
    const clusters: (typeof rows)[] = [];
    for (const row of group) {
      // A stop can be near several clusters: it joins them into one, so the grouping doesn't depend on the order
      const near = clusters.filter((c) =>
        c.some((s) => distanceM(s.stop_lat, s.stop_lon, row.stop_lat, row.stop_lon) <= CLUSTER_RADIUS_M)
      );
      if (near.length === 0) clusters.push([row]);
      else {
        const [first, ...rest] = near;
        first.push(row, ...rest.flat());
        for (const c of rest) clusters.splice(clusters.indexOf(c), 1);
      }
    }
    for (const cluster of clusters) {
      const ids = cluster.map((s) => s.stop_id).sort();
      // Display name: the shortest normalised spelling in the cluster
      const name = cluster
        .map((s) => normaliseName(s.stop_name ?? s.stop_id))
        .sort((a, b) => a.length - b.length)[0];
      stations.push({
        stationId: ids[0],
        name,
        lat: cluster.reduce((sum, s) => sum + s.stop_lat, 0) / cluster.length,
        lon: cluster.reduce((sum, s) => sum + s.stop_lon, 0) / cluster.length,
        stopIds: ids,
      });
    }
  }
  stations.sort((a, b) => a.name.localeCompare(b.name, "hu"));
  return stations;
}
