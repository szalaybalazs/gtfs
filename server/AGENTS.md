# server/

SST v3 app on AWS (eu-central-1), Node/TypeScript, pnpm. The format of the offline schedule files is specified in
[docs/schedule-format.md](docs/schedule-format.md): read it before touching the publisher or a client decoder.

## Pieces and how they connect
- **Import** (`src/jobs/import.ts`): a Fargate task (needs better-sqlite3; can run longer than Lambda allows). Started by the
  `CheckImport` Lambda (every 30 min it checks BKK/Volán/MÁV headers and runs the import when a new timetable is published;
  `IMPORT_PAUSED` pauses), and a backup cron (Mon, Wed, Fri 07:00 Budapest). It builds `timetable.sqlite` (gtfs package), makes every Volán stop within 6 m
  of a BKK bus stop that stop (`common/mergeStops.ts`), adds helper tables
  (`route_flags`, `stop_routes`, `stop_headsigns` via `common/stopsSnapshot.ts#stopTablesSql`, `route_lines`), then
  `publishSchedule` builds and uploads the offline files, then packs the feeds' `shapes` (a row per point, 37% of the file; BKK's side steps to each stop's pin left out, `withoutJogs`)
  into `shape_paths` (a value per shape, `common/shapePath.ts`; ~35 MB instead of ~670), then uploads the zstd-compressed
  sqlite for the API. A failed publish doesn't stop the sqlite upload; the task exits non-zero afterwards and marks the
  database (`publish-failed` metadata beside `source-sig`, `common/sources.ts`), so the check starts the import again for the
  same sources: three tries in all, an hour apart.
- **Publish** (`src/jobs/publishSchedule.ts` + `src/common/schedule.ts`): writes to the S3 bucket under `schedule/`
  (content-hashed `.br` files, `Content-Encoding: br`, immutable cache): three packs (`bkk`: BKK + HÉV, `rail`: trains,
  `volan`: Volán runs that touch Budapest; rules in `PACKS`), the stops snapshot, the line shapes, the walks between nearby
  stops (`common/walks.ts`, from the OpenStreetMap walking graph `jobs/walkGraph.ts` keeps in S3 at `osm/walk-graph.br` and
  rebuilds from BBBike's Budapest extract, ~60 MB, when it is a month old) and the metro exits (`common/exits.ts`, ~5.5 KB:
  BKK's entrances and `pathways` as the base, with the letters, the seconds to each platform and between two lines;
  OpenStreetMap's `railway=subway_entrance` nodes, which the walking graph keeps, add the exits BKK lacks and the node the
  walks start at; a metro platform's walks are measured from its best exit, and the file says which). A graph stored
  before the entrances were kept (version 1) is rebuilt at the next import, and until then the exits are BKK's alone;
  `REBUILD_WALK_GRAPH=1 scripts/run-import.sh` rebuilds it at once (after an entrance was mapped, say). A letter BKK and
  OpenStreetMap disagree on is logged (`ExitLetterDiffers`), BKK's is kept. It archives every manifest
  (`history/manifests/`), writes `schedule/manifest.json` last (30 s cache), and `history/<time>.json` + `history/latest.json`
  (what changed per import; `latest.json` also carries a hash per route for the next import). Nothing is read back from the
  previous version but the manifest and `latest.json`. A pack with over 30% fewer trips than the published one is not
  published (`ScheduleRefused`, event `ScheduleTripFall`; imports so far moved within 5%): nothing is retried, look at the
  feed, then `ALLOW_TRIP_FALL=1 scripts/run-import.sh` if it is right. Lifecycle rules expire `schedule/` objects after
  60 days (every import re-uploads all files, which refreshes their age; `history/` is kept) and abort multipart uploads
  left unfinished for a day.
- **CloudFront**: the `Router` serves `/schedule/*` straight from the bucket (`routeBucket`), `/graphql`, `/realtime` and
  `/apk` from function URLs (no API Gateway), everything else the static web build.
- **GraphQL Lambda** (`src/lambda.ts`, `src/resolvers.ts`): downloads and unpacks the sqlite on cold start (slow, hundreds of MB):
  that is why departures moved to the clients. Still serves trips, alerts, routes, vehicles, search, and departures for
  stops the schedule doesn't cover (Volán stops away from Budapest, anything past the calendar's end) and as the clients' fallback. Realtime feeds are mirrored into SQLite TEMP
  tables (`src/realtime.ts`), each feed its own and only for the queries that read it (`ensureRealtime(kinds)`).
  Limits, it being public: 3 at a time (reserved concurrency), 55 s (the Router waits 60), queries at most 8 levels deep
  and 200 fields (`src/queryLimits.ts`, introspection exempt), a timetable 7 days, `stopsByBbox` 0.6° by 0.9°, pages 1000.
  A stop's lines and directions come from the import's `stop_routes` / `stop_headsigns` (the order the stops snapshot has),
  a trip's path from `shape_paths` (from `shapes` in a file that predates it).
- **Realtime Lambda** (`src/realtimeHandler.ts`): `GET /realtime?stops=a,b` (≤ 60, sorted), no SQLite. Shares feed
  fetching/decoding with the GraphQL path (`src/realtimeFeed.ts`). Responses cache 5 s in CloudFront, keyed by query string.
  Clients batch all their stops into one request per refresh cycle.
- **APK Lambda** (`src/apkHandler.ts`): `GET /apk` shows a password form on the page (not browser auth); `POST /apk` checks the
  password (`ApkPassword` secret; a copy in `~/.budapestgone/apk-password.txt`), then a 302 to a 5-minute presigned link for
  `apk/budapestgone.apk` in the bucket (never public). With `json=1` in the form it answers `{url}` instead (the app's
  own updater, which has the password built in). Upload a build: see mobile/AGENTS.md (Release).
- Shared logic, one copy each (keep it that way): line variants (BKK's and the regional grouping, `lineIndex`) + train labels
  `common/routeVariants.ts` (resolver + the packs' route rows), stop groups `common/stations.ts` (API + snapshot), stops snapshot `common/stopsSnapshot.ts` (publisher),
  a trip's headsign `common/headsign.ts` (packs + resolver: the feed's, or the last stop's name where it has none, as on
  trains cut at the border; the stops snapshot's direction lists still skip those trips).

## Commands (run from server/)
- Type-check: `npx tsc --noEmit -p .` and filter out `.sst/` lines (the SST platform sources fail `noUnusedLocals`). Nothing
  else should be left (clean since 2026-12-11).
- `npx tsx scripts/check-schema.ts` (also `predeploy`): the schema parses, and every operation the apps send
  (`shared/src/api.ts`, iOS `app/timetable/gql/*.graphql` and its generated Swift) fits it and the query limits. Run it
  before removing or renaming a field.
- `node scripts/build-schedule.ts [sqlite]`: runs the real publish code in dry-run mode on the local `timetable.sqlite` and prints
  sizes (packs: bkk ~349 KB, rail ~109 KB, volan ~96 KB; stations ~960 KB brotli; ~1 min). Uploads nothing.
  `WALK_GRAPH=path` (an `.osm.pbf` extract, or a stored graph) adds the walks file (~67 KB); `serve-schedule.ts` and
  `try-planner.ts` take it too. Ask the owner before downloading an extract (BBBike's Budapest one is ~60 MB). The exits
  file is built either way (BKK's alone without a graph that has OpenStreetMap's entrances); `OSM_ENTRANCES=path` feeds
  them from an Overpass answer instead (development only, `scripts/walk-graph.ts`). `dump-planner-cases.ts` builds the
  walks and the exits as the publisher does; `try-planner.ts` still measures every walk from the stop's point, without exits.
- `node scripts/check-exits.ts` (same variables): the exits file and the walks from exits as published, decoded as the
  spec says: every metro platform has an exit, Kálvin tér A–G and the 90 s change, no change inside one line, BKK's
  letter kept at Corvin-negyed, OpenStreetMap's exits at Lehel tér, each listed walk in the walks file (~1 min). Run after
  changing `common/exits.ts`, `common/walks.ts` or the graph build.
- `npx tsx scripts/check-schedule-parity.ts`: the web engine vs the GraphQL `departures` resolver on the local sqlite: BKK, train
  and Volán stops (only those the schedule covers whole, at times its calendar reaches), the `atLeast` look-ahead, trains
  more than 48 h into their trip, + 12 cases with synthetic realtime fed through both paths. Must print
  `1650/1650 cases identical` (the count moves with the cases). Run after changing the
  resolver, the encoder or either engine. Takes ~2 min.
- `npx tsx scripts/check-routes-list.ts`: the offline Routes list (`common/routesList.ts`, `schedule/routes`) against the API's `routes` query row by row, and
  the stops snapshot's stop names against the API's. Must end `identical` (~10 s). Run after changing either.
- `npx tsx scripts/check-schedule-roundtrip.ts`: every trip of the packs, decoded by the apps' decoder, against the database's stop
  times, and the covered flags against the trips left out. Run after changing the encoder or the decoder (~30 s).
- `npx tsx scripts/serve-schedule.ts`: local stand-in for `/schedule/*` (built through the real publish code, S3 calls captured)
  and `/realtime` (no fresh data unless `REALTIME=1` under `sst shell`), on 127.0.0.1:4002. Web: `SCHEDULE_PROXY=http://127.0.0.1:4002
  pnpm dev` (launch config `web-schedule`). iOS simulator: `xcrun simctl spawn <device> defaults write com.actegon.budapestgone.app
  scheduleURL http://127.0.0.1:4002` (delete it afterwards).
- Local GraphQL: `SQLITE_PATH=timetable.sqlite npx tsx src/server.ts` (port 4000, `PORT` / `HOST=127.0.0.1` change it; `pnpm dev`
  wraps it in `sst shell` for secrets). Without the BKK key the realtime refresh fails quietly and answers are schedule-only.
  On the old local file it first builds the stop tables (~25 s).
- `npx tsx scripts/try-planner.ts`: the journey planner prototype on the local sqlite (see `shared/docs/planner.md`).
- `npx tsx scripts/dump-engine-cases.ts <folder> [sqlite]`: the packs, a set of engine questions and the shared engine's
  answers (~15 s, 15 MB). For a speed-only change, dump before and after: `full.txt` and `expected.txt` must not change.
  `app/parity/engine/run.sh` runs the iOS engine on the same cases.
- `npx tsx scripts/dump-route-cases.ts <folder>`: lines' directions and trips as the resolvers give them, for
  `app/parity/routes/run.sh` (run that after changing `directions`, `trip` or `common/directions.ts`).
- Deploy: `AWS_PROFILE=akos pnpm run deploy` (runs `check:schema` then `sst deploy --stage production`), Docker (Colima) must be
  running for the import image, `ALERT_EMAIL` exported (the address already subscribed can be read with
  `aws sns list-subscriptions --query "Subscriptions[?Protocol=='email' && contains(TopicArn,'Alerts')].Endpoint" --output text`;
  don't add `| [0]`, its text output carries an extra line that SNS rejects) (the script refuses without it: it keeps the failure emails and the
  budget). **Agents don't deploy unless the owner asks.**

## Traps
- A Lambda that times out gets a new process but keeps `/tmp`. The API's database is 2.3 GB there: `db.ts` clears leftovers before
  it downloads (2026-12-11: half of `/graphql` answered 500 "no space left on device" after an import until that was added).
- The local `timetable.sqlite` (Nov 2026) predates `stop_routes`/`stop_headsigns`; the scripts and `src/server.ts` create them
  as TEMP tables on the read-only connection (slow but works). Production imports have them, and the resolver has no other
  source for a stop's lines and directions. It also predates `shape_paths` (the resolver then reads `shapes`) and the trains' service days in
  `calendar_dates` (`common/calendar.ts`): `scripts/local-db.ts` writes them into a TEMP copy of the table, as of the day
  the file's feeds start, and the parity script does the same on the resolver's connection. Without that no train runs.
- The local sqlite is older than production: comparing the local engine with the live API gives different trips (works, replaced
  lines). Compare against the local resolver instead (the parity script does).
- Ports on this Mac: 4000/4001 were taken by other node processes (an old checkout), and `[::1]:4002` by an unrelated Vite app;
  bind and call `127.0.0.1` explicitly.
- `node:sqlite` read-only connections still allow TEMP tables (the realtime mirror relies on it).
- The resolver's `route(id)` returns the canonical route's row, `departures` formats the raw route (same name/colour by
  construction, text colour could differ). The packs' route rows follow `departures`.
- `realtime.ts`/`realtimeFeed.ts` hold module state (feed cache, vehicle trip memory); the parity script sets `feeds` directly
  and calls `notifyFeedUpdate` to rebuild the TEMP tables and the handler index.
- The import can't run on this Mac (better-sqlite3 isn't built here): what it does to the database is written against a
  small interface and tried with `node:sqlite` (`packShapes`), the publisher through `build-schedule.ts`.
- A function URL behind the Router is public on its own address too (no OAC: with it every POST would need a signed body
  hash from the client). The reserved concurrency is the cap.
