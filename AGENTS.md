# BudapestGONE (gtfs)

A Budapest public-transport timetable app. It has to show departures as soon as it is opened.

## Folders
- `server/`: AWS (SST). A scheduled import builds the timetable and publishes files to S3; Lambdas serve what can't be static. See `server/AGENTS.md`.
- `shared/`: TypeScript shared by `web/` and `mobile/`: offline schedule engine, API, i18n, favourites, settings.
  See `shared/AGENTS.md`.
- `web/`: React PWA. See `web/AGENTS.md`.
- `app/`: iOS app and widgets (SwiftUI). See `app/AGENTS.md`.
- `mobile/`: Android app (React Native + Expo), being ported from the web app (TASKS.md T-9 …). See `mobile/AGENTS.md`.

## How departures work
Scheduled times come from static files on CloudFront (`/schedule/…`), and each client computes departures itself
(web and Android: `shared/src/schedule/`; iOS: its Swift port).
Only realtime changes come from a small Lambda (`/realtime`). The byte-level spec is `server/docs/schedule-format.md`.
The web and iOS engines and the server resolver must agree: after changing any of them, run the parity check described in
`server/AGENTS.md`.

## Rules
- **No paid AWS tier, anywhere.** No provisioned concurrency, no CloudWatch custom metrics or alarms (billed per item).
  Log one JSON line per event instead (`server/src/common/log.ts`). Weigh compute, requests and download size in every design.
- **Prefer changing our own processes** over bending a feature around existing infrastructure.
- **One user (the owner):** no backward compatibility with older app or API versions is needed.
- **Secrets:** `server/gtfs/config.json` holds API keys. Never print or copy them.
- **Mobile data:** ask before downloading GTFS zips or anything large. A local `server/timetable.sqlite` is usually there.
- **Visual testing** (screenshots, clicking through apps) only when nothing cheaper can verify the change: it is expensive.
- **Commits:** no Claude attribution lines.
- **Tasks:** tickets live in `TASKS.md`.
