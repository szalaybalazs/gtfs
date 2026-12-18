// Builds the offline schedule from a local timetable.sqlite and prints sizes; uploads nothing.
// Usage: node scripts/build-schedule.ts [path/to/timetable.sqlite]     (SCHEDULE_PACKS=bkk,rail builds only those)
// WALK_GRAPH=path: also the walks file, from an OSM extract (.osm.pbf) or a stored walking graph (jobs/walkGraph.ts)
// OSM_ENTRANCES=path: OpenStreetMap's metro entrances from an Overpass answer, for a graph stored without them (scripts/walk-graph.ts)
import { publishSchedule } from "../src/jobs/publishSchedule.ts";
import { PACKS } from "../src/common/schedule.ts";
import { openLocalDb } from "./local-db.ts";
import { localWalkGraph } from "./walk-graph.ts";

const graph = localWalkGraph();
const { db } = openLocalDb(process.argv[2], { stopTables: true });
const only = process.env.SCHEDULE_PACKS?.split(",");
// The publisher logs one JSON line per event: not wanted here
const log = console.log;
console.log = () => {};
const { summary } = await publishSchedule({ s3: undefined, bucket: "", db, packs: only ? PACKS.filter((p) => only.includes(p.name)) : undefined, feed: "local", dryRun: true, ...graph });
console.log = log;
const KB = (n: unknown) => `${(Number(n) / 1024).toFixed(0)} KB`;
for (const [name, p] of Object.entries(summary.packs as Record<string, any>))
  console.log(`${name}: ${KB(p.bytes)} brotli (${KB(p.rawBytes)} unpacked), ${p.routes} routes with trips of ${p.routeRows} rows, ${p.trips} trips, ${p.stops} stops (${p.coveredStops} fully covered), ${p.services} service-day sets, longest trip ends ${(p.maxSeconds / 3600).toFixed(1)} h`);
console.log(`packs together ${KB(summary.totalBytes)} brotli; ${summary.trips} trips, days ${summary.firstDay} to ${summary.lastDay}, ${summary.seconds} s`);
console.log(`stations ${KB(summary.stationsBytes)}, lines ${KB(summary.linesBytes)}, regional lines ${KB(summary.regionalLinesBytes)}, routes list ${KB(summary.routesBytes as number)} (${summary.routesLines} lines) brotli`);
if (summary.walks) console.log(`walks ${KB(summary.walksBytes)} brotli: ${JSON.stringify(summary.walks)}`);
if (summary.exits) {
  const { osm, ...counts } = summary.exits as Record<string, any>;
  console.log(`exits ${summary.exitsBytes} bytes brotli (${counts.rawBytes} JSON): ${JSON.stringify(counts)}`);
  console.log(osm ? `  OpenStreetMap's entrances: ${JSON.stringify(osm)}` : "  no OpenStreetMap entrances (a walking graph stored before they were kept, or none): BKK's alone");
}
