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
  (content-hashed `.br` files, `Content-Encoding: br`, immutable cache), archives every manifest, writes
  `schedule/manifest.json` last (30 s cache), and `history/<time>.json` + `history/latest.json` (what changed per import;
  `latest.json` also carries the append-only service dictionary). The stop dictionary is read back from the previous
  version's stops file. A lifecycle rule expires `schedule/` objects after 60 days; every import re-uploads all files, which
  refreshes their age.
- **CloudFront**: the `Router` serves `/schedule/*` straight from the bucket (`routeBucket`), `/graphql` from the API Gateway
  Lambda, `/realtime` from a function URL, everything else the static web build.
- **GraphQL Lambda** (`src/lambda.ts`, `src/resolvers.ts`): downloads and unpacks the sqlite on cold start (slow, hundreds of MB):
  that is why departures moved to the clients. Still serves trips, alerts, routes, vehicles, search, and departures for
  stops the schedule doesn't cover (Volán/MÁV) and as the clients' fallback. Realtime feeds are mirrored into SQLite TEMP
  tables (`src/realtime.ts`).
- **Realtime Lambda** (`src/realtimeHandler.ts`): `GET /realtime?stops=a,b` (≤ 60, sorted), no SQLite. Shares feed
  fetching/decoding with the GraphQL path (`src/realtimeFeed.ts`). Responses cache 5 s in CloudFront, keyed by query string.
  Clients batch all their stops into one request per refresh cycle.
- **APK Lambda** (`src/apkHandler.ts`): `GET /apk` shows a password form on the page (not browser auth); `POST /apk` checks the
  password (`ApkPassword` secret; a copy in `~/.budapestgone/apk-password.txt`), then a 302 to a 5-minute presigned link for
  `apk/budapestgone.apk` in the bucket (never public). With `json=1` in the form it answers `{url}` instead (the app's
  own updater, which has the password built in). Upload a build: see mobile/AGENTS.md (Release).
- Shared logic, one copy each (keep it that way): line variants + train labels `common/routeVariants.ts` (resolver + route
  table), stop groups `common/stations.ts` (API + snapshot), stops snapshot `common/stopsSnapshot.ts` (publisher).

## Commands (run from server/)
- Type-check: `npx tsc --noEmit -p .` and filter out `.sst/` lines (the SST platform sources fail `noUnusedLocals`). As of
  2026-11-26 `src/resolvers.ts` has 4 known errors from in-progress work (unused import at line 10, `acc`/`stop` implicit any,
  unused `rest`); anything else is new.
- `node scripts/build-schedule.ts [sqlite]`: runs the real publish code in dry-run mode on the local `timetable.sqlite` and prints
  sizes (shards ~785 KB, routes ~1.5 KB, stations ~960 KB brotli; ~1–2.5 min). Uploads nothing.
- `npx tsx scripts/check-schedule-parity.ts`: the web engine vs the GraphQL `departures` resolver on the local sqlite, 704
  schedule-only cases (with the `atLeast` look-ahead to the next day) + 12 with synthetic realtime fed through both paths. Must print
  `716/716 cases identical`. Run after changing the
  resolver, the encoder or either engine. Takes ~45 s (most of it building the schedule).
- `node scripts/check-schedule-stability.ts`: checks that shards stay byte-identical when the dictionaries only grow.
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
- The local `timetable.sqlite` (Nov 2026) predates `stop_routes`/`stop_headsigns`; the scripts create them as TEMP tables on
  the read-only connection (slow but works). Production imports have them.
- The local sqlite is older than production: comparing the local engine with the live API gives different trips (works, replaced
  lines). Compare against the local resolver instead (the parity script does).
- Ports on this Mac: 4000/4001 were taken by other node processes (an old checkout), and `[::1]:4002` by an unrelated Vite app;
  bind and call `127.0.0.1` explicitly.
- `node:sqlite` read-only connections still allow TEMP tables (the realtime mirror relies on it).
- The resolver's `route(id)` returns the canonical route's row, `departures` formats the raw route (same name/colour by
  construction, text colour could differ). The route table follows `departures`.
- `realtime.ts`/`realtimeFeed.ts` hold module state (feed cache, vehicle trip memory); the parity script sets `feeds` directly
  and calls `notifyFeedUpdate` to rebuild the TEMP tables and the handler index.
