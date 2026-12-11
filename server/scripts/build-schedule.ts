// Builds the offline schedule from a local timetable.sqlite and prints sizes; uploads nothing.
// Usage: node scripts/build-schedule.ts [path/to/timetable.sqlite]     (SCHEDULE_PACKS=bkk,rail builds only those)
// WALK_GRAPH=path: also the walks file, from an OSM extract (.osm.pbf) or a stored walking graph (jobs/walkGraph.ts)
import { publishSchedule } from "../src/jobs/publishSchedule.ts";
import { PACKS } from "../src/common/schedule.ts";
import { readFileSync } from "node:fs";
import { openLocalDb } from "./local-db.ts";
import { buildWalkGraph, decodeWalkGraph } from "../src/common/walks.ts";

const graphPath = process.env.WALK_GRAPH;
const walkGraph = graphPath ? (graphPath.endsWith(".pbf") ? buildWalkGraph(readFileSync(graphPath)) : decodeWalkGraph(readFileSync(graphPath))) : null;
const { db } = openLocalDb(process.argv[2], { stopTables: true });
const only = process.env.SCHEDULE_PACKS?.split(",");
// The publisher logs one JSON line per event: not wanted here
const log = console.log;
console.log = () => {};
const { summary } = await publishSchedule({ s3: undefined, bucket: "", db, packs: only ? PACKS.filter((p) => only.includes(p.name)) : undefined, feed: "local", dryRun: true, walkGraph });
console.log = log;
const KB = (n: unknown) => `${(Number(n) / 1024).toFixed(0)} KB`;
for (const [name, p] of Object.entries(summary.packs as Record<string, any>))
  console.log(`${name}: ${KB(p.bytes)} brotli (${KB(p.rawBytes)} unpacked), ${p.routes} routes with trips of ${p.routeRows} rows, ${p.trips} trips, ${p.stops} stops (${p.coveredStops} fully covered), ${p.services} service-day sets, longest trip ends ${(p.maxSeconds / 3600).toFixed(1)} h`);
console.log(`packs together ${KB(summary.totalBytes)} brotli; ${summary.trips} trips, days ${summary.firstDay} to ${summary.lastDay}, ${summary.seconds} s`);
console.log(`stations ${KB(summary.stationsBytes)}, lines ${KB(summary.linesBytes)}, regional lines ${KB(summary.regionalLinesBytes)} brotli`);
if (summary.walks) console.log(`walks ${KB(summary.walksBytes)} brotli: ${JSON.stringify(summary.walks)}`);
