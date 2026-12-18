import { routeTypeName } from "../constants.ts";
import { lineIndex, trainLabel } from "./routeVariants.ts";

// The lines of the Routes page, shared by the API's `routes` query (src/resolvers.ts) and the offline file the publisher
// writes (schedule/routes/<hash>.br, docs/schedule-format.md): one list, so the stored one can't differ from the live one.

export type All = (sql: string, ...params: unknown[]) => any[];

const BUDAPEST = "s.stop_lat BETWEEN 47.35 AND 47.62 AND s.stop_lon BETWEEN 18.92 AND 19.33";
const TRAIN_COLOR = "1C4281";

/** BKK's routes in the feed's order (variants of a line included: the caller keeps the line's own row) */
export const bkkRouteRows = (all: All, agency = "BKK"): any[] => all("SELECT * FROM routes WHERE agency_id = ? ORDER BY route_sort_order", agency);

/**
 * Budapest's suburban trains (MÁV's named lines: S50, G43, Z72 ...; one route per train, so one row per name), the Volán
 * lines with a stop in Budapest, and the Children's Railway (no line name in the feed, its routes are "Sz 30129" ...: one
 * line, "GyV"). Long-distance trains have no line name and are left out. Rows as the feed has them, names and colours set.
 */
export const regionalRouteRows = (all: All): any[] => {
  const trains = all(
    `SELECT * FROM routes WHERE route_id IN (SELECT MIN(route_id) FROM routes WHERE agency_id = '198'
     AND route_short_name GLOB '[A-Z]*' GROUP BY route_short_name)`
  );
  const buses = all(
    `SELECT * FROM routes WHERE route_id IN (SELECT MIN(r.route_id) FROM routes r WHERE r.agency_id = 'hkir_V' AND EXISTS (
       SELECT 1 FROM trips t JOIN stop_times st ON st.trip_id = t.trip_id JOIN stops s ON s.stop_id = st.stop_id
       WHERE t.route_id = r.route_id AND ${BUDAPEST}) GROUP BY r.route_short_name)`
  );
  const gyv = all(`SELECT * FROM routes WHERE route_id = (SELECT MIN(route_id) FROM routes WHERE agency_id = '1743')`)[0];
  const train = (r: any) => ({ ...r, route_color: r.route_color || TRAIN_COLOR, route_text_color: r.route_text_color || "FFFFFF" });
  return [...(gyv ? [train({ ...gyv, route_short_name: "GyV", route_long_name: "Gyermekvasút" })] : []), ...trains.map(train), ...buses];
};

/** A line's marks from its variants' rows of the import's `route_flags`, as the API's `Route.flags` */
export const lineFlags = (routeId: string, rows: any[]) => {
  const any = (k: string) => rows.some((r) => !!r[k]);
  return {
    lowFloor: rows.length > 0 && rows.every((r) => !!r.low_floor),
    circular: any("circular"),
    demandResponsive: any("demand"),
    frontDoor: any("front_door"),
    replacement: /^(VP|MP)/i.test(routeId),
  };
};
const FLAG_BITS = ["lowFloor", "circular", "demandResponsive", "frontDoor", "replacement"] as const;

/**
 * The offline file: `{v: 1, routes: [[lineId, shortName, color, textColor, type, longName, desc, flags]]}`, the rows of the
 * API's `routes` query in its order, then the HÉV's (the API leaves them out, the packs have them). `flags`: bit 0 low
 * floor, 1 circular, 2 on demand, 3 front door, 4 replacement; null without the import's `route_flags` table. Deterministic.
 */
export const buildRoutesList = (all: All) => {
  const { canonical, variants } = lineIndex(all("SELECT * FROM routes ORDER BY route_id"));
  const lineOf = (id: string) => canonical.get(id) ?? id;
  const hasFlags = all("SELECT 1 FROM sqlite_master WHERE name = 'route_flags' UNION ALL SELECT 1 FROM sqlite_temp_master WHERE name = 'route_flags'").length > 0;
  const flagRows = new Map<string, any>(hasFlags ? all("SELECT * FROM route_flags").map((r) => [String(r.route_id), r]) : []);
  const own = (rows: any[]) => rows.filter((r) => lineOf(String(r.route_id)) === String(r.route_id));
  const seen = new Set<string>();
  const routes = [...own(bkkRouteRows(all)), ...regionalRouteRows(all), ...own(bkkRouteRows(all, "HEV"))].flatMap((r) => {
    const id = lineOf(String(r.route_id));
    if (seen.has(id)) return [];
    seen.add(id);
    const marks = lineFlags(String(r.route_id), (variants.get(id) ?? [id]).map((v) => flagRows.get(v)).filter(Boolean));
    const bits = hasFlags ? FLAG_BITS.reduce((n, k, i) => n | (marks[k] ? 1 << i : 0), 0) : null;
    return [[id, trainLabel(r), r.route_color ?? null, r.route_text_color ?? null, routeTypeName(r.route_type) ?? null, r.route_long_name || null, r.route_desc || null, bits]];
  });
  return { v: 1, routes };
};
