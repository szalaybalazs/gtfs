import { GraphQLDate, GraphQLDateTime, GraphQLTime } from "graphql-scalars";
import {
  BIKES_ALLOWED,
  LOCATION_TYPES,
  routeTypeName,
  WHEELCHAIR_BOARDING,
} from "./constants";
import { db, generation } from "./db";
import { ensureRealtime, vehicleModel } from "./realtime";
import { decodePath } from "./common/shapePath";
import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import { snakeToCamel } from "./common/camel";
import { distanceM, stationIndex, type Station } from "./stations";
import { buildRouteLines } from "./common/routeLines";
import { runDirections, type RunStop } from "./common/directions";
import { regionalVariantIndex, routeVariantIndex, trainLabel, type VariantIndex } from "./common/routeVariants";
import { tripHeadsign } from "./common/headsign";
import { score } from "./search";
import { getAlerts } from "./alerts";

// A trip that calls at a stop twice: the update's stop sequence says which call it is about (stu joined to st)
const SAME_CALL = `(stu.stop_sequence IS NULL OR stu.stop_sequence = st.stop_sequence OR NOT EXISTS (
  SELECT 1 FROM stop_times v WHERE v.trip_id = st.trip_id AND v.stop_id = st.stop_id AND v.stop_sequence != st.stop_sequence))`;

dayjs.extend(utc);
dayjs.extend(timezone);

const TIMEZONE = "Europe/Budapest";

// GTFS times are measured from "noon minus 12h" on the service day, so they
// stay correct across DST changes and can exceed 24:00:00 for trips running
// past midnight.
const gtfsTime = (date: string, time: string, delaySeconds?: number | null) => {
  const [h, m, s] = time.split(":").map(Number);
  return dayjs
    .tz(`${date} 12:00`, TIMEZONE)
    .subtract(12, "hour")
    .add(h * 3600 + m * 60 + s + (delaySeconds ?? 0), "second")
    .toDate();
};


// BKK publishes absolute predicted times rather than delays, so derive the
// delay from whichever one the feed provides
const realtime = (
  date: string,
  time: string,
  delay: number | null,
  timestamp: string | null
) => {
  const scheduled = gtfsTime(date, time);
  if (timestamp) {
    const predicted = new Date(Number(timestamp) * 1000);
    return {
      at: predicted,
      delay: Math.round((predicted.getTime() - scheduled.getTime()) / 1000),
    };
  }
  return { at: gtfsTime(date, time, delay), delay };
};

const today = () => dayjs().tz(TIMEZONE);

/** One badge per (agency, label, colour): collapses per-train rail "routes". */
const uniqueRoutes = (routes: any[]) => {
  const seen = new Set<string>();
  return routes.filter((r) => {
    const key = `${r.agency_id}|${r.shortName}|${r.color}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const formatRoute = (r: any) => {
  return {
    ...r,
    // Variants of one line (e.g. a temporarily shortened 61) share one public ID
    routeId: canonicalRoute(r.route_id),
    shortName: trainLabel(r),
    longName: r.route_long_name,
    desc: r.route_desc,
    type: routeTypeName(r.route_type),
    url: r.route_url,
    color: r.route_color,
    textColor: r.route_text_color,
  };
};

/** Budapest's suburban trains (MÁV's named lines: S50, G43, Z72 ...; one route per train, so one entry per name) and the
 *  Volán lines with a stop in Budapest. Long-distance trains have no line name and are left out. */
const BUDAPEST = "s.stop_lat BETWEEN 47.35 AND 47.62 AND s.stop_lon BETWEEN 18.92 AND 19.33";
function regionalLines(): any[] {
  return memo("regionalLines", () => {
    const trains = db
      .query(
        `SELECT * FROM routes WHERE route_id IN (SELECT MIN(route_id) FROM routes WHERE agency_id = '198'
         AND route_short_name GLOB '[A-Z]*' GROUP BY route_short_name)`
      )
      .all() as any[];
    const buses = db
      .query(
        `SELECT * FROM routes WHERE route_id IN (SELECT MIN(r.route_id) FROM routes r WHERE r.agency_id = 'hkir_V' AND EXISTS (
           SELECT 1 FROM trips t JOIN stop_times st ON st.trip_id = t.trip_id JOIN stops s ON s.stop_id = st.stop_id
           WHERE t.route_id = r.route_id AND ${BUDAPEST}) GROUP BY r.route_short_name)`
      )
      .all() as any[];
    // The Children's Railway has no line name in the feed (its routes are "Sz 30129" ...): one line, "GyV"
    const gyv = db.query(`SELECT * FROM routes WHERE route_id = (SELECT MIN(route_id) FROM routes WHERE agency_id = '1743')`).get() as any;
    return [
      ...(gyv ? [{ ...formatRoute({ ...gyv, route_short_name: "GyV", route_long_name: "Gyermekvasút" }), color: gyv.route_color || "1C4281", textColor: gyv.route_text_color || "FFFFFF" }] : []),
      ...trains.map((r) => ({ ...formatRoute(r), color: r.route_color || "1C4281", textColor: r.route_text_color || "FFFFFF" })),
      ...buses.map(formatRoute),
    ];
  });
}

const formatStopTime = (st: any) => {
  return {
    ...st,
    arrivalTime: st.arrival_time,
    departureTime: st.departure_time,
    stopSequence: st.stop_sequence,
    pickupType: st.pickup_type,
    dropOffType: st.drop_off_type,
    shapeDistTraveled: st.shape_dist_traveled,
  };
};

const formatTrip = (t: any) => {
  const trip = {
    ...t,
    serviceId: t.service_id,
    tripId: t.trip_id,
    headsign: cleanHeadsign(headsignOf(t)),
    directionId: t.direction_id,
    blockId: t.block_id,
    shapeId: t.shape_id,
  };

  if (t.arrival_time) {
    trip.stopTimes = [formatStopTime(t)];
  }

  return trip;
};

const formatStop = (s: any) => {
  return {
    ...s,
    stopId: s.stop_id,
    code: s.stop_code,
    name: s.stop_name,
    desc: s.stop_desc,
    lat: s.stop_lat,
    lon: s.stop_lon,
    zoneId: s.zone_id,
    url: s.stop_url,
    locationType: LOCATION_TYPES[s.location_type || 0],
    parentStation: s.parent_station,
    timezone: s.stop_timezone,
    wheelchairBoarding: s.wheelchair_boarding,
  };
};

const formatAgency = (a: any) => {
  return {
    ...a,
    agencyId: a.agency_id,
    name: a.agency_name,
    url: a.agency_url,
    timezone: a.agency_timezone,
    lang: a.agency_lang,
    phone: a.agency_phone,
    fareUrl: a.agency_fare_url,
  };
};

const formatVehiclePosition = (vp: any) => {
  return {
    ...vp,
    id: vp.id,
    bearing: vp.bearing,
    latitude: vp.latitude,
    longitude: vp.longitude,
    speed: vp.speed,
    currentStopSequence: vp.current_stop_sequence,
    // e.g. "Mercedes-Benz Citaro C2G", from BKK's realtime extension
    vehicleModel: vehicleModel(vp.vehicle_id),
    trip: vp.trip_id,
    tripStartDate: vp.trip_start_date,
    tripStartTime: vp.trip_start_time,
    congestationLevel: vp.congestation_level,
    occupancyStatus: vp.occupancy_status,
    occupationPercentage: vp.occupation_percentage,
    vehicleId: vp.vehicle_id,
    vehicleLabel: vp.vehicle_label,
    vehicleLicensePlate: vp.vehicle_license_plate,
    // Stored as the GTFS-RT enum (WHEELCHAIR_ACCESSIBLE / WHEELCHAIR_INACCESSIBLE / NO_VALUE / UNKNOWN, or its
    // number 2 / 3 / 0 / 1); the schema field is a Boolean, so map it (null when not known)
    vehicleWheelchairAccessible: wheelchairBool(vp.vehicle_wheelchair_accessible),
    timestamp: vp.timestamp,
    createdTimestamp: vp.created_timestamp,
    expirationTimestamp: vp.expiration_timestamp,
  };
};
const stopsByIds = (ids: string[]) =>
  ids.length === 0
    ? []
    : db
        .query(`SELECT * FROM stops WHERE stop_id IN (${ids.map(() => "?").join(", ")})`)
        .all(...ids)
        .map(formatStop);

/**
 * Per-timetable memo for static lookups (a stop's lines, its directions).
 * Cleared whenever a new timetable is loaded.
 */
const memoCache = new Map<string, unknown>();
let memoGeneration = -1;
function memo<T>(key: string, compute: () => T): T {
  if (memoGeneration !== generation) {
    memoCache.clear();
    memoGeneration = generation;
  }
  // Bounded: drop everything rather than grow without limit on a long-lived Lambda
  if (memoCache.size > 200_000) memoCache.clear();
  if (!memoCache.has(key)) memoCache.set(key, compute());
  return memoCache.get(key) as T;
}

/** Variants of one line share its public id (see common/routeVariants.ts, also used for the offline schedule's route table) */
const variantIndex = (): VariantIndex =>
  memo("routeVariants", () =>
    routeVariantIndex(
      db
        .query("SELECT route_id, agency_id, route_type, route_short_name, route_color FROM routes WHERE agency_id = 'BKK' AND route_short_name IS NOT NULL AND route_short_name != ''")
        .all() as any[]
    )
  );
const wheelchairBool = (v: unknown): boolean | null =>
  v === true || v === 2 || v === "2" || v === "WHEELCHAIR_ACCESSIBLE"
    ? true
    : v === false || v === 3 || v === "3" || v === "WHEELCHAIR_INACCESSIBLE"
      ? false
      : null;

const routeIdSet = (): Set<string> => memo("routeIds", () => new Set((db.query("SELECT route_id FROM routes").all() as any[]).map((r) => String(r.route_id))));
/** MÁV and Volán publish one route per train / run: all runs of a name (S10, 701 ...) are variants of one line, the lowest id is its public one */
const regionalIndex = (): VariantIndex =>
  memo("regionalVariants", () =>
    regionalVariantIndex(db.query("SELECT route_id, agency_id, route_short_name FROM routes WHERE agency_id IN ('198', 'hkir_V', '1743')").all() as any[])
  );
const canonicalRoute = (id: string): string => variantIndex().canonical.get(String(id)) ?? regionalIndex().canonical.get(String(id)) ?? id;
/** Every route_id behind a (canonical or variant) ID */
const routeVariants = (id: string): string[] => {
  const c = canonicalRoute(id);
  return variantIndex().variants.get(c) ?? regionalIndex().variants.get(c) ?? [id];
};
const expandRoutes = (ids: string[]): string[] => [...new Set(ids.flatMap(routeVariants))];

/**
 * Trips that exist only in the realtime feed (not in the static `trips`): their stops and times come from the trip updates
 * alone, so they are not reachable through stop_times. Returned in the same shape as a scheduled departure row.
 */
const liveOnlyDepartures = (stopIds: string[], routeIds: string[] | undefined, arrivals: boolean, from: number, to: number) => {
  const marks = stopIds.map(() => "?").join(", ");
  const routeFilter = routeIds?.length ? `AND u.route_id IN (${routeIds.map(() => "?").join(", ")})` : "";
  const rows = db
    .query(
      `
        SELECT u.*,
          (SELECT MAX(m.stop_sequence) FROM stop_time_updates m WHERE m.trip_id = u.trip_id
             AND (m.schedule_relationship IS NULL OR m.schedule_relationship != 'SKIPPED')) AS last_seq,
          (SELECT s.stop_name FROM stop_time_updates m JOIN stops s ON s.stop_id = m.stop_id
             WHERE m.trip_id = u.trip_id AND (m.schedule_relationship IS NULL OR m.schedule_relationship != 'SKIPPED')
             ORDER BY m.stop_sequence DESC LIMIT 1) AS last_stop_name
        FROM stop_time_updates u
        WHERE u.stop_id IN (${marks}) ${routeFilter}
          AND u.trip_id NOT IN (SELECT trip_id FROM trips)
          AND (u.departure_timestamp IS NOT NULL OR u.arrival_timestamp IS NOT NULL)
          AND (u.schedule_relationship IS NULL OR u.schedule_relationship != 'SKIPPED')
      `
    )
    .all(...stopIds, ...(routeIds ?? [])) as any[];
  const out: any[] = [];
  for (const u of rows) {
    if (!u.route_id || !routeIdSet().has(String(u.route_id))) continue;
    const terminates = u.stop_sequence != null && u.stop_sequence === u.last_seq;
    if (terminates && !arrivals) continue;
    const dep = Number(u.departure_timestamp ?? u.arrival_timestamp) * 1000;
    const arr = Number(u.arrival_timestamp ?? u.departure_timestamp) * 1000;
    if (dep < from || dep > to) continue;
    const startDate = u.trip_start_date ? String(u.trip_start_date).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") : dayjs(dep).tz(TIMEZONE).format("YYYY-MM-DD");
    out.push({
      r: {
        trip_id: u.trip_id, date: startDate, stop_id: u.stop_id, route_id: String(u.route_id), trip_headsign: u.last_stop_name,
        stop_headsign: null, pickup_type: 0, stop_sequence: u.stop_sequence ?? 0, terminates,
        wheelchair_accessible: 0, bikes_allowed: 0,
        arrival_delay: u.arrival_delay, departure_delay: u.departure_delay,
        arrival_timestamp: u.arrival_timestamp, departure_timestamp: u.departure_timestamp,
      },
      arrival: { at: new Date(arr), delay: u.arrival_delay ?? null },
      departure: { at: new Date(dep), delay: u.departure_delay ?? null },
    });
  }
  return out;
};

/**
 * A trip the static timetable doesn't have (an "added" run): its stops and times come from the realtime trip update alone.
 * Null when the feed has nothing for it either.
 */
const liveOnlyTrip = (id: string) => {
  const rows = db
    .query(
      `SELECT u.*, s.* FROM stop_time_updates u JOIN stops s ON s.stop_id = u.stop_id
       WHERE u.trip_id = ? AND (u.schedule_relationship IS NULL OR u.schedule_relationship != 'SKIPPED')
         AND (u.departure_timestamp IS NOT NULL OR u.arrival_timestamp IS NOT NULL)
       ORDER BY u.stop_sequence`
    )
    .all(id) as any[];
  if (rows.length === 0) return null;
  const at = (ts: string | null, other: string | null) => new Date(Number(ts ?? other) * 1000);
  const first = rows[0];
  const date = first.trip_start_date
    ? String(first.trip_start_date).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3")
    : dayjs(at(first.departure_timestamp, first.arrival_timestamp)).tz(TIMEZONE).format("YYYY-MM-DD");
  const route: any = first.route_id ? db.query("SELECT * FROM routes WHERE route_id = ?").get(String(first.route_id)) : null;
  const vehicle: any = db.query("SELECT * FROM vehicle_positions WHERE trip_id = ? LIMIT 1").get(id);
  return {
    tripId: id,
    serviceDate: date,
    headsign: rows[rows.length - 1].stop_name,
    directionId: first.direction_id ?? null,
    shapeId: null,
    route: route ? formatRoute(route) : null,
    vehicle: vehicle ? formatVehiclePosition(vehicle) : null,
    stops: rows.map((r: any) => ({
      stop: formatStop(r),
      stopSequence: r.stop_sequence,
      arrival: at(r.arrival_timestamp, r.departure_timestamp),
      departure: at(r.departure_timestamp, r.arrival_timestamp),
      arrivalDelay: r.arrival_delay ?? null,
      departureDelay: r.departure_delay ?? null,
      realtime: true,
    })),
  };
};

const placeholders = (ids: unknown[]) => ids.map(() => "?").join(", ");

/** The variant running the most trips today (falls back to the canonical one) */
const activeVariant = (id: string): string => {
  const ids = routeVariants(id);
  if (ids.length === 1) return ids[0];
  return memo(`activeVariant:${ids[0]}:${today().format("YYYYMMDD")}`, () => {
    const row = db
      .query(
        `SELECT t.route_id, COUNT(*) AS n FROM trips t
         JOIN calendar_dates cd ON cd.service_id = t.service_id
         WHERE t.route_id IN (${placeholders(ids)}) AND cd.date = ? AND cd.exception_type = 1
         GROUP BY t.route_id ORDER BY n DESC LIMIT 1`
      )
      .get(...ids, today().format("YYYYMMDD")) as any;
    if (row?.route_id) return row.route_id;
    // No service today: the variant with the most trips overall
    const any = db
      .query(`SELECT route_id, COUNT(*) AS n FROM trips WHERE route_id IN (${placeholders(ids)}) GROUP BY route_id ORDER BY n DESC LIMIT 1`)
      .get(...ids) as any;
    return any?.route_id ?? ids[0];
  });
};


/**
 * A train or Volán line's two directions. Its runs have no direction_id and not all go the full way (Z30 runs to Martonvásár
 * or on to Székesfehérvár), so a headsign is not a direction: `runDirections` places each run, and a direction is headed by
 * the farthest end stops its runs have ("Martonvásár / Székesfehérvár"). `headsigns` has all of them, for matching departures.
 */
function regionalDirections(variants: string[]) {
  const rows = db
    .query(
      `SELECT st.trip_id, t.trip_headsign, s.stop_id, s.stop_name, s.stop_lat, s.stop_lon
       FROM trips t JOIN stop_times st ON st.trip_id = t.trip_id JOIN stops s ON s.stop_id = st.stop_id
       WHERE t.route_id IN (${placeholders(variants)}) ORDER BY st.trip_id, st.stop_sequence`
    )
    .all(...variants) as any[];
  const lastName = new Map<string, string | null>();
  const byTrip = new Map<string, { tripId: string; headsign: string | null; stops: RunStop[] }>();
  for (const r of rows) {
    let run = byTrip.get(r.trip_id);
    if (!run) byTrip.set(r.trip_id, (run = { tripId: r.trip_id, headsign: r.trip_headsign ?? null, stops: [] }));
    run.stops.push({ id: String(r.stop_id), name: r.stop_name ?? String(r.stop_id), lat: r.stop_lat, lon: r.stop_lon });
    // The rows come in running order: at the end this is the trip's last stop (the headsign where the feed has none)
    lastName.set(r.trip_id, r.stop_name ?? null);
  }
  for (const run of byTrip.values()) run.headsign = cleanHeadsign(tripHeadsign(run.headsign, () => lastName.get(run.tripId))) ?? null;
  const runs = [...byTrip.values()].filter((r) => r.stops.length > 1);
  const { reference, directions } = runDirections(runs);
  if (!reference) return [];
  // How far along the reference a stop is: that of the nearest stop on it
  const along = (s: RunStop) => {
    let at = 0, min = Infinity;
    reference.stops.forEach((q, i) => {
      const d = ((q.lon - s.lon) * 0.68) ** 2 + (q.lat - s.lat) ** 2;
      if (d < min) { min = d; at = i; }
    });
    return at;
  };
  return [0, 1].flatMap((directionId) => {
    const g = runs.filter((_, i) => directions[i] === directionId);
    if (!g.length) return [];
    // End stops, farthest along the direction first, then by how many runs go there
    const heads = new Map<string, { n: number; reach: number }>();
    for (const r of g) {
      if (!r.headsign) continue;
      const h = heads.get(r.headsign);
      if (h) h.n++;
      else heads.set(r.headsign, { n: 1, reach: along(r.stops[r.stops.length - 1]) * (directionId === 0 ? 1 : -1) });
    }
    const headsigns = [...heads.entries()].sort((a, b) => b[1].reach - a[1].reach || b[1].n - a[1].n).map(([n]) => n);
    // The stops of the longest run that way
    const trip = g.reduce((a, b) => (b.stops.length > a.stops.length ? b : a));
    const stops = db
      .query("SELECT s.* FROM stop_times st JOIN stops s ON s.stop_id = st.stop_id WHERE st.trip_id = ? ORDER BY st.stop_sequence")
      .all(trip.tripId)
      .map(formatStop);
    return [{ directionId, headsign: headsigns.slice(0, 3).join(" / "), headsigns, stops }];
  });
}

/** Legend markers per route_id, from the import's route_flags table (empty if it predates it) */
const routeFlagsIndex = (): Map<string, any> =>
  memo("routeFlags", () => {
    try {
      return new Map((db.query("SELECT * FROM route_flags").all() as any[]).map((r) => [String(r.route_id), r]));
    } catch {
      return new Map();
    }
  });

/** "Hűvösvölgy [Elsőajtós]" -> "Hűvösvölgy": the marker becomes a flag, not part of the name */
const FRONT_DOOR = /\s*\[Elsőajtós\]/i;
const cleanHeadsign = (h: string | null | undefined) => (h ? h.replace(FRONT_DOOR, "").trim() : h);
/** The name of the last stop of a trip of the timetable */
const lastStopName = (tripId: string) =>
  memo(`lastStopName:${tripId}`, () => {
    const row: any = db
      .query("SELECT s.stop_name FROM stop_times st JOIN stops s ON s.stop_id = st.stop_id WHERE st.trip_id = ? ORDER BY st.stop_sequence DESC LIMIT 1")
      .get(tripId);
    return (row?.stop_name as string | null | undefined) ?? null;
  });
/** A trip row's headsign, the last stop's name where the feed has none (the rule the offline packs use: common/headsign.ts); not cleaned */
const headsignOf = (t: { trip_id: string; trip_headsign?: string | null }) => tripHeadsign(t.trip_headsign, () => lastStopName(t.trip_id));


/**
 * Every BKK line's path (one per direction), from the nightly import's
 * route_lines table. Older timetable files without it fall back to building
 * the lines here, once per timetable.
 */
const allRouteLines = (): { type: string; feature: any }[] =>
  memo("routeLines", () => {
    try {
      return (db.query("SELECT type, feature FROM route_lines").all() as any[]).map((r) => ({ type: r.type, feature: JSON.parse(r.feature) }));
    } catch {
      return buildRouteLines((sql, ...params) => db.query(sql).all(...(params as any[])) as any[]);
    }
  });

/**
 * Distinct routes serving any of the stops, from the import's stop_routes table (no stop_times read). In the feed's sort
 * order; lines that have none (trains, Volán) come after, in the order the stops snapshot gives them (stopsSnapshot.ts
 * `linesAt`: stop by stop, by route id), so the API and the apps' own stop data agree.
 */
const routesAtStops = (ids: string[]): any[] => {
  if (ids.length === 0) return [];
  const rows = db
    .query(
      `
        SELECT sr.stop_id AS at_stop, r.*
        FROM stop_routes sr JOIN routes r ON r.route_id = sr.route_id
        WHERE sr.stop_id IN (${ids.map(() => "?").join(", ")})
        ORDER BY sr.route_id
      `
    )
    .all(...ids) as any[];
  const seen = new Set<string>();
  const routes: any[] = [];
  for (const id of ids)
    for (const { at_stop, ...r } of rows)
      if (at_stop === id && !seen.has(r.route_id)) (seen.add(r.route_id), routes.push(r));
  // (a stable sort: ties stay as they are)
  routes.sort((x, y) => (x.route_sort_order ?? 1e9) - (y.route_sort_order ?? 1e9));
  return uniqueRoutes(routes.map(formatRoute));
};

/** Whether the timetable file has a table (the import's helper tables: an older file lacks the newer ones) */
const hasTable = (name: string): boolean =>
  memo(`table:${name}`, () => !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/** A shape's points as [lon, lat]: packed by the import (common/shapePath.ts); a file from before that has a row per point */
const shapePoints = (shapeId: string | null | undefined): number[][] => {
  if (!shapeId) return [];
  if (hasTable("shape_paths")) {
    const row = db.query("SELECT points FROM shape_paths WHERE shape_id = ?").get(shapeId) as { points: Uint8Array } | undefined;
    return row ? decodePath(row.points) : [];
  }
  return db
    .query("SELECT shape_pt_lon, shape_pt_lat FROM shapes WHERE shape_id = ? ORDER BY shape_pt_sequence")
    .all(shapeId)
    .map((r: any) => [r.shape_pt_lon, r.shape_pt_lat]);
};

/**
 * A stop about halfway between `fromSequence` and the end of the trip, so a
 * departure reads "via ▶ destination". Null when the trip ends within 2 stops.
 */
const viaStop = (tripId: string, fromSequence: number): string | null => {
  const rest = db
    .query(
      `
        SELECT s.stop_name
        FROM stop_times st JOIN stops s ON s.stop_id = st.stop_id
        WHERE st.trip_id = ? AND st.stop_sequence > ?
        ORDER BY st.stop_sequence
      `
    )
    .all(tripId, fromSequence) as { stop_name: string | null }[];
  if (rest.length < 3) return null;
  return rest[Math.floor((rest.length - 1) / 2)].stop_name;
};

/** How far `atLeast` looks for departures (the clients' engines use the same) */
const LOOK_AHEAD_HOURS = 36;

/**
 * How many service days back a trip can still be running: international trains pass 48:00 (none 72:00). The offline schedule
 * takes it from its longest trip (`maxSeconds`); the parity check fails if this is ever too small.
 */
export const LOOK_BACK_DAYS = 2;

/** Departures (schedule with the realtime feed merged in) within `hours` of `start`; arguments already clamped and expanded */
function departuresWithin(
  { stopIds, routeIds, limit, hours, arrivals, perLine, start }:
  { stopIds: string[]; routeIds?: string[]; limit: number; hours: number; arrivals: boolean; perLine?: number; start: number }
) {
  const from = start - 60_000;
  const to = start + hours * 3_600_000;
  // Service days that can have departures in [from, to]: from LOOK_BACK_DAYS before (trips still on
  // their way after midnight) to the day of `to`
  const dates: string[] = [];
  const last = dayjs(to).tz(TIMEZONE).format("YYYY-MM-DD");
  for (let i = -LOOK_BACK_DAYS; ; i++) {
    const d = dayjs(from).tz(TIMEZONE).add(i, "day").format("YYYY-MM-DD");
    dates.push(d);
    if (d >= last) break;
  }
  // Filter by scheduled time in SQL (per service day, in GTFS seconds), padded
  // 90 min early / 5 min late so delayed realtime departures still qualify (a bus 40 min late is still to come)
  const windows = dates.map((d) => {
    const base = gtfsTime(d, "00:00:00").getTime();
    return [d, Math.floor((from - 90 * 60_000 - base) / 1000), Math.ceil((to + 5 * 60_000 - base) / 1000)];
  });
  const placeholders = stopIds.map(() => "?").join(", ");
  const routeMarks = routeIds?.map(() => "?").join(", ");
  // The line the realtime feed says the vehicle runs as counts too
  const routeFilter = routeIds?.length ? `AND (t.route_id IN (${routeMarks}) OR stu.route_id IN (${routeMarks}))` : "";
  const rows = db
    .query(
      `
        WITH d(date, lo, hi) AS (VALUES ${windows.map(() => "(?, ?, ?)").join(", ")}),
        active AS (
          SELECT d.date AS date, d.lo, d.hi, cd.service_id
          FROM d
          JOIN calendar_dates cd
            ON cd.date = REPLACE(d.date, '-', '') AND cd.exception_type = 1
        )
        SELECT st.*, t.trip_headsign, t.route_id, t.wheelchair_accessible,
          NOT EXISTS (SELECT 1 FROM stop_times n WHERE n.trip_id = st.trip_id AND n.stop_sequence > st.stop_sequence) AS terminates,
          t.bikes_allowed, active.date,
          stu.arrival_delay, stu.departure_delay,
          stu.arrival_timestamp, stu.departure_timestamp,
          stu.route_id AS live_route_id
        FROM stop_times st
        JOIN trips t ON t.trip_id = st.trip_id
        JOIN active ON active.service_id = t.service_id
        LEFT JOIN stop_time_updates stu
          ON stu.trip_id = st.trip_id
          AND stu.stop_id = st.stop_id
          AND (stu.trip_start_date IS NULL OR stu.trip_start_date = REPLACE(active.date, '-', ''))
          AND ${SAME_CALL}
        WHERE st.stop_id IN (${placeholders})
          ${routeFilter}
          -- A cancelled trip (marker row without a stop) and a stop the trip skips don't depart
          AND NOT EXISTS (
            SELECT 1 FROM stop_time_updates c
            WHERE c.trip_id = st.trip_id AND c.stop_id IS NULL AND c.schedule_relationship = 'CANCELED'
              AND (c.trip_start_date IS NULL OR c.trip_start_date = REPLACE(active.date, '-', ''))
          )
          AND (stu.schedule_relationship IS NULL OR stu.schedule_relationship != 'SKIPPED')
          -- st.departure_timestamp: GTFS seconds of the scheduled departure
          AND (st.departure_timestamp IS NULL OR st.departure_timestamp BETWEEN active.lo AND active.hi)
          -- Not the last stop (nothing departs from a trip's terminus), unless arrivals were asked for
          AND (? OR EXISTS (
            SELECT 1 FROM stop_times n
            WHERE n.trip_id = st.trip_id AND n.stop_sequence > st.stop_sequence
          ))
      `
    )
    .all(...windows.flat(), ...stopIds, ...(routeIds ?? []), ...(routeIds ?? []), arrivals ? 1 : 0);

  const routes = new Map<string, any>();
  const routeById = (id: string) => {
    if (!routes.has(id))
      routes.set(id, formatRoute(db.query("SELECT * FROM routes WHERE route_id = ?").get(id)));
    return routes.get(id);
  };

  return rows
    .map((r: any) => {
      const arrival = realtime(r.date, r.arrival_time, r.arrival_delay, r.arrival_timestamp);
      const departure = realtime(r.date, r.departure_time, r.departure_delay, r.departure_timestamp);
      // From here on the headsign is the one shown (the per-line filter below keys on it, as the clients' engines do)
      r.trip_headsign = headsignOf(r);
      return { r, arrival, departure };
    })
    .filter(({ departure }) => {
      const t = departure.at.getTime();
      return t >= from && t <= to;
    })
    // A live route the schedule doesn't have for this trip (a 4 or 6 tram running as 4-6) replaces the scheduled one
    .map((x: any) => {
      const live = x.r.live_route_id;
      if (live && live !== x.r.route_id) {
        const known = routeIdSet().has(String(live));
        if (known) x.r = { ...x.r, route_id: String(live) };
      }
      return x;
    })
    // The live reassignment may move a trip off the requested lines
    .filter((x: any) => !routeIds?.length || routeIds.includes(String(x.r.route_id)))
    // Trips only the realtime feed knows
    .concat(liveOnlyDepartures(stopIds, routeIds, arrivals, from, to) as any[])
    .sort((a, b) => a.departure.at.getTime() - b.departure.at.getTime())
    // Board mode: only the next few of each line + direction, so rare lines still show
    .filter(
      ((seen) => ({ r }: { r: any }) => {
        if (!perLine) return true;
        const key = `${canonicalRoute(r.route_id)}|${cleanHeadsign(r.trip_headsign)}`;
        const n = (seen.get(key) ?? 0) + 1;
        seen.set(key, n);
        return n <= perLine;
      })(new Map<string, number>())
    )
    .slice(0, limit)
    .map(({ r, arrival, departure }) => ({
      tripId: r.trip_id,
      serviceDate: r.date,
      stopId: r.stop_id,
      route: routeById(r.route_id),
      headsign: cleanHeadsign(r.trip_headsign),
      // Ends here: an arrival, not a departure (only returned with arrivals: true)
      terminates: !!r.terminates,
      frontDoor: FRONT_DOOR.test(r.stop_headsign ?? "") || FRONT_DOOR.test(r.trip_headsign ?? ""),
      onRequest: r.pickup_type === 2 || r.pickup_type === 3,
      stopSequence: r.stop_sequence,
      arrival: arrival.at,
      departure: departure.at,
      arrivalDelay: arrival.delay,
      departureDelay: departure.delay,
      realtime: r.arrival_timestamp != null || r.departure_timestamp != null || r.arrival_delay != null || r.departure_delay != null,
      wheelchairAccessible: WHEELCHAIR_BOARDING[r.wheelchair_accessible] ?? WHEELCHAIR_BOARDING[0],
      bikesAllowed: BIKES_ALLOWED[r.bikes_allowed] ?? BIKES_ALLOWED[0],
    }));
}

/** Page arguments within bounds: a public API, and SQLite reads a negative LIMIT as "no limit" (the apps ask for 1000 lines at most) */
const paging = ({ limit = 50, page = 0 }: { limit?: number; page?: number }) => ({
  limit: Math.min(Math.max(1, Math.floor(limit) || 50), 1000),
  page: Math.max(0, Math.floor(page) || 0),
});
/** "Nearby" is a few kilometres at most (the apps' widest setting is 5 km) */
const nearRadius = (radius: number) => Math.min(Math.max(0, Number(radius) || 0), 10_000);
/** A timetable is for a few days (the apps ask for three: the day, the one before for its trips after midnight, the next) */
const TIMETABLE_DAYS = 7;
type Box = { minLat: number; minLon: number; maxLat: number; maxLon: number };
/** Stops in a box: a city's worth at most (Budapest is 0.4° by 0.65°). A wider box is cut to this much around its middle. */
const MAX_BOX = { lat: 0.6, lon: 0.9 };
const cutBox = (b: Box): Box => {
  const side = (min: number, max: number, most: number) =>
    max - min > most ? [(min + max) / 2 - most / 2, (min + max) / 2 + most / 2] : [min, max];
  const [minLat, maxLat] = side(b.minLat, b.maxLat, MAX_BOX.lat);
  const [minLon, maxLon] = side(b.minLon, b.maxLon, MAX_BOX.lon);
  return { minLat, minLon, maxLat, maxLon };
};

export const resolvers = {
  Agency: {
    routes: async (parent: any) => {
      return db
        .query("SELECT * FROM routes WHERE agency_id = ?")
        .all(parent.agencyId)
        .map(formatRoute);
    },
  },
  Route: {
    // Any variant of the line counts (e.g. a temporary 61 that's front-door only)
    flags: (parent: any) => {
      const index = routeFlagsIndex();
      const rows = routeVariants(parent.route_id).map((id) => index.get(id)).filter(Boolean);
      const any = (k: string) => rows.some((r: any) => !!r[k]);
      return {
        lowFloor: rows.length > 0 && rows.every((r: any) => !!r.low_floor),
        circular: any("circular"),
        demandResponsive: any("demand"),
        frontDoor: any("front_door"),
        replacement: /^(VP|MP)/i.test(String(parent.route_id)),
      };
    },
    agency: async (parent: any) => {
      return formatAgency(
        db
          .query("SELECT * FROM agency WHERE agency_id = ?")
          .get(parent.agency_id)
      );
    },
    stops: async (parent: any) => {
      return db
        .query(
          `
            SELECT DISTINCT
                s.*
            FROM routes r
            JOIN trips t ON r.route_id = t.route_id
            JOIN stop_times st ON t.trip_id = st.trip_id
            JOIN stops s ON st.stop_id = s.stop_id
            WHERE 
                r.route_id = ?
            GROUP BY 
                s.stop_id, 
                s.stop_name
            ORDER BY 
                st.stop_sequence;
          `
        )
        .all(activeVariant(parent.route_id))
        .map(formatStop);
    },
    closestStop: async (parent: any, args: any) => {
      if (!args.lon || !args.lat) return null;
      const stops =
        parent.stops ||
        db
          .query(
            `
              SELECT DISTINCT
                  s.*
              FROM routes r
              JOIN trips t ON r.route_id = t.route_id
              JOIN stop_times st ON t.trip_id = st.trip_id
              JOIN stops s ON st.stop_id = s.stop_id
              WHERE 
                  r.route_id = ?
              GROUP BY 
                  s.stop_id, 
                  s.stop_name
              ORDER BY 
                  st.stop_sequence;
            `
          )
          .all(activeVariant(parent.route_id))
          .map(formatStop);

      const closestStop = stops.reduce((acc: any, stop: any) => {
        if (!acc) return stop;
        const distance = Math.sqrt(
          Math.pow(stop.lat - args.lat, 2) + Math.pow(stop.lon - args.lon, 2)
        );
        if (!acc.distance || distance < acc.distance) {
          return { ...stop, distance };
        }
        return acc;
      }, null);
      return closestStop;
    },
    directions: async (parent: any) => {
      // Every line but BKK's and the HÉV's: no direction_id in the feed (a line with nothing but one-stop runs goes on below)
      const agency = (db.query("SELECT agency_id FROM routes WHERE route_id = ?").get(parent.route_id) as any)?.agency_id;
      if (agency !== "BKK" && agency !== "HEV") {
        const regional = regionalDirections(routeVariants(parent.route_id));
        if (regional.length) return regional;
      }
      // BKK lines use the variant running today
      const variants = [activeVariant(parent.route_id)];
      const marks = placeholders(variants);
      // One entry per direction (at most two), headed by its most common headsign
      const dirs = db
        .query(
          `
          SELECT direction_id, trip_headsign, COUNT(*) AS n
          FROM trips
          WHERE route_id IN (${marks})
          GROUP BY direction_id, trip_headsign
          ORDER BY n DESC, direction_id, trip_headsign;
        `
        )
        .all(...variants) as any[];
      // Trips without a direction_id are told apart by headsign
      const seen = new Set<string | number>();
      const keyOf = (d: any) => d.direction_id ?? `h:${d.trip_headsign}`;
      const picked = dirs.filter((d) => (seen.has(keyOf(d)) ? false : (seen.add(keyOf(d)), true))).slice(0, 2);

      return picked.map((r: any) => {
        // The stops of one real trip (the one with the most stops of that headsign), in running order.
        // Of equals the first trip id, as the iOS app's own copy of this picks (ScheduleRoutes.swift).
        // (Merging every trip's stops and ordering by an arbitrary stop_sequence scrambled the order, so "the last stop" was wrong.)
        const tripOf = (d: any) =>
          db
            .query(
              `
            SELECT t.trip_id
            FROM trips t JOIN stop_times st ON st.trip_id = t.trip_id
            WHERE t.route_id IN (${marks}) AND t.direction_id IS ? AND t.trip_headsign IS ?
            GROUP BY t.trip_id
            ORDER BY COUNT(*) DESC, t.trip_id
            LIMIT 1;
          `
            )
            .get(...variants, d.direction_id, d.trip_headsign) as any;
        const trip = tripOf(r);
        // Where the feed has no headsign (a train that goes on abroad): that trip's last stop, as its departures say
        const shown = (d: any) =>
          cleanHeadsign(
            tripHeadsign(d.trip_headsign, () => {
              const t = d === r ? trip : tripOf(d);
              return t ? lastStopName(t.trip_id) : null;
            })
          );
        return {
          directionId: r.direction_id ?? picked.indexOf(r),
          headsign: shown(r) ?? "",
          headsigns: [...new Set(dirs.filter((d) => keyOf(d) === keyOf(r)).map(shown).filter(Boolean))],
          stops: trip
            ? db
                .query(
                  `
                  SELECT s.*
                  FROM stop_times st JOIN stops s ON s.stop_id = st.stop_id
                  WHERE st.trip_id = ?
                  ORDER BY st.stop_sequence;
                `
                )
                .all(trip.trip_id)
                .map(formatStop)
            : [],
        };
      });
    },
  },
  Stop: {
    station: (parent: any) => stationIndex().byStop.get(parent.stop_id) ?? null,
    // The import's stop_headsigns table: the three most frequent of the trips that go on from the stop
    headsigns: (parent: any) =>
      memo(`headsigns:${parent.stop_id}`, () =>
      db
        .query("SELECT headsign FROM stop_headsigns WHERE stop_id = ? ORDER BY n DESC, headsign")
        .all(parent.stop_id)
        .map((r: any) => cleanHeadsign(r.headsign))
        // "X" and "X [Elsőajtós]" are the same direction
        .filter((h: any, i: number, all: any[]) => all.indexOf(h) === i)),
    // Distinct lines only (was: every stop time at the stop), cached per timetable
    routes: (parent: any) => memo(`routes:${parent.stop_id}`, () => routesAtStops([parent.stop_id])),
  },
  VehiclePosition: {
    // Positions only carry a trip id; resolve it to the trip with its route,
    // so vehicles can be coloured and labelled by line
    // Static per timetable, so memoised: the map asks for ~1,300 of these every 15 s
    trip: (vp: any) =>
      !vp.trip_id && !vp.route_id
        ? null
        : memo(`vehicleTrip:${vp.trip_id}:${vp.route_id}`, () => {
            const t: any = vp.trip_id ? db.query("SELECT * FROM trips WHERE trip_id = ?").get(vp.trip_id) : null;
            // The feed's own line wins when the timetable knows it
            const live = vp.route_id && routeIdSet().has(String(vp.route_id)) ? String(vp.route_id) : null;
            const routeId = live ?? t?.route_id;
            const r = routeId ? db.query("SELECT * FROM routes WHERE route_id = ?").get(routeId) : null;
            // A trip the timetable doesn't have (a replacement service) still tells which line the vehicle runs
            if (!t) return r ? { tripId: vp.trip_id ?? "", serviceId: "", headsign: null, route: formatRoute(r) } : null;
            return { ...formatTrip(t), route: r ? formatRoute(r) : null };
          }),
    timestamp: (parent: any) => new Date(Number(`${parent.timestamp}000`)),
    createdTimestamp: (parent: any) =>
      new Date(Number(`${parent.created_timestamp}000`)),
    expirationTimestamp: (parent: any) =>
      new Date(Number(`${parent.expiration_timestamp}000`)),
  },
  Trip: {
    path: (parent: any) => ({ type: "LineString", coordinates: shapePoints(parent.shapeId) }),
  },
  Query: {
    agencies: async (
      _: any,
      args: { limit: number; page: number }
    ) => {
      const { limit, page } = paging(args);
      const agencies = db
        .query(
          "SELECT *, COUNT(*) OVER() AS total_count FROM agency LIMIT ? OFFSET ?"
        )
        .all(limit, page * limit)
        .map(formatAgency);
      return {
        data: agencies,
        total: agencies[0]?.total_count ?? 0,
        page,
        limit,
        pages: Math.ceil((agencies[0]?.total_count ?? 0) / limit),
      };
    },
    agency: async (_: any, { id }: { id: string }) => {
      const a = db.query("SELECT * FROM agency WHERE agency_id = ?").get(id);
      return a ? formatAgency(a) : null;
    },
    routes: async (
      _: any,
      args: { limit: number; page: number }
    ) => {
      const { limit, page } = paging(args);
      const rows = db
        .query(
          "SELECT *, COUNT(*) OVER() AS total_count FROM routes WHERE agency_id = 'BKK' ORDER BY route_sort_order LIMIT ? OFFSET ?"
        )
        .all(limit, page * limit) as any[];
      const total = rows[0]?.total_count ?? 0;
      // One entry per line: variants collapse into their canonical route (counts stay raw so paging is stable)
      const routes = rows.map(formatRoute).filter((r: any) => r.routeId === r.route_id);
      // After BKK's: the trains and Volán buses serving Budapest, one entry per line (the Lines page lists them all at once)
      if (page === 0) routes.push(...regionalLines());
      return {
        data: routes,
        total,
        page,
        limit,
        pages: Math.ceil(total / limit),
      };
    },

    route: async (_: any, { id }: { id: string }) => {
      const r = db.query("SELECT * FROM routes WHERE route_id = ?").get(canonicalRoute(id));
      return r ? formatRoute(r) : null;
    },

    stops: async (
      _: any,
      args: { limit: number; page: number }
    ) => {
      const { limit, page } = paging(args);
      const stops = db
        .query(
          "SELECT *, COUNT(*) OVER() AS total_count FROM stops LIMIT ? OFFSET ?"
        )
        .all(limit, page * limit)
        .map(formatStop);
      return {
        data: stops,
        total: stops[0]?.total_count ?? 0,
        page,
        limit,
        pages: Math.ceil((stops[0]?.total_count ?? 0) / limit),
      };
    },
    stopsByBbox: async (_: any, { bbox: asked }: { bbox: Box }) => {
      const bbox = cutBox(asked);
      const stops = db
        .query(
          `
            SELECT *
            FROM stops
            WHERE stop_lat >= ? AND stop_lat <= ? AND stop_lon >= ? AND stop_lon <= ?;
          `
        )
        .all(bbox.minLat, bbox.maxLat, bbox.minLon, bbox.maxLon)
        .map(formatStop);
      return stops;
    },
    stopsByRadius: async (
      _: any,
      { lat, lon, radius: asked }: { lat: number; lon: number; radius: number }
    ) => {
      const radius = nearRadius(asked);
      const stops = db
        .query(
          `
            SELECT
                stop_id,
                stop_name,
                stop_lat,
                stop_lon,
                distance
            FROM (
                SELECT
                    stop_id,
                    stop_name,
                    stop_lat,
                    stop_lon,
                    (
                        6371000 * 2 * ASIN(
                            SQRT(
                                POWER(SIN(((stop_lat - ?)*(3.141592653589793/180)) / 2), 2)
                                + COS(?*(3.141592653589793/180)) * COS(stop_lat*(3.141592653589793/180)) *
                                  POWER(SIN(((stop_lon - ?)*(3.141592653589793/180)) / 2), 2)
                            )
                        )
                    ) AS distance
                FROM stops
            )
            WHERE distance <= ?;
          `
        )
        .all(lat, lat, lon, radius)
        .map(formatStop);
      return stops;
    },

    stop: async (_: any, { id }: { id: string }) => {
      const st = db.query("SELECT * FROM stops WHERE stop_id = ?").get(id);
      return st ? formatStop(st) : null;
    },


    stations: (
      _: any,
      { search, ...args }: { limit: number; page: number; search?: string }
    ) => {
      const { limit, page } = paging(args);
      // Accent-insensitive, ranked: exact > prefix > word prefix > contains > fuzzy
      const all = search?.trim()
        ? stationIndex()
            .stations.map((st) => ({ st, s: score(search, st.name) }))
            .filter((x) => x.s > 0)
            .sort((a, b) => b.s - a.s || a.st.name.localeCompare(b.st.name, "hu"))
            .map((x) => x.st)
        : stationIndex().stations;
      return {
        page,
        total: all.length,
        pages: Math.ceil(all.length / limit),
        data: all.slice(page * limit, (page + 1) * limit),
      };
    },
    station: (_: any, { id }: { id: string }) => {
      const index = stationIndex();
      // Accept any member stop id too, so a platform id leads to its station
      return index.byId.get(id) ?? index.byStop.get(id) ?? null;
    },
    sharedStations: (
      _: any,
      { routeIds, lat, lon }: { routeIds: string[]; lat?: number | null; lon?: number | null }
    ) => {
      const lines = [...new Set(routeIds.slice(0, 12).map(canonicalRoute))];
      if (lines.length < 2) return [];
      const index = stationIndex();
      // Stop groups each line serves (any variant, any platform), cached per timetable
      const stationsOf = (id: string) =>
        memo(`routeStations:${id}`, () => {
          const ids = routeVariants(id);
          const rows = db
            .query(
              `SELECT DISTINCT st.stop_id FROM trips t JOIN stop_times st ON st.trip_id = t.trip_id
               WHERE t.route_id IN (${placeholders(ids)})`
            )
            .all(...ids) as { stop_id: string }[];
          return new Set(rows.map((r) => index.byStop.get(r.stop_id)?.stationId).filter(Boolean) as string[]);
        });
      const served = new Map<string, string[]>();
      for (const line of lines)
        for (const stationId of stationsOf(line)) served.set(stationId, [...(served.get(stationId) ?? []), line]);
      const routes = new Map(
        lines.map((id) => [id, db.query("SELECT * FROM routes WHERE route_id = ?").get(id)] as const)
      );
      return [...served.entries()]
        .filter(([, ids]) => ids.length >= 2)
        .map(([stationId, ids]) => {
          const station = index.byId.get(stationId)!;
          return {
            station,
            routes: ids.map((id) => routes.get(id)).filter(Boolean).map(formatRoute),
            distance: lat != null && lon != null ? distanceM(lat, lon, station.lat, station.lon) : null,
          };
        })
        .sort(
          (a, b) =>
            b.routes.length - a.routes.length ||
            (a.distance ?? 0) - (b.distance ?? 0) ||
            a.station.name.localeCompare(b.station.name, "hu")
        )
        .slice(0, 40);
    },
    stationsByRadius: (
      _: any,
      { lat, lon, radius }: { lat: number; lon: number; radius: number }
    ) =>
      stationIndex()
        .stations.map((s) => ({ s, d: distanceM(lat, lon, s.lat, s.lon) }))
        .filter(({ d }) => d <= nearRadius(radius))
        .sort((a, b) => a.d - b.d)
        .map(({ s }) => s),

    departures: async (
      _: any,
      {
        stopIds,
        routeIds,
        limit = 30,
        hours = 3,
        atLeast,
        after,
        arrivals = false,
        perLine,
      }: { stopIds: string[]; routeIds?: string[]; limit: number; hours: number; atLeast?: number; after?: Date; arrivals?: boolean; perLine?: number }
    ) => {
      // Client-controlled sizes are clamped so one request can't do unbounded work
      stopIds = stopIds.slice(0, 60);
      if (routeIds?.length) routeIds = expandRoutes(routeIds.slice(0, 60));
      limit = Math.min(Math.max(1, limit), perLine ? 400 : 200);
      if (perLine) perLine = Math.min(Math.max(1, perLine), 10);
      hours = Math.min(Math.max(1, hours), 6);
      const fill = Math.min(atLeast ?? 0, limit, 20);
      if (stopIds.length === 0) return [];
      await ensureRealtime(["trips"]);
      const start = after ? new Date(after).getTime() : Date.now();
      const q = { stopIds, routeIds, limit, hours, arrivals, perLine, start };
      const rows = departuresWithin(q);
      // Sparse service (a train a day, the last bus gone): the next ones, up to the end of tomorrow's morning
      return rows.length < fill ? departuresWithin({ ...q, limit: fill, hours: LOOK_AHEAD_HOURS }) : rows;
    },

    trip: async (_: any, { id, serviceDate }: { id: string; serviceDate?: string }) => {
      const trip: any = db.query("SELECT * FROM trips WHERE trip_id = ?").get(id);
      await ensureRealtime(["trips", "vehicles"]);
      if (!trip) return liveOnlyTrip(id);
      // Validate; without a date, a trip whose times run past midnight that
      // already started belongs to yesterday's service day
      let date = serviceDate && /^\d{4}-\d{2}-\d{2}$/.test(serviceDate) ? serviceDate : null;
      if (!date) {
        const first: any = db.query("SELECT departure_time FROM stop_times WHERE trip_id = ? ORDER BY stop_sequence LIMIT 1").get(id);
        const todayStr = today().format("YYYY-MM-DD");
        const yesterday = today().subtract(1, "day").format("YYYY-MM-DD");
        const startsToday = first ? gtfsTime(todayStr, first.departure_time).getTime() : 0;
        date = startsToday > Date.now() + 6 * 3_600_000 ? yesterday : todayStr;
      }
      const rows = db
        .query(
          `
            SELECT st.*, s.*,
              stu.arrival_delay, stu.departure_delay,
              stu.arrival_timestamp, stu.departure_timestamp
            FROM stop_times st
            JOIN stops s ON s.stop_id = st.stop_id
            LEFT JOIN stop_time_updates stu
              ON stu.trip_id = st.trip_id
              AND stu.stop_id = st.stop_id
              AND (stu.trip_start_date IS NULL OR stu.trip_start_date = REPLACE(?, '-', ''))
              AND ${SAME_CALL}
            WHERE st.trip_id = ?
            ORDER BY st.stop_sequence
          `
        )
        .all(date, id);
      const vehicle: any = db
        .query("SELECT * FROM vehicle_positions WHERE trip_id = ? LIMIT 1")
        .get(id);

      return {
        tripId: trip.trip_id,
        serviceDate: date,
        headsign: cleanHeadsign(headsignOf(trip)),
        directionId: trip.direction_id,
        shapeId: trip.shape_id,
        route: formatRoute(db.query("SELECT * FROM routes WHERE route_id = ?").get(trip.route_id)),
        vehicle: vehicle ? formatVehiclePosition(vehicle) : null,
        stops: rows.map((r: any) => {
          const arrival = realtime(date, r.arrival_time, r.arrival_delay, r.arrival_timestamp);
          const departure = realtime(date, r.departure_time, r.departure_delay, r.departure_timestamp);
          return {
            stop: formatStop(r),
            stopSequence: r.stop_sequence,
            arrival: arrival.at,
            departure: departure.at,
            arrivalDelay: arrival.delay,
            departureDelay: departure.delay,
            realtime: r.arrival_timestamp != null || r.departure_timestamp != null || r.arrival_delay != null || r.departure_delay != null,
          };
        }),
      };
    },
    alerts: async (
      _: any,
      { routeIds = [], stopIds = [], lang = "en" }: { routeIds?: string[]; stopIds?: string[]; lang?: string }
    ) => {
      const now = Date.now() / 1000;
      const routes = new Set(expandRoutes(routeIds ?? []));
      const stops = new Set(stopIds ?? []);
      const pick = (t: Record<string, string>) => t[lang] ?? t.en ?? t.hu ?? Object.values(t)[0] ?? "";
      return (await getAlerts())
        .filter((a) => !a.end || a.end > now)
        .filter((a) => (routes.size === 0 && stops.size === 0) || a.routeIds.some((r) => routes.has(r)) || a.stopIds.some((st) => stops.has(st)))
        .sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
        .map((a) => ({
          id: a.id,
          header: pick(a.header),
          description: pick(a.description) || null,
          url: a.url,
          start: a.start ? new Date(a.start * 1000) : null,
          end: a.end ? new Date(a.end * 1000) : null,
          updated: a.updated ? new Date(a.updated * 1000) : null,
          effect: a.effect,
          stopIds: a.stopIds,
          routes: uniqueRoutes(
            a.routeIds
              .map((id) => db.query("SELECT * FROM routes WHERE route_id = ?").get(id))
              .filter(Boolean)
              .map(formatRoute)
          ),
        }));
    },
    // Optional bbox: the map only asks for the visible area
    // (not cut to MAX_BOX: the whole feed is about 1,300 vehicles, and a map zoomed out shows them all)
    vehiclePositions: async (_: any, { bbox }: { bbox?: Box }) => {
      await ensureRealtime(["vehicles"]);
      if (bbox) {
        return db
          .query("SELECT * FROM vehicle_positions WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?")
          .all(bbox.minLat, bbox.maxLat, bbox.minLon, bbox.maxLon)
          .map(formatVehiclePosition);
      }
      return db
        .query("SELECT * FROM vehicle_positions")
        .all()
        .map(formatVehiclePosition);
    },
    routeLines: (_: any, { types }: { types?: string[] | null }) => {
      const want = new Set(types ?? []);
      const key = [...want].sort().join(",");
      return memo(`routeLinesJson:${key}`, () =>
        JSON.stringify({
          type: "FeatureCollection",
          features: allRouteLines()
            // Volán's network is big and comes from its own schedule file only
            .filter((l) => (want.size === 0 || want.has(l.type)) && l.feature.properties.kind !== "regional")
            // Vehicles carry the merged (canonical) line id, so the paths must too
            .map((l) => ({ ...l.feature, properties: { ...l.feature.properties, routeId: canonicalRoute(l.feature.properties.routeId) } })),
        })
      );
    },
    timetable: async (
      _: any,
      {
        stopId,
        routeId,
        range,
      }: { stopId: string; routeId: string; range?: { start: Date; end: Date } }
    ) => {
      const first = dayjs(range?.start).tz(TIMEZONE);
      const asked = range?.end ? dayjs(range.end).tz(TIMEZONE) : dayjs().tz(TIMEZONE).add(1, "day");
      const last = first.add(TIMETABLE_DAYS - 1, "day");
      const start = first.format("YYYY-MM-DD");
      const end = (asked.isAfter(last) ? last : asked).format("YYYY-MM-DD");
      await ensureRealtime(["trips"]);
      const res = db
        .query(
          `
            WITH RECURSIVE dates(date) AS (
              SELECT DATE(?)
              UNION ALL
              SELECT DATE(date, '+1 day')
              FROM dates
              WHERE date < DATE(?)
            ), 
            _dates AS (
              SELECT date AS original_date, strftime('%Y%m%d', date) AS date
              FROM dates
            ),
            _trips AS (
              SELECT original_date AS date, trips.*
              FROM _dates
              LEFT JOIN calendar_dates USING (date)
              LEFT JOIN trips USING (service_id)
              WHERE route_id IN (${placeholders(routeVariants(routeId))}) AND exception_type = 1
            )

            SELECT _trips.*, stop_times.*,
              stu.arrival_delay, stu.departure_delay,
              stu.arrival_timestamp, stu.departure_timestamp,
              stu.schedule_relationship
            FROM _trips
            LEFT JOIN stop_times USING (trip_id)
            LEFT JOIN stop_time_updates stu
              ON stu.trip_id = _trips.trip_id
              AND stu.stop_id = stop_times.stop_id
              AND (stu.trip_start_date IS NULL OR stu.trip_start_date = REPLACE(_trips.date, '-', ''))
            WHERE stop_times.stop_id = ?
            ORDER BY date, arrival_time;
          `
        )
        .all(start, end, ...routeVariants(routeId), stopId);

      const stops = res.map((s: any) => {
        const arrival = realtime(s.date, s.arrival_time, s.arrival_delay, s.arrival_timestamp);
        const departure = realtime(s.date, s.departure_time, s.departure_delay, s.departure_timestamp);
        return {
          ...s,
          arrival_delay: arrival.delay,
          departure_delay: departure.delay,
          // Only stop-level values the schema's enum knows about
          schedule_relationship: ["SCHEDULED", "NO_DATA"].includes(s.schedule_relationship)
            ? s.schedule_relationship
            : null,
          arrival: arrival.at,
          departure: departure.at,
        };
      });

      const nextIndex = stops.findIndex((s) => {
        return s.arrival.getTime() > Date.now();
      });
      return stops.map((s: any, index) => {
        return {
          ...snakeToCamel(s),
          serviceDate: s.date,
          headsign: cleanHeadsign(s.stop_headsign || headsignOf(s)),
          isNext: index === nextIndex,
          isPast: index < nextIndex,
          wheelchairAccessible:
            WHEELCHAIR_BOARDING[s.wheelchair_accessible] ??
            WHEELCHAIR_BOARDING[0],
          bikesAllowed: BIKES_ALLOWED[s.bikes_allowed] ?? BIKES_ALLOWED[0],
        };
      });
    },
  },

  Station: {
    stops: (station: Station) => stopsByIds(station.stopIds),
    routes: (station: Station) => memo(`stationRoutes:${station.stationId}`, () => routesAtStops(station.stopIds)),
  },
  Departure: {
    // Only computed when a client asks for it (it costs a query per departure)
    via: (d: any) => memo(`via:${d.tripId}:${d.stopSequence}`, () => viaStop(d.tripId, d.stopSequence)),
  },
  TripDetails: {
    path: (trip: any) => ({ type: "LineString", coordinates: shapePoints(trip.shapeId) }),
  },

  Date: GraphQLDate,
  Time: GraphQLTime,
  DateTime: GraphQLDateTime,
};
