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
 * Rail feeds (MÁV, GYSEV, Gyermekvasút) add every train as its own route with no short name and a long name like
 * "Sz 30129" or "IC 989 ARRABONA". Label those by train type instead of showing a number per train.
 */
export const trainLabel = (r: { route_short_name?: unknown; agency_id?: unknown; route_long_name?: unknown }): string | null => {
  if (r.route_short_name) return String(r.route_short_name);
  if (r.agency_id === "1743") return "GyV"; // Gyermekvasút (Children's Railway)
  const type = String(r.route_long_name ?? "").split(" ")[0];
  return type || null;
};
