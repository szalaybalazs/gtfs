import zlib from "node:zlib";
import { GetObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { logEvent } from "../common/log.ts";
import { buildWalkGraph, decodeWalkGraph, encodeWalkGraph, type WalkGraph } from "../common/walks.ts";

// The walking graph for the walks file (common/walks.ts), kept in S3 at osm/walk-graph.br (~4 MB) and rebuilt from BBBike's
// Budapest extract (~60 MB, updated weekly there) when it is older than MAX_AGE_DAYS. Downloading the extract at every
// import (up to 5 a day) would be unkind to BBBike for streets that hardly change. A failure never stops the import: the
// stored graph is used however old, and without one the schedule is published without walks (clients estimate them).
// The graph also keeps OpenStreetMap's metro entrances (common/exits.ts). One stored before that (version 1) is rebuilt at
// the next import whatever its age, and serves without them if that fails (the exits are BKK's alone then).
// `rebuild` (REBUILD_WALK_GRAPH=1 scripts/run-import.sh) fetches a new extract now, e.g. after mapping an entrance.

const KEY = "osm/walk-graph.br";
const EXTRACT = "https://download.bbbike.org/osm/bbbike/Budapest/Budapest.osm.pbf";
const MAX_AGE_DAYS = 30;

export async function walkGraph(s3: S3Client, bucket: string, opts: { rebuild?: boolean } = {}): Promise<WalkGraph | null> {
  let stored: { graph: WalkGraph; ageDays: number } | null = null;
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: KEY }));
    const body = Buffer.from(await res.Body!.transformToByteArray());
    stored = { graph: decodeWalkGraph(zlib.brotliDecompressSync(body)), ageDays: (Date.now() - (res.LastModified?.getTime() ?? 0)) / 86_400_000 };
    if (stored.ageDays < MAX_AGE_DAYS && stored.graph.entrances && !opts.rebuild) return stored.graph;
  } catch (err: any) {
    if (err?.name !== "NoSuchKey") logEvent("WalkGraphReadFailed", { error: String(err) });
  }
  try {
    const t0 = Date.now();
    const res = await fetch(EXTRACT, { signal: AbortSignal.timeout(300_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const pbf = new Uint8Array(await res.arrayBuffer());
    const graph = buildWalkGraph(pbf);
    const body = zlib.brotliCompressSync(encodeWalkGraph(graph), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } });
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: KEY, Body: body, ContentType: "application/octet-stream" }));
    logEvent("WalkGraphBuilt", { extractBytes: pbf.length, graphBytes: body.length, nodes: graph.lat7.length, ways: graph.wayOff.length - 1, entrances: graph.entrances?.length ?? 0, seconds: (Date.now() - t0) / 1000 });
    return graph;
  } catch (err) {
    logEvent("WalkGraphBuildFailed", { error: String(err), usingStoredDaysOld: stored ? Math.round(stored.ageDays) : null });
    return stored?.graph ?? null;
  }
}
