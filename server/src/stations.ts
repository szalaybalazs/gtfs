import { db, generation } from "./db";

/**
 * Stop groups ("stations"). The BKK feed has no parent_station, so stops are
 * grouped by normalised name, then split into clusters of stops within
 * CLUSTER_RADIUS_M of each other (the same street name can exist in several
 * districts). A station's id is its lowest stop_id, so it stays stable as
 * long as that stop exists.
 */

import { buildStations, STATION_STOPS_SQL, type Station, type StopRow } from "./common/stations";

export { distanceM, normaliseName, type Station } from "./common/stations";

type Index = {
  generation: number;
  stations: Station[];
  byId: Map<string, Station>;
  byStop: Map<string, Station>;
};

let cache: Index | undefined;

function build(): Index {
  const stations = buildStations(db.query(STATION_STOPS_SQL).all() as StopRow[]);

  const byId = new Map(stations.map((s) => [s.stationId, s]));
  const byStop = new Map<string, Station>();
  for (const station of stations) for (const id of station.stopIds) byStop.set(id, station);
  return { generation, stations, byId, byStop };
}

/** Built once per loaded timetable, then reused. */
export function stationIndex(): Index {
  if (!cache || cache.generation !== generation) cache = build();
  return cache;
}
