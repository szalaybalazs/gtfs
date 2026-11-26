// Local stand-in for CloudFront's /schedule/… and the /realtime function, for developing the apps against the offline schedule.
// Builds the schedule from a local timetable.sqlite through the real publish code (its S3 uploads are captured in memory),
// then serves the files with the same headers. /realtime answers with no fresh data (schedule only), unless REALTIME=1 is set
// and the BKK key is available (`sst shell -- …`).
// Usage (from server/): npx tsx scripts/serve-schedule.ts [timetable.sqlite]   → http://127.0.0.1:4002
// Web: SCHEDULE_PROXY=http://127.0.0.1:4002 pnpm dev
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { publishSchedule } from "../src/jobs/publishSchedule.ts";
import { realtimeFor } from "../src/realtimeHandler.ts";
import { ensureFeeds } from "../src/realtimeFeed.ts";
import { stopTablesSql } from "../src/common/stopsSnapshot.ts";

const port = Number(process.env.PORT ?? 4002);
const sqlite = new DatabaseSync(process.argv[2] ?? "./timetable.sqlite", { readOnly: true });
if (!sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name = 'stop_routes'").get()) sqlite.exec(stopTablesSql(true));
const db = {
  all: (sql: string, ...p: any[]) => sqlite.prepare(sql).all(...p) as any[],
  iterate: (sql: string, ...p: any[]) => sqlite.prepare(sql).iterate(...p) as Iterable<any>,
};
const objects = new Map<string, { body: Buffer; type: string; encoding?: string; cache?: string }>();
const s3 = {
  send: async (cmd: any) => {
    if (cmd.constructor.name === "GetObjectCommand") throw Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey" });
    const i = cmd.input;
    objects.set(i.Key, { body: Buffer.from(i.Body), type: i.ContentType, encoding: i.ContentEncoding, cache: i.CacheControl });
    return {};
  },
};
const t0 = Date.now();
const { manifest } = await publishSchedule({ s3: s3 as any, bucket: "local", db, agencies: ["BKK", "HEV"], feed: "local" });
console.log(`schedule ${manifest.version} built in ${Math.round((Date.now() - t0) / 1000)} s; serving on http://127.0.0.1:${port}`);

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  console.log(req.method, url.pathname + url.search);
  if (url.pathname === "/realtime") {
    const stops = (url.searchParams.get("stops") ?? "").split(",").filter(Boolean).sort();
    if (process.env.REALTIME === "1") await ensureFeeds(["trips"]);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=5" });
    res.end(JSON.stringify(realtimeFor(stops)));
    return;
  }
  const o = objects.get(url.pathname.slice(1));
  if (!o) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "content-type": o.type,
    ...(o.encoding ? { "content-encoding": o.encoding } : {}),
    ...(o.cache ? { "cache-control": o.cache } : {}),
    "content-length": o.body.length,
  });
  res.end(o.body);
}).listen(port, "127.0.0.1");
