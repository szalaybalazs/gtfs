import { createHash } from "node:crypto";
import zlib from "node:zlib";
import { GetObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { BUCKETS, FORMAT, buildSchedule, type Db } from "../common/schedule.ts";
import { buildStopsSnapshot } from "../common/stopsSnapshot.ts";
import { logEvent } from "../common/log.ts";
import { buildRouteLines } from "../common/routeLines.ts";
import { routeVariantIndex } from "../common/routeVariants.ts";

// Builds the offline schedule shards and publishes them to S3 under schedule/ (served by CloudFront at /schedule/…):
//   schedule/s/<hash>.br        route shards, immutable, content-addressed
//   schedule/stops/<hash>.br    stop dictionary (JSON array, index = number used in shards; append-only)
//   schedule/calendar/<hash>.br service number -> dates (JSON)
//   schedule/stations/<hash>.br stops snapshot: stop groups, stops, directions, lines (JSON, common/stopsSnapshot.ts)
//   schedule/lines/<hash>.br    line shapes for the map (GeoJSON, common/routeLines.ts): BKK, HÉV, trains
//   schedule/regional/<hash>.br the same for Volán buses (the whole country; clients load it when that layer is on)
//   schedule/routes/<hash>.br   route table: [rawId, lineId, shortName, type, color, textColor] per route (JSON)
//   schedule/manifest.json      what the current version is made of (short cache): clients fetch this, then only what changed
//   schedule/manifests/<version>.json   every manifest kept, to diff versions later
//   history/<time>.json, history/latest.json   one summary per import (what changed), the data to analyse update frequency
// Every shard is re-uploaded on each import, which also refreshes its age: the lifecycle rule expires old objects, and a
// shard that has not changed would otherwise expire while the manifest still points at it.

const brotli = (b: Buffer) =>
  zlib.brotliCompressSync(b, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 22,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: b.length,
    },
  });
const hashOf = (b: Buffer) => createHash("sha256").update(b).digest("hex").slice(0, 16);

type Manifest = {
  format: number;
  version: string;
  builtAt: string;
  feed: string;
  buckets: number;
  stops: { key: string; count: number };
  calendar: { key: string };
  routes: { key: string; count: number };
  stations: { key: string; bytes: number };
  lines: { key: string; bytes: number };
  regionalLines: { key: string; bytes: number };
  shards: Record<string, { key: string; bytes: number }>;
};

export type PublishResult = { manifest: Manifest; summary: Record<string, unknown> };

const getJson = async (s3: S3Client, Bucket: string, Key: string, brotliEncoded = false) => {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket, Key }));
    const raw = Buffer.from(await res.Body!.transformToByteArray());
    return JSON.parse((brotliEncoded ? zlib.brotliDecompressSync(raw) : raw).toString("utf8"));
  } catch (err: any) {
    if (err?.name === "NoSuchKey") return undefined;
    throw err;
  }
};

export const publishSchedule = async (opts: {
  s3: S3Client | undefined;
  bucket: string;
  db: Db;
  agencies: string[];
  feed: string;
  /** Build and report only; nothing is read from or written to S3 */
  dryRun?: boolean;
}): Promise<PublishResult> => {
  const { s3, bucket, db, agencies, feed, dryRun } = opts;
  const prevManifest: Manifest | undefined = dryRun ? undefined : await getJson(s3!, bucket, "schedule/manifest.json");
  const storedStops: string[] | undefined = prevManifest ? await getJson(s3!, bucket, prevManifest.stops.key, true) : undefined;
  // A lost dictionary starts a new one: clients swap shards and dictionary together, so renumbering is safe
  if (prevManifest && !storedStops) logEvent("ScheduleStopsDictionaryLost", { key: prevManifest.stops.key });
  const prevStops = storedStops ?? [];
  const prevHistory = dryRun ? undefined : await getJson(s3!, bucket, "history/latest.json");
  const prevServices: string[] = prevHistory?.services ?? [];

  const built = buildSchedule(db, { agencies, prevStops, prevServices });

  // Compress and key everything
  const files: { key: string; body: Buffer; type: string; cache: string }[] = [];
  const IMMUTABLE = "public, max-age=31536000, immutable";
  const shards: Manifest["shards"] = {};
  let totalBytes = 0;
  for (const [bucketNo, shard] of [...built.shards].sort((a, b) => a[0] - b[0])) {
    const body = brotli(shard.raw);
    const key = `schedule/s/${hashOf(body)}.br`;
    files.push({ key, body, type: "application/octet-stream", cache: IMMUTABLE });
    shards[String(bucketNo)] = { key, bytes: body.length };
    totalBytes += body.length;
  }
  const stopsBody = brotli(Buffer.from(JSON.stringify(built.stops)));
  const stopsKey = `schedule/stops/${hashOf(stopsBody)}.br`;
  files.push({ key: stopsKey, body: stopsBody, type: "application/json", cache: IMMUTABLE });
  const calBody = brotli(Buffer.from(JSON.stringify(built.calendar)));
  const calKey = `schedule/calendar/${hashOf(calBody)}.br`;
  files.push({ key: calKey, body: calBody, type: "application/json", cache: IMMUTABLE });

  const routesBody = brotli(Buffer.from(JSON.stringify(built.routeTable)));
  const routesKey = `schedule/routes/${hashOf(routesBody)}.br`;
  files.push({ key: routesKey, body: routesBody, type: "application/json", cache: IMMUTABLE });

  const stationsBody = brotli(Buffer.from(JSON.stringify(buildStopsSnapshot(db.all).doc)));
  const stationsKey = `schedule/stations/${hashOf(stationsBody)}.br`;
  files.push({ key: stationsKey, body: stationsBody, type: "application/json", cache: IMMUTABLE });

  // The same shapes the GraphQL `routeLines` field serves, under the same (canonical) line ids
  const { canonical } = routeVariantIndex(db.all("SELECT * FROM routes ORDER BY route_id"));
  const features = buildRouteLines(db.all).map(({ feature }) => ({
    ...feature,
    properties: { ...feature.properties, routeId: canonical.get(feature.properties.routeId) ?? feature.properties.routeId },
  }));
  const isRegional = (f: any) => f.properties.kind === "regional";
  const linesFile = (dir: string, list: any[]) => {
    const body = brotli(Buffer.from(JSON.stringify({ type: "FeatureCollection", features: list })));
    const key = `schedule/${dir}/${hashOf(body)}.br`;
    files.push({ key, body, type: "application/json", cache: IMMUTABLE });
    return { key, bytes: body.length };
  };
  const lines = linesFile("lines", features.filter((f) => !isRegional(f)));
  const regionalLines = linesFile("regional", features.filter(isRegional));

  const version = hashOf(Buffer.from(Object.values(shards).map((s) => s.key).join(",") + stopsKey + calKey + routesKey + stationsKey + lines.key + regionalLines.key));
  const manifest: Manifest = {
    format: FORMAT,
    version,
    builtAt: new Date().toISOString(),
    feed,
    buckets: BUCKETS,
    stops: { key: stopsKey, count: built.stops.length },
    calendar: { key: calKey },
    routes: { key: routesKey, count: built.routeTable.length },
    stations: { key: stationsKey, bytes: stationsBody.length },
    lines,
    regionalLines,
    shards,
  };

  // What changed since the last import (the analysis data)
  const prevRoutes: Record<string, { hash: string; trips: number }> = prevHistory?.routes ?? {};
  const nowRoutes = Object.fromEntries([...built.routes].map(([id, r]) => [id, { hash: r.hash, trips: r.trips, patterns: r.patterns }]));
  const changedRoutes = Object.keys(nowRoutes).filter((id) => prevRoutes[id] && prevRoutes[id].hash !== nowRoutes[id].hash);
  const addedRoutes = Object.keys(nowRoutes).filter((id) => !prevRoutes[id]);
  const removedRoutes = Object.keys(prevRoutes).filter((id) => !nowRoutes[id]);
  const prevShards = prevManifest?.shards ?? {};
  const changedShards = Object.keys(shards).filter((b) => prevShards[b]?.key !== shards[b].key);
  const prevUsedStops = new Set<number>(prevHistory?.usage?.stops ?? []);
  const prevUsedServices = new Set<number>(prevHistory?.usage?.services ?? []);
  const diff = (now: Set<number>, before: Set<number>) => ({
    added: [...now].filter((n) => !before.has(n)),
    removed: [...before].filter((n) => !now.has(n)),
  });
  const stopDiff = diff(built.usedStops, prevUsedStops);
  const serviceDiff = diff(built.usedServices, prevUsedServices);
  const summary = {
    version,
    previousVersion: prevManifest?.version ?? null,
    previousBuiltAt: prevManifest?.builtAt ?? null,
    feed,
    ...built.stats,
    routes: Object.keys(nowRoutes).length,
    stopsUsed: built.usedStops.size,
    stopsInDictionary: built.stops.length,
    shards: Object.keys(shards).length,
    totalBytes,
    routesBytes: routesBody.length,
    stationsBytes: stationsBody.length,
    linesBytes: lines.bytes,
    linesChanged: prevManifest?.lines?.key !== lines.key,
    regionalLinesBytes: regionalLines.bytes,
    stationsChanged: prevManifest?.stations?.key !== stationsKey,
    changedShards: changedShards.length,
    bytesChanged: changedShards.reduce((n, b) => n + shards[b].bytes, 0),
    changedRoutes,
    addedRoutes,
    removedRoutes,
    stopsAdded: stopDiff.added.map((n) => built.stops[n]).slice(0, 200),
    stopsAddedCount: stopDiff.added.length,
    stopsRemoved: stopDiff.removed.map((n) => built.stops[n]).slice(0, 200),
    stopsRemovedCount: stopDiff.removed.length,
    servicesAdded: serviceDiff.added.length,
    servicesRemoved: serviceDiff.removed.length,
    firstRun: !prevManifest,
  };
  logEvent("ScheduleBuilt", summary);

  if (dryRun) return { manifest, summary };

  for (const f of files) {
    await s3!.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: f.key,
        Body: f.body,
        ContentType: f.type,
        ContentEncoding: "br",
        CacheControl: f.cache,
      })
    );
  }
  const json = JSON.stringify(manifest);
  // Archive first, current pointer last: a client never sees a manifest whose files are not uploaded
  await s3!.send(new PutObjectCommand({ Bucket: bucket, Key: `schedule/manifests/${manifest.builtAt}-${version}.json`, Body: json, ContentType: "application/json" }));
  await s3!.send(new PutObjectCommand({ Bucket: bucket, Key: "schedule/manifest.json", Body: json, ContentType: "application/json", CacheControl: "public, max-age=30" }));
  const history = {
    ...summary,
    routes: nowRoutes,
    services: built.services,
    usage: { stops: [...built.usedStops], services: [...built.usedServices] },
  };
  await s3!.send(new PutObjectCommand({ Bucket: bucket, Key: "history/latest.json", Body: JSON.stringify(history), ContentType: "application/json" }));
  // The dated copy skips the bulky parts that only the next run needs
  const { services: _s, usage: _u, ...dated } = history;
  await s3!.send(new PutObjectCommand({ Bucket: bucket, Key: `history/${manifest.builtAt}.json`, Body: JSON.stringify(dated), ContentType: "application/json" }));
  logEvent("SchedulePublished", { version, totalBytes, changedShards: changedShards.length });
  return { manifest, summary };
};
