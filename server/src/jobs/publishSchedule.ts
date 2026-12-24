import { createHash } from "node:crypto";
import zlib from "node:zlib";
import { GetObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { FORMAT, PACKS, buildSchedule, type Db, type PackRule } from "../common/schedule.ts";
import { buildStopsSnapshot } from "../common/stopsSnapshot.ts";
import { buildRoutesList } from "../common/routesList.ts";
import { logEvent } from "../common/log.ts";
import { buildRouteLines } from "../common/routeLines.ts";
import { lineIndex } from "../common/routeVariants.ts";
import { encodeWalks, stopWalks, type OsmEntrance, type StopWalks, type WalkGraph, type WalkStop } from "../common/walks.ts";
import { encodeExits, exitAccess, mergeOsmEntrances, readExits } from "../common/exits.ts";
import { metroDoors } from "../common/metroDoors.ts";

// Builds the offline schedule and publishes it to S3 under schedule/ (served by CloudFront at /schedule/…):
//   schedule/p/<hash>.br        one pack each: bkk (BKK + HÉV), rail (trains), volan (around Budapest); immutable, content-addressed
//   schedule/stations/<hash>.br stops snapshot: stop groups, stops, directions, lines (JSON, common/stopsSnapshot.ts)
//   schedule/lines/<hash>.br    line shapes for the map (GeoJSON, common/routeLines.ts): BKK, HÉV, trains
//   schedule/regional/<hash>.br the same for Volán buses (the whole country; clients load it when that layer is on)
//   schedule/walks/<hash>.br    walking metres between nearby stops, from OpenStreetMap (common/walks.ts), for the planner
//   schedule/routes/<hash>.br   the Routes page's lines with their descriptions and marks (JSON, common/routesList.ts)
//   schedule/exits/<hash>.br    metro exits: where, which letter, seconds to each platform and between lines (JSON, common/exits.ts)
//   schedule/manifest.json      what the current version is made of (short cache): clients fetch this, then only what changed
//   history/<time>.json, history/latest.json   one summary per import (what changed), the data to analyse update frequency
//   history/manifests/<time>-<version>.json    every manifest kept, to diff versions later (history/ never expires)
// Every file is re-uploaded on each import, which also refreshes its age: the lifecycle rule expires old objects, and a
// file that has not changed would otherwise expire while the manifest still points at it.

const brotli = (b: Buffer) =>
  zlib.brotliCompressSync(b, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 24,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: b.length,
    },
  });
const hashOf = (b: Buffer) => createHash("sha256").update(b).digest("hex").slice(0, 16);

type Manifest = {
  format: number;
  version: string;
  builtAt: string;
  feed: string;
  /** The days the packs' calendars keep, "YYYYMMDD" */
  firstDay: string;
  lastDay: string;
  packs: Record<string, { key: string; bytes: number; routes: number; trips: number; stops: number }>;
  stations: { key: string; bytes: number };
  lines: { key: string; bytes: number };
  regionalLines: { key: string; bytes: number };
  /** The Routes page's lines, as the API's `routes` query lists them (absent in versions before 2026-12-18) */
  routes?: { key: string; bytes: number; lines: number };
  /** Absent when the walking graph could not be had: clients then estimate every walk */
  walks?: { key: string; bytes: number; pairs: number };
  /** Absent when the feed has no entrances and pathways: clients then treat a metro platform as a point */
  exits?: { key: string; bytes: number; exits: number; platforms: number };
};

export type PublishResult = { manifest: Manifest; summary: Record<string, unknown> };

/** A pack may lose this share of its trips against the published one (imports so far moved within 5%) */
const MAX_TRIP_FALL = 0.3;
/** Nothing was published: a pack lost so many trips that the feed is more likely broken than changed. The same sources give the same answer. */
export class ScheduleRefused extends Error {}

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
  /** Which packs to build (default: all of common/schedule.ts#PACKS) */
  packs?: PackRule[];
  feed: string;
  /** Build and report only; nothing is read from or written to S3 */
  dryRun?: boolean;
  /** The walking graph (jobs/walkGraph.ts); without it no walks file is published */
  walkGraph?: WalkGraph | null;
  /** OpenStreetMap's metro entrances, instead of the walking graph's own (development: a graph stored without them) */
  osmEntrances?: OsmEntrance[];
  /** Publish even when a pack lost more than MAX_TRIP_FALL of its trips */
  allowTripFall?: boolean;
}): Promise<PublishResult> => {
  const { s3, bucket, db, feed, dryRun } = opts;
  const prevManifest: Partial<Manifest> | undefined = dryRun ? undefined : await getJson(s3!, bucket, "schedule/manifest.json");
  const prevHistory = dryRun ? undefined : await getJson(s3!, bucket, "history/latest.json");

  const built = buildSchedule(db, { packs: opts.packs ?? PACKS });

  // Compress and key everything
  const files: { key: string; body: Buffer; type: string; cache: string }[] = [];
  const IMMUTABLE = "public, max-age=31536000, immutable";
  const packs: Manifest["packs"] = {};
  let totalBytes = 0;
  for (const pack of built.packs) {
    const body = brotli(pack.raw);
    const key = `schedule/p/${hashOf(body)}.br`;
    files.push({ key, body, type: "application/octet-stream", cache: IMMUTABLE });
    packs[pack.name] = { key, bytes: body.length, routes: pack.stats.routes, trips: pack.stats.trips, stops: pack.stats.stops };
    totalBytes += body.length;
  }

  const snapshot = buildStopsSnapshot(db.all).doc;
  const stationsBody = brotli(Buffer.from(JSON.stringify(snapshot)));
  const stationsKey = `schedule/stations/${hashOf(stationsBody)}.br`;
  files.push({ key: stationsKey, body: stationsBody, type: "application/json", cache: IMMUTABLE });

  const routesList = buildRoutesList(db.all);
  const routesBody = brotli(Buffer.from(JSON.stringify(routesList)));
  const routes = { key: `schedule/routes/${hashOf(routesBody)}.br`, bytes: routesBody.length, lines: routesList.routes.length };
  files.push({ key: routes.key, body: routesBody, type: "application/json", cache: IMMUTABLE });

  // The same shapes the GraphQL `routeLines` field serves, under the same (canonical) line ids
  const { canonical } = lineIndex(db.all("SELECT * FROM routes ORDER BY route_id"));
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

  // The stops the planner uses (those of the packs), at the positions clients read from the snapshot
  const inPacks = new Set(built.packs.flatMap((p) => p.stopIds));
  const stops: WalkStop[] = [];
  const stationOf = new Map<string, string>(), linesOf = new Map<string, string[]>();
  for (const [stationId, , lat, lon, , list] of snapshot.stations as any[])
    for (const [stopId, , dLat, dLon, , routeNumbers] of list) {
      stationOf.set(stopId, stationId);
      linesOf.set(stopId, (routeNumbers ?? []).map((n: number) => String(snapshot.routes[n]?.[0])));
      if (dLat != null && dLon != null && inPacks.has(stopId)) stops.push({ id: stopId, lat: lat + dLat / 1e5, lon: lon + dLon / 1e5 });
    }

  // Metro exits: BKK's entrances and pathways, with OpenStreetMap's entrances when the walking graph has them. A feed that
  // breaks them costs the exits file, never the schedule.
  let metro: ReturnType<typeof readExits> = null;
  let doors: ReturnType<typeof metroDoors> | null = null;
  let osmStats: Record<string, number> | null = null;
  try {
    metro = readExits(db.all, (stopId) => linesOf.get(stopId) ?? []);
    const osm = opts.osmEntrances ?? opts.walkGraph?.entrances;
    if (metro && osm) osmStats = mergeOsmEntrances(metro, osm);
  } catch (err) {
    metro = null;
    logEvent("ExitsFailed", { error: String(err) });
  }

  try {
    doors = metroDoors(db.all);
    if (doors.gaps.length) logEvent("MetroDoorsGaps", { gaps: doors.gaps });
  } catch (err) {
    logEvent("MetroDoorsFailed", { error: String(err) });
  }

  // Walks between those stops; a metro platform's from the exit that makes the way shortest
  let walks: Manifest["walks"];
  let walksStats: Record<string, number> | null = null;
  let walkPairs: StopWalks | undefined;
  if (opts.walkGraph) {
    const t0 = Date.now();
    const { pairs, placed, doors } = stopWalks(opts.walkGraph, stops, metro ? exitAccess(metro, stops) : undefined);
    walkPairs = pairs;
    const body = brotli(Buffer.from(encodeWalks(stops, pairs)));
    const key = `schedule/walks/${hashOf(body)}.br`;
    files.push({ key, body, type: "application/octet-stream", cache: IMMUTABLE });
    walks = { key, bytes: body.length, pairs: pairs.length };
    walksStats = { stops: stops.length, placed, pairs: pairs.length, noWalk: pairs.filter((p) => !p.m).length, fromExit: pairs.filter((p) => p.di !== undefined || p.dj !== undefined).length, exitsPlaced: doors.placed, exitsOnNode: doors.onNode, seconds: (Date.now() - t0) / 1000 };
  }

  let exits: Manifest["exits"];
  let exitsStats: Record<string, unknown> | null = null;
  if (metro) {
    const { doc, counts } = encodeExits(metro, { keep: (stopId) => inPacks.has(stopId), stationOf: (stopId) => stationOf.get(stopId), stops, walks: walkPairs, doors: doors?.doc });
    if (counts.platforms) {
      const raw = Buffer.from(JSON.stringify(doc));
      const body = brotli(raw);
      const key = `schedule/exits/${hashOf(body)}.br`;
      files.push({ key, body, type: "application/json", cache: IMMUTABLE });
      exits = { key, bytes: body.length, exits: counts.exits, platforms: counts.platforms };
      exitsStats = { ...counts, rawBytes: raw.length, osm: osmStats, doorPlatforms: doors?.doc[1].length ?? 0 };
    }
  }

  const version = hashOf(Buffer.from(Object.values(packs).map((p) => p.key).join(",") + stationsKey + lines.key + regionalLines.key + routes.key + (walks?.key ?? "") + (exits?.key ?? "")));
  const manifest: Manifest = {
    format: FORMAT,
    version,
    builtAt: new Date().toISOString(),
    feed,
    firstDay: built.firstDay,
    lastDay: built.lastDay,
    packs,
    stations: { key: stationsKey, bytes: stationsBody.length },
    lines,
    regionalLines,
    routes,
    ...(walks ? { walks } : {}),
    ...(exits ? { exits } : {}),
  };

  // What changed since the last import (the analysis data): per route a hash of its timetable, whatever the numbering
  const prevRoutes: Record<string, { hash: string; trips: number }> = prevHistory?.routes ?? {};
  const nowRoutes = Object.fromEntries(built.packs.flatMap((p) => [...p.routes].map(([id, r]) => [id, { ...r, pack: p.name }])));
  const changedRoutes = Object.keys(nowRoutes).filter((id) => prevRoutes[id] && prevRoutes[id].hash !== nowRoutes[id].hash);
  const addedRoutes = Object.keys(nowRoutes).filter((id) => !prevRoutes[id]);
  const removedRoutes = Object.keys(prevRoutes).filter((id) => !nowRoutes[id]);
  const prevPacks = prevManifest?.packs ?? {};
  const changedPacks = Object.keys(packs).filter((name) => prevPacks[name]?.key !== packs[name].key);
  const summary = {
    version,
    previousVersion: prevManifest?.version ?? null,
    previousBuiltAt: prevManifest?.builtAt ?? null,
    feed,
    firstDay: built.firstDay,
    lastDay: built.lastDay,
    ...built.stats,
    routes: Object.keys(nowRoutes).length,
    packs: Object.fromEntries(built.packs.map((p) => [p.name, { bytes: packs[p.name].bytes, rawBytes: p.raw.length, ...p.stats }])),
    totalBytes,
    stationsBytes: stationsBody.length,
    linesBytes: lines.bytes,
    linesChanged: prevManifest?.lines?.key !== lines.key,
    regionalLinesBytes: regionalLines.bytes,
    stationsChanged: prevManifest?.stations?.key !== stationsKey,
    routesBytes: routes.bytes,
    routesLines: routes.lines,
    routesChanged: prevManifest?.routes?.key !== routes.key,
    walksBytes: walks?.bytes ?? null,
    walks: walksStats,
    walksChanged: prevManifest?.walks?.key !== walks?.key,
    exitsBytes: exits?.bytes ?? null,
    exits: exitsStats,
    exitsChanged: prevManifest?.exits?.key !== exits?.key,
    // What a client that has the previous version downloads: every pack whose content changed, whole
    changedPacks,
    bytesChanged: changedPacks.reduce((n, name) => n + packs[name].bytes, 0),
    // Long lists (a train a route) are cut; the counts are whole
    changedRoutes: changedRoutes.slice(0, 500),
    changedRoutesCount: changedRoutes.length,
    addedRoutes: addedRoutes.slice(0, 500),
    addedRoutesCount: addedRoutes.length,
    removedRoutes: removedRoutes.slice(0, 500),
    removedRoutesCount: removedRoutes.length,
    firstRun: !prevManifest,
  };
  logEvent("ScheduleBuilt", summary);

  if (dryRun) return { manifest, summary };

  // A feed cut short still imports; the apps would swap a full timetable for it. Keep what is published instead.
  const fallen = Object.keys(packs)
    .filter((name) => prevPacks[name]?.trips > 0 && packs[name].trips < prevPacks[name].trips * (1 - MAX_TRIP_FALL))
    .map((name) => ({ pack: name, trips: packs[name].trips, published: prevPacks[name].trips }));
  if (fallen.length) {
    logEvent("ScheduleTripFall", { fallen, published: !!opts.allowTripFall });
    if (!opts.allowTripFall)
      throw new ScheduleRefused(
        `not published: ${fallen.map((f) => `${f.pack} has ${f.trips} trips, ${f.published} are published`).join("; ")} (ALLOW_TRIP_FALL=1 publishes anyway)`
      );
  }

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
  await s3!.send(new PutObjectCommand({ Bucket: bucket, Key: `history/manifests/${manifest.builtAt}-${version}.json`, Body: json, ContentType: "application/json" }));
  await s3!.send(new PutObjectCommand({ Bucket: bucket, Key: "schedule/manifest.json", Body: json, ContentType: "application/json", CacheControl: "public, max-age=30" }));
  // The dated copy skips the per-route hashes that only the next run needs
  await s3!.send(new PutObjectCommand({ Bucket: bucket, Key: "history/latest.json", Body: JSON.stringify({ ...summary, routes: nowRoutes }), ContentType: "application/json" }));
  await s3!.send(new PutObjectCommand({ Bucket: bucket, Key: `history/${manifest.builtAt}.json`, Body: JSON.stringify(summary), ContentType: "application/json" }));
  logEvent("SchedulePublished", { version, totalBytes, changedPacks });
  return { manifest, summary };
};
