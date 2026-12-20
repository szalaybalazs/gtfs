/**
 * BKK sometimes publishes a temporary variant of a line (a shortened 61 during works) as a separate route with the same
 * name, type and colour. Those are one line: the lowest route_id (numeric order) is the public id ("line id"), and every
 * query that takes a route expands it back to all variants. Per-train rail routes have no short name and are left alone.
 * Shared by the GraphQL resolvers and the offline schedule's route table, so both group routes the same way.
 */
export type RouteRow = { route_id: unknown; agency_id?: unknown; route_type?: unknown; route_short_name?: unknown; route_color?: unknown };
export type VariantIndex = { canonical: Map<string, string>; variants: Map<string, string[]> };

export const routeVariantIndex = (rows: RouteRow[]): VariantIndex => {
  const groups = new Map<string, string[]>();
  for (const r of rows) {
    if (r.agency_id !== "BKK" || r.route_short_name == null || r.route_short_name === "") continue;
    const key = `${r.agency_id}|${r.route_type}|${r.route_short_name}|${r.route_color ?? ""}`;
    const list = groups.get(key) ?? [];
    list.push(String(r.route_id));
    groups.set(key, list);
  }
  const canonical = new Map<string, string>();
  const variants = new Map<string, string[]>();
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    ids.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const id of ids) canonical.set(id, ids[0]);
    variants.set(ids[0], ids);
  }
  return { canonical, variants };
};

/**
 * MÁV and Volán publish one route per train / run: all runs of a name (S10, 701 ...) are variants of one line, the lowest
 * id (plain string order) is its public one. GYSEV's trains and the towns' local Volán networks are left alone.
 */
export const regionalVariantIndex = (rows: RouteRow[]): VariantIndex => {
  const byName = new Map<string, string[]>();
  for (const r of rows) {
    const name = r.agency_id === "1743" ? "GyV" : r.route_short_name;
    if (r.agency_id !== "1743" && !((r.agency_id === "198" || r.agency_id === "hkir_V") && typeof name === "string" && /^[A-Za-z0-9]/.test(name))) continue;
    const key = `${r.agency_id}|${name}`;
    const list = byName.get(key);
    if (list) list.push(String(r.route_id));
    else byName.set(key, [String(r.route_id)]);
  }
  const canonical = new Map<string, string>();
  const variants = new Map<string, string[]>();
  for (const ids of byName.values()) {
    ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    variants.set(ids[0], ids);
    for (const id of ids) canonical.set(id, ids[0]);
  }
  return { canonical, variants };
};

/**
 * Every route's public line id, as the API gives it: BKK's variants first, then the regional grouping. Takes every row of
 * `routes`. The resolvers and the offline schedule's route rows both go through this.
 */
export const lineIndex = (rows: RouteRow[]): VariantIndex => {
  const bkk = routeVariantIndex(rows);
  const regional = regionalVariantIndex(rows);
  return { canonical: new Map([...regional.canonical, ...bkk.canonical]), variants: new Map([...regional.variants, ...bkk.variants]) };
};

const RAIL_AGENCIES = new Set(["198", "134", "1743"]);
const TRAIN_COLOR = "1C4281";

/**
 * A route's colours as every client shows them: a train the feed gives no colour (all of the Gyermekvasút's, most of MÁV's
 * long-distance ones) is train blue with white text, on the Routes page, in the packs, in the stops snapshot and in the API alike.
 */
export const routeColors = (r: { agency_id?: unknown; route_color?: unknown; route_text_color?: unknown }): { color: string | null; textColor: string | null } =>
  RAIL_AGENCIES.has(String(r.agency_id))
    ? { color: String(r.route_color || TRAIN_COLOR), textColor: String(r.route_text_color || "FFFFFF") }
    : { color: (r.route_color as string) ?? null, textColor: (r.route_text_color as string) ?? null };

/**
 * Rail feeds (MÁV, GYSEV, Gyermekvasút) add every train as its own route with no short name and a long name like
 * "Sz 30129" or "IC 989 ARRABONA". Label those by train type instead of showing a number per train.
 */
export const trainLabel = (r: { route_short_name?: unknown; agency_id?: unknown; route_long_name?: unknown }): string | null => {
  if (r.route_short_name) return String(r.route_short_name);
  if (r.agency_id === "1743") return "GyV"; // Gyermekvasút (Children's Railway)
  const type = String(r.route_long_name ?? "").split(" ")[0];
  return type || null;
};
