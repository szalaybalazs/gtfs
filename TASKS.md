# Tasks

The project's task list. One section per task, newest at the bottom. IDs are never reused.
Status: `todo`, `doing`, `done`. When a task is done, change its status and leave it here.

## T-1: Share the offline schedule with the iOS widgets

- **Status:** todo
- **Added:** 2026-11-26
- **Area:** `app/` (widgets, `Models/Schedule/`)
- **Problem:** the widgets are a separate process and cannot read the app's stored schedule files, so they still call the API
  and can hit a Lambda cold start.
- **Idea:** store the schedule in an App Group container that both the app and the widgets can read, and have the widgets use the
  same departures engine, with realtime from `/realtime`.
- **Done when:** a widget shows departures from the stored schedule, and still works when `/realtime` is unreachable.

## T-2: Line shapes on the map without a connection

- **Status:** done (2026-11-26): published as `schedule/lines/`, loaded by iOS and web; needs a deploy and a new import
- **Added:** 2026-11-26
- **Area:** `app/` (`ViewModels/MapViewModel.swift`), possibly `server/` (publisher) and `web/`
- **Problem:** line shapes come from the API (`routeLines`). They are not in the offline files, so offline they show only if
  the map's Lines layer was loaded once before (a cached copy, which iOS may purge). Check the web app for the same gap.
- **Idea:** publish the shapes as one more content-hashed file with the offline schedule. Measure its size first (storage and
  download).
- **Done when:** a freshly installed app that has downloaded the schedule shows line shapes in airplane mode.

## T-3: Line pages, trips and the timetable offline

- **Status:** todo
- **Added:** 2026-11-26
- **Area:** `app/` (`RouteDetailsViewModel`, `TripViewModel`, `StopTimetable`), `web/`
- **Problem:** these screens call the API, so they fail offline and can hit a Lambda cold start. Check the web app too.
- **Idea:** derive stop sequences, trips and timetables from the route shards and the stops snapshot. Road shapes (see T-2) and
  line descriptions are not in the files; realtime and vehicles still need a connection.
- **Done when:** a line page, a trip and a stop's timetable open in airplane mode from the stored files.
- **Why:** departures, stops, station pages and the lines list already come from the stored files (instant, offline, no
  Lambda compute). These three screens are what still waits for the API Lambda, whose cold start was p50 13.8 s
  (`server/docs/baseline-2026-11-26.md`).
- **Read first:** root and per-folder `AGENTS.md`, then `server/docs/schedule-format.md`.
- **Where to look:**
  - Data: `server/src/common/schedule.ts` (encoder), `server/src/common/stopsSnapshot.ts` (names, positions).
  - Engines to extend: `web/src/lib/schedule/` (`decode.ts`, `engine.ts`, `store.ts`);
    `app/timetable/Models/Schedule/` and `Models/StopsSnapshotStore.swift`.
  - iOS callers of the API: `ViewModels/RouteDetailsViewModel.swift` (`RouteByIdQuery`), `ViewModels/TripViewModel.swift`
    (`TripQuery`, `TripPathQuery`, `TripVehicleQuery`), `Views/StopTimetable.swift` (`TimetableQuery`; `ViewModels/TimetableViewModel.swift`).
  - Web: `web/src/pages/RouteDetailsPage.tsx`, `web/src/components/Timetable.tsx`, `web/src/lib/useTimetable.ts`, the trip page.
  - Server semantics to match: the `route`, `trip` and `timetable` resolvers in `server/src/resolvers.ts`.
- **Watch for:** keep realtime behaviour (`/realtime` deltas; vehicles stay online-only); a trip can call at a stop twice;
  an expired calendar must fall back to the API; extend `server/scripts/check-schedule-parity.ts` to the new queries.
  No paid AWS tier; measure any new file's size before adding it.

## T-4: Lines view lags at busy stops (iOS)

- **Status:** todo
- **Added:** 2026-11-26
- **Area:** `app/timetable/Views/StationDetailView.swift` (`viewSwitch`, `departureRows`), `Views/Theme.swift` (`RowList`),
  `Views/DepartureRows.swift` (`LineBoardRow`, `LineBoardGrouping`)
- **Problem:** at a very busy stop (Kálvin tér) switching to the lines (aggregate) view stutters. Switching to the time-ordered
  list is fine.
- **Keep:** the original switch animation (`withAnimation(.spring)` around the mode change: rows move with the card). The owner
  wants that feel; the code is back to it.
- **Likely causes (read from the code, not profiled):** the board's `RowList` is a non-lazy `VStack`, so all rows are built and
  animated at once; the request changes too (limit 300, 4 per line), so rows arrive during the transition;
  `LineBoardGrouping.rows` regroups and sorts every second inside the `TimelineView`.
- **Did not work (2026-11-26):**
  1. Lazy board rows (`RowList(lazy: true)`), no animation on the switch (only the dot), `.id(board)` on the rows: the
     transition was gone.
  2. The same, plus a cross-fade of the two lists (`ZStack`, `.transition(.opacity)`, `.animation(value: board)`): lost the
     feel of the original.
- **Not measured:** whether either attempt removed the lag on a device. Profile with Instruments before the next attempt.
- **Done when:** the switch at Kálvin tér is smooth on the owner's phone and looks like the original animation.
