# server/

SST v3 app on AWS (eu-central-1), Node/TypeScript, pnpm. The format of the offline schedule files is specified in
[docs/schedule-format.md](docs/schedule-format.md): read it before touching the publisher or a client decoder.

## Pieces and how they connect
- **Import** (`src/jobs/import.ts`): a Fargate task (needs better-sqlite3; can run longer than Lambda allows). Started by the
  `CheckImport` Lambda (every 30 min it checks BKK/Volán/MÁV headers and runs the import when a new timetable is published;
  `IMPORT_PAUSED` pauses), and a backup cron (Mon, Wed, Fri 07:00 Budapest). It builds `timetable.sqlite` (gtfs package), adds helper tables
  (`route_flags`, `stop_routes`, `stop_headsigns` via `common/stopsSnapshot.ts#stopTablesSql`, `route_lines`), then
  `publishSchedule` builds and uploads the offline files, then uploads the zstd-compressed sqlite for the API.
  A failed publish doesn't stop the sqlite upload; the task exits non-zero afterwards.
- **Publish** (`src/jobs/publishSchedule.ts` + `src/common/schedule.ts`): writes to the S3 bucket under `schedule/`
  (content-hashed `.br` files, `Content-Encoding: br`, immutable cache): three packs (`bkk`: BKK + HÉV, `rail`: trains,
  `volan`: Volán runs that touch Budapest; rules in `PACKS`), the stops snapshot, the line shapes and the walks between nearby
  stops (`common/walks.ts`, from the OpenStreetMap walking graph `jobs/walkGraph.ts` keeps in S3 at `osm/walk-graph.br` and
  rebuilds from BBBike's Budapest extract, ~60 MB, when it is a month old). It archives every manifest, writes
  `schedule/manifest.json` last (30 s cache), and `history/<time>.json` + `history/latest.json` (what changed per import;
  `latest.json` also carries a hash per route for the next import). Nothing is read back from the previous version but
  those two. A lifecycle rule expires `schedule/` objects after 60 days; every import re-uploads all files, which
  refreshes their age.
- **CloudFront**: the `Router` serves `/schedule/*` straight from the bucket (`routeBucket`), `/graphql` from the API Gateway
  Lambda, `/realtime` from a function URL, everything else the static web build.
- **GraphQL Lambda** (`src/lambda.ts`, `src/resolvers.ts`): downloads and unpacks the sqlite on cold start (slow, hundreds of MB):
  that is why departures moved to the clients. Still serves trips, alerts, routes, vehicles, search, and departures for
  stops the schedule doesn't cover (Volán stops away from Budapest, anything past the calendar's end) and as the clients' fallback. Realtime feeds are mirrored into SQLite TEMP
  tables (`src/realtime.ts`).
- **Realtime Lambda** (`src/realtimeHandler.ts`): `GET /realtime?stops=a,b` (≤ 60, sorted), no SQLite. Shares feed
  fetching/decoding with the GraphQL path (`src/realtimeFeed.ts`). Responses cache 5 s in CloudFront, keyed by query string.
  Clients batch all their stops into one request per refresh cycle.
- **APK Lambda** (`src/apkHandler.ts`): `GET /apk` shows a password form on the page (not browser auth); `POST /apk` checks the
  password (`ApkPassword` secret; a copy in `~/.budapestgone/apk-password.txt`), then a 302 to a 5-minute presigned link for
  `apk/budapestgone.apk` in the bucket (never public). With `json=1` in the form it answers `{url}` instead (the app's
  own updater, which has the password built in). Upload a build: see mobile/AGENTS.md (Release).
- Shared logic, one copy each (keep it that way): line variants (BKK's and the regional grouping, `lineIndex`) + train labels
  `common/routeVariants.ts` (resolver + the packs' route rows), stop groups `common/stations.ts` (API + snapshot), stops snapshot `common/stopsSnapshot.ts` (publisher).

## Commands (run from server/)
- Type-check: `npx tsc --noEmit -p .` and filter out `.sst/` lines (the SST platform sources fail `noUnusedLocals`). As of
  2026-11-26 `src/resolvers.ts` has 4 known errors from in-progress work (unused import at line 10, `acc`/`stop` implicit any,
  unused `rest`); anything else is new.
- `node scripts/build-schedule.ts [sqlite]`: runs the real publish code in dry-run mode on the local `timetable.sqlite` and prints
  sizes (packs: bkk ~349 KB, rail ~109 KB, volan ~96 KB; stations ~960 KB brotli; ~1 min). Uploads nothing.
  `WALK_GRAPH=path` (an `.osm.pbf` extract, or a stored graph) adds the walks file (~67 KB); `serve-schedule.ts` and
  `try-planner.ts` take it too. Ask the owner before downloading an extract (BBBike's Budapest one is ~60 MB).
- `npx tsx scripts/check-schedule-parity.ts`: the web engine vs the GraphQL `departures` resolver on the local sqlite: BKK, train
  and Volán stops (only those the schedule covers whole, at times its calendar reaches), the `atLeast` look-ahead, trains
  more than 48 h into their trip, + 12 cases with synthetic realtime fed through both paths. Must print
  `1650/1650 cases identical` (the count moves with the cases). Run after changing the
  resolver, the encoder or either engine. Takes ~2 min.
- `npx tsx scripts/check-schedule-roundtrip.ts`: every trip of the packs, decoded by the apps' decoder, against the database's stop
  times, and the covered flags against the trips left out. Run after changing the encoder or the decoder (~30 s).
- `npx tsx scripts/serve-schedule.ts`: local stand-in for `/schedule/*` (built through the real publish code, S3 calls captured)
  and `/realtime` (no fresh data unless `REALTIME=1` under `sst shell`), on 127.0.0.1:4002. Web: `SCHEDULE_PROXY=http://127.0.0.1:4002
  pnpm dev` (launch config `web-schedule`). iOS simulator: `xcrun simctl spawn <device> defaults write com.actegon.budapestgone.app
  scheduleURL http://127.0.0.1:4002` (delete it afterwards).
- Local GraphQL: `SQLITE_PATH=timetable.sqlite npx tsx src/server.ts` (port 4000; `pnpm dev` wraps it in `sst shell` for secrets).
  Without the BKK key the realtime refresh fails quietly and answers are schedule-only.
- `npx tsx scripts/try-planner.ts`: the journey planner prototype on the local sqlite (see `shared/docs/planner.md`).
- Deploy: `AWS_PROFILE=akos pnpm run deploy` (runs `check:schema` then `sst deploy --stage production`), Docker (Colima) must be
  running for the import image, `ALERT_EMAIL` exported (the address already subscribed can be read with
  `aws sns list-subscriptions --query "Subscriptions[?Protocol=='email' && contains(TopicArn,'Alerts')].Endpoint" --output text`;
  don't add `| [0]`, its text output carries an extra line that SNS rejects) (the script refuses without it: it keeps the failure emails and the
  budget). **Agents don't deploy unless the owner asks.**

## Traps
- A Lambda that times out gets a new process but keeps `/tmp`. The API's database is 2.3 GB there: `db.ts` clears leftovers before
  it downloads (2026-12-11: half of `/graphql` answered 500 "no space left on device" after an import until that was added).
- The local `timetable.sqlite` (Nov 2026) predates `stop_routes`/`stop_headsigns`; the scripts create them as TEMP tables on
  the read-only connection (slow but works). Production imports have them. It also predates the trains' service days in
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
