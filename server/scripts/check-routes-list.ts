// The stored files against the API, on the local timetable.sqlite (T-30, T-59): every row of the offline Routes list
// (schedule/routes) must be what the `routes` query answers for that line (name, colours, kind, long name, description, and
// the marks where the file has them), in the same order; and every stop of the stops snapshot must carry the name the API
// gives it on a line's or a trip's page. Run from server/:  npx tsx scripts/check-routes-list.ts [sqlite]   (~10 s)
import { connection, openLocal } from "../src/db.ts";
import { resolvers } from "../src/resolvers.ts";
import { prepareLocalCalendar } from "../src/common/calendar.ts";
import { buildRoutesList } from "../src/common/routesList.ts";
import { buildStopsSnapshot } from "../src/common/stopsSnapshot.ts";
import { openLocalDb } from "./local-db.ts";

const file = process.argv[2] ?? "./timetable.sqlite";
globalThis.fetch = (async () => {
  throw new Error("offline");
}) as any;
const { db } = openLocalDb(file);
openLocal(file);
prepareLocalCalendar(connection());

const FLAGS = ["lowFloor", "circular", "demandResponsive", "frontDoor", "replacement"];
const list = buildRoutesList(db.all).routes as any[][];
const api: any[] = (await (resolvers.Query as any).routes(null, { limit: 1000, page: 0 })).data;
let wrong = 0;
const say = (text: string) => (wrong++ < 20 ? console.log(text) : undefined);
const row = (r: any) => [r.routeId, r.shortName ?? null, r.color ?? null, r.textColor ?? null, r.type ?? null, r.longName || null, r.desc || null].join("|");
const stored = new Map(list.map((r) => [r[0], r]));
for (const [i, a] of api.entries()) {
  const s = list[i];
  if (!s || s.slice(0, 7).join("|") !== row(a)) say(`row ${i}: API ${row(a)}  file ${s?.slice(0, 7).join("|")}`);
  else if (s[7] != null) {
    const marks = (resolvers.Route as any).flags(a);
    const bits = FLAGS.reduce((n, k, j) => n | (marks[k] ? 1 << j : 0), 0);
    if (bits !== s[7]) say(`marks of ${a.routeId}: API ${bits}  file ${s[7]}`);
  }
}
const extra = list.slice(api.length);
const hev = db.all("SELECT route_id FROM routes WHERE agency_id = 'HEV'").map((r) => String(r.route_id));
for (const r of extra) if (!hev.includes(r[0])) say(`only in the file, and not a HÉV line: ${r[0]}`);
if (new Set(list.map((r) => r[0])).size !== list.length) say("a line twice in the file");

const names = new Map(db.all("SELECT stop_id, stop_name FROM stops").map((s) => [s.stop_id, s.stop_name]));
let stops = 0, own = 0;
for (const [, name, , , , platforms] of buildStopsSnapshot(db.all).doc.stations as any[])
  for (const p of platforms) {
    stops++;
    if (p[6]) own++;
    if ((p[6] ?? name) !== names.get(p[0])) say(`stop ${p[0]}: API "${names.get(p[0])}"  snapshot "${p[6] ?? name}"`);
  }
console.log(`${api.length} lines of the API, ${list.length} in the file (${extra.length} HÉV), marks ${list[0]?.[7] == null ? "not in this database" : "compared"}; ${stops} stops, ${own} with a name of their own (${stored.size ? "" : "no "}rows)`);
console.log(wrong ? `${wrong} differences` : "identical");
process.exit(wrong ? 1 : 0);
