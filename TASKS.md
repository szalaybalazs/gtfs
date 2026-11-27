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
  - Engines to extend: `shared/src/schedule/` (`decode.ts`, `engine.ts`, `store.ts`);
    `app/timetable/Models/Schedule/` and `Models/StopsSnapshotStore.swift`.
  - iOS callers of the API: `ViewModels/RouteDetailsViewModel.swift` (`RouteByIdQuery`), `ViewModels/TripViewModel.swift`
    (`TripQuery`, `TripPathQuery`, `TripVehicleQuery`), `Views/StopTimetable.swift` (`TimetableQuery`; `ViewModels/TimetableViewModel.swift`).
  - Web: `web/src/pages/RouteDetailsPage.tsx`, `web/src/components/Timetable.tsx`, `shared/src/useTimetable.ts`, the trip page.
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

## T-5: Make the map's bottom sheets intuitive (iOS)

- **Status:** done (2026-11-27, tested and deployed by the owner): web approved; iOS ported (shared `VehicleHeader`/`TripHeader`/`StopHeader` in `Views/HeaderCards.swift`, one sheet whose header stays while `TripBody`/embedded `StationDetailView` grow under it, `latestDelay`, newest-report age, Trip details, Stop details + platform minimap, slate unassigned vehicles). round 2 after the owner's try: Close text button that closes from any size, stable small-sheet height (reserved rows, animated), stop page prefetched hidden under the small card, layers/locate fixed bottom right (the sheet covers them), favourites runs keyed per departure, map badges grow/fade in place, low-floor marker setting respected. Round 3/4: BKK's single via from the schedule's stop headsigns (`viaOf`/`currentVia`); the sheet's page is always mounted and only the header+button set its height, against a one-frame freeze when pulling up/down (cause inferred from code, not profiled). Round 5 (measured in the simulator with a frame logger): a hidden page ticking every second cost 33-50 ms per second; pulling up laid out the page from zero height (trip: 250-600 ms incl. its mini map, stop: ~385 ms). Now the page is laid out at full size and only hidden, its clocks pause while hidden, sheet lists are lazy: pulling up the trip sheet ~110 ms in the simulator; the stop sheet not re-measured. Release build passes; round 2 not yet checked on a device
- **Added:** 2026-11-26
- **Area:** `app/timetable/Views/MapCards.swift` (`MapCardSheet`, `CardLayout`, `StopCard`, `VehicleCard`),
  `Views/TripView.swift` (`header`), `Views/TripMap.swift` (`TripVehicleCard`), `Views/StationDetailView.swift`,
  `Views/RefreshedAge.swift`
- **Key thing to fix:** the update age on the small vehicle sheet and on the pulled-up trip page must match: it is one value
  (the time of the vehicle's last position report, `vehicle.updated`), fetched twice.
  - The small sheet takes it from the map's vehicles query, the trip page from its own vehicle query (`TripViewModel`).
    Both refresh every 10 s, each on its own timer.
  - The map ignores a report older than the one it holds; the trip page accepts it, so its age can jump up.
  - The delay ("on time" / "3 min late") comes from the trip's realtime stop times and shows no age.
  - Not measured: how far the two ages differ on a device.
- **Problem, stops and stations:** the small sheet shows the name and line badges, then pulling it up shows a different layout
  with the name again. The badges are already on the map; the bigger ones in the sheet do not fit many more.
- **Idea, stops and stations:** the small sheet *is* the top of the station page: its info card (name, number of stops and
  lines, line types). Pulling up reveals the rest of the same page. Applies to stations and single stops (platforms).
- **Problem, vehicles:** the small sheet shows the vehicle (line and destination in the header bar, which the owner finds
  wrong there; model, delay, update age). Pulled up it becomes the trip page: the same age and delay, plus destination, "via"
  stops, duration, length and stop count, with the vehicle's own card further down.
- **Idea, vehicles (not decided):** move the vehicle info into the trip's top card, so the top card matches the small sheet,
  and move the trip figures (duration, length, stops) to where the vehicle card is now.
- **Done when:** pulling a sheet up continues what the small sheet showed, and the small sheet and the trip page show the same update age.

## T-6: Decide where the via line belongs

- **Status:** todo
- **Added:** 2026-11-26
- **Area:** `web/` (`components/VehicleInfoCard.tsx`, `pages/TripPage.tsx`), `app/` (`Views/HeaderCards.swift`, `Views/TripView.swift`)
- **Problem:** BKK's via ("heading ▸ via") sits in the top card of a vehicle, but it is rarely relevant there. Moving it to Trip
  details is the obvious alternative, yet by the time the user reaches the details they have already read the stop list, which
  shows the same thing.
- **Options:** keep it in the card; move it to Trip details; show it only where there is no stop list (the map's small sheet);
  drop it.
- **Done when:** a place is chosen (or it is removed) and web and iOS match.

## T-7: Two search radii for "nearby"

- **Status:** todo
- **Added:** 2026-11-26
- **Area:** `web/` (`lib/nearbyRadius.ts`, `lib/aimRange.ts`, `pages/SettingsPage.tsx`, `pages/HomePage.tsx`, `pages/NearbyDeparturesPage.tsx`), `app/` (check what Home uses)
- **Problem:** the web has two separate search radii. Settings has one (default 1 km), which limits the nearby stops on Home.
  The Nearby tab has its own range (default 500 m). It is not clear what the Settings one affects. The Stops page needs
  neither: it lists every stop, nearest first.
- **Options:** keep both and say in Settings that it applies to Home; make Home use the Nearby range; drop the Settings one,
  since Home shows only the nearest few anyway.
- **Done when:** a choice is made, and it is clear in the app what each radius affects.

## T-8: Show BKK's exact reason on service alerts

- **Status:** todo (on hold: code wording kept for now)
- **Added:** 2026-11-26
- **Area:** `server/src/alerts.ts`
- **Problem:** the alerts feed carries no reason text, only a `cause` code, and most notices have none (66 of 104). We write a
  generic sentence per code, so some notices show no reason, or a vaguer one than BKK's page.
- **Idea:** read the reason from `m.bkkinfo.hu/zavarok/<id>` and `/en/zavarok/<id>`, cached per notice. Costs extra requests
  and depends on the page layout; weigh that first. Findings are in the comment above `CAUSES`.
- **Done when:** notices 154088 and 148130 (or current equivalents) show the same reason as BKK's page.


## T-9: Android app (React Native + Expo): plan

- **Status:** doing
- **Added:** 2026-11-27
- **Area:** new `shared/` and `mobile/`, `web/src/lib`
- **Decision:** React Native with Expo, sharing logic with the web app. Measured on the Android emulator (release builds,
  40-row departures list): React Native 156 ms to content, Kotlin Compose 154 ms; React Native uses 55 MB vs 27 MB memory and a
  21 MB vs 1.2 MB APK. The departures engine takes 6 ms to index the whole schedule and 1-3 ms per stop, so speed did not decide
  it. React Native wins because the engine and most of `web/src/lib` are shared (one engine, no third parity target).
- **Shape:**
  - `shared/`: TypeScript used by web and mobile. The schedule engine, GraphQL strings and types, i18n tables, favourites and
    settings stores, search, time/countdown/geo, `useDepartures`, and the pure parts now inside components (favourite runs,
    line board grouping, timetable grouping, alert text parsing). Browser APIs go behind a small platform interface set at
    start-up: sync key-value storage, schedule file storage, API origin, app foreground events.
  - `web/`: keeps its own UI (DOM, Tailwind, maplibre-gl) and supplies the web platform (localStorage, IndexedDB).
  - `mobile/`: Expo Router (native stack + bottom tabs), `@maplibre/maplibre-react-native`, `expo-location` (position and
    compass heading), `expo-file-system` for the schedule, `expo-sqlite/kv-store` for settings, TanStack Query as on web.
  - UI is written twice (DOM vs native views). react-native-web was rejected: it would mean rewriting a working web UI and
    loses its Tailwind/maplibre-gl layer.
- **Risks to check early:** brotli `.br` schedule files (Android's HTTP stack doesn't undo `Content-Encoding: br` the way
  browsers do), `TextDecoder` and `Intl.DateTimeFormat` with a time zone on Hermes, disk space for native builds (~3 GB).
- **Shipping:** Expo is only the build tooling. The result is a normal signed APK (`./gradlew assembleRelease` with a
  personal keystore kept outside the repo), installed by hand; the phone needs no Expo app. Keep the keystore safe: an
  update must be signed with the same key.
- **Order:** T-10 → T-11 → T-12 … T-16. Each ends with a check on the emulator (`emulator -avd gone`).

## T-10: Move portable web code into `shared/`

- **Status:** done (2026-11-27): 37 modules moved; web builds, Home and a station page checked in the browser (offline
  schedule from IndexedDB, nearby departures), parity 612/612, `check-realtime-now` and `check-line-variants` pass, the SST
  build command runs. `server/` stays its own pnpm project (`server/pnpm-workspace.yaml`). The pure logic inside components
  (favourite runs, line board grouping, timetable grouping, alert text) moves when the mobile screens need it (T-12).
- **Added:** 2026-11-27
- **Area:** `web/src/lib`, new `shared/`, root `pnpm-workspace.yaml`, `server/scripts/check-schedule-parity.ts`,
  `web/scripts/*`, `server/sst.config.ts` (web build), `app/AGENTS.md` (engine path)
- **Do:** pnpm workspace with `web`, `shared`, `mobile`. Move pure modules first, then put localStorage/IndexedDB/fetch/
  `import.meta.env`/`document` behind a platform interface that web installs in `main.tsx`. Pull the pure logic out of
  `FavoriteCards`, `LineBoard`, `Timetable`, `AlertDescription`, `Departures`, `AfterFilter` (`budapestTime`, `nextDays`).
- **Done when:** web builds and behaves the same (dev server + a click through Home, a station, a trip, the map), the parity
  check prints 612/612, `check-realtime-now` and `check-line-variants` pass, and the SST web build still works.

## T-11: Mobile skeleton with the offline schedule and Home

- **Status:** done (2026-11-27): on the emulator the schedule downloads (brotli undone in JS) and is stored as files; Home
  shows favourites (cards with their next departures, line tiles) and nearby stop groups from the stops snapshot; Nearby
  lists live departures; Budapest times on Hermes (checked with the device in London time); a release APK (33 MB, arm64)
  in airplane mode shows departures from the stored schedule. Adding favourites comes with the star sheet (T-12).
- **Added:** 2026-11-27
- **Area:** `mobile/`
- **Do:** Expo app (package `com.budapestgone.app`, scheme `budapestgone`), tabs Home / Stops / Routes / Map / Nearby, theme,
  i18n (en/hu/pt), schedule download into files with realtime, favourites and nearby stops on Home.
- **Done when:** on the emulator a fresh install downloads the schedule and Home shows nearby departures from it, also in
  airplane mode.

## T-12: Stops, lines, stop group, platform and line pages

- **Status:** done (2026-11-27): Stops, Routes (chips, search, multi-select → Lines), stop group and platform pages (line board /
  timeline, time picker, Earlier, arrivals, timetable, star sheet), line page (stop picker, swap), alerts banner/sheet/page,
  pull to refresh, rolling digits on Reanimated. Logic shared with web: alerts, afterTime, lineBoard, timetableGrid, stationPage.
  Stop group pages (web too) load from the stored stops snapshot.
- **Added:** 2026-11-27
- **Area:** `mobile/`
- **Do:** Stops (search, nearby, frecency), Routes (category chips, search, multi-select → Lines), StationPage (line board /
  timeline, `?lines=`), StopPage, RouteDetails (stop picker, swap direction), time picker, timetable, favourite sheet, alerts.
  Pull-to-refresh with `fresh=1` (as iOS).
  Rolling countdown digits (web `RollingNumber`, iOS `.contentTransition(.numericText())`): build on Reanimated so the
  digits roll on the UI thread, not with JS timers; the owner worries the web version could be janky. Respect the
  "Animate numbers" setting and reduced motion.

## T-13: Map and trip page

- **Status:** done (2026-11-27): Map tab (recoloured basemap, groups/platforms by zoom, gliding vehicles, line shapes, layers,
  locate/follow, rotation + compass), trip page with mini map and full trip map. Shared: basemapStyle, mapData, trip. Not yet:
  pulling the map's bottom card up into the full page (it has a button instead).
- **Added:** 2026-11-27
- **Area:** `mobile/`
- **Do:** MapLibre with the recoloured OpenFreeMap basemap, stop groups/platforms by zoom, vehicles gliding along paths,
  line shapes from the schedule, layers menu, bottom sheet with station/trip. Trip page with live stop times and mini map.
  From iOS: map rotation with a compass button and a follow-me button.

## T-14: Nearby with compass aim

- **Status:** done (2026-11-27): compass aim on Nearby (expo-location heading, cone, freeze, range/width, aim drawing). Not checked
  with a real compass (emulator only).
- **Added:** 2026-11-27
- **Area:** `mobile/`
- **Do:** Nearby departures, aim cone from `expo-location` heading, range/width settings, aim map.

## T-15: Settings and favourites editing

- **Status:** done (2026-11-27): Settings (theme, language, radius, animate numbers, default stop group view, legend, favourites
  copy/paste/clear, offline schedule size and re-download, add widget), favourites reorder and delete (web still has neither).
- **Added:** 2026-11-27
- **Area:** `mobile/`, maybe `web/`
- **Do:** all web settings plus iOS's default stop-group view; favourites export/import via clipboard; drag-to-reorder and
  delete favourites (iOS has it, web doesn't: add to web too if cheap).

## T-16: Android home-screen widget and deep links

- **Status:** doing (2026-11-27): the widget shows the first two favourites with clock times from the stored schedule + realtime,
  redraws when the app goes to the background and on ↻, added from Settings; deep links budapestgone://station?id=… work.
  Left: picking which favourites (configuration screen); checked only on the emulator.
- **Added:** 2026-11-27
- **Area:** `mobile/`
- **Do:** a widget like iOS "Departures" (two favourites, countdowns), configured by picking favourites. Prefer
  `react-native-android-widget` (widget UI in JS, renders from a headless task, so it can use the shared engine and the stored
  schedule: what T-1 wants on iOS). Deep link `budapestgone://station?id=&from=&lines=` as on iOS.
- **Check:** Android limits widget updates (≥30 min periodic); countdowns may need a minute-tick alarm or text that doesn't
  need ticking. Measure battery/network cost first.
