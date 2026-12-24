# app/

iOS app "BudapestGONE" (SwiftUI, Swift 5 language mode, min iOS 18.2) + widget extension, Apollo iOS for GraphQL.
Project `timetable.xcodeproj`, scheme `BudapestGONE`. Don't touch signing or build-number settings.

## Build
- With the simulator tools: build scheme `BudapestGONE`, configuration `Release` (~1 min incremental). Release talks to the
  production API; Debug's `API_URL` is `http://localhost:4000`, which on the owner's Mac was an old server without the stops
  snapshot fields, so Debug builds can't show much locally.
- The app target uses a file-system-synchronized folder (`timetable/`): new Swift files there are picked up automatically.
  The widget target lists its sources explicitly in the pbxproj (Network, Transit, APIMapping, DeparturesViewModel, …); code
  it needs must be in those files, or the pbxproj must change. The offline schedule reaches `DeparturesViewModel` through its
  `offline` hook: `ScheduleStore` in the app, `StoredDepartures` in the widgets (decodes only the routes of the stops asked for, for the
  ~30 MB limit; asks the API first when the app hasn't checked the schedule for two days).
- GraphQL: operations in `timetable/gql/*.graphql`, generated Swift in `TimetableAPI/` (`./apollo-ios-cli generate` here, config
  `apollo-codegen-config.json`; works since 2026-12-18, T-29). `gql/schema.graphqls` is the server's schema written out: copy it again (its first
  lines say how) before changing a query. `Coordinates` is a hand-written scalar (`CustomScalars/Coordinates.swift`), not regenerated.

## Offline schedule (Models/Schedule/)
- `ScheduleFiles`: where the files are (App Group container, `schedule/`, named by content key, `/` -> `_`), the manifest and the
  `/realtime` request, shared with the widgets. `ScheduleStore` (actor, app only) writes them, `manifest.json`
  last as the switch; check at launch and on becoming active, at most every 30 min. Decodes the packs (BKK + HÉV, trains,
  Volán around Budapest) into one `ScheduleData` and its `RouteBook`, installs the stops snapshot into `StopsSnapshotStore` (which reads the stored file itself at launch), batches
  `/realtime` (same rules as web), returns the offline part of a request plus the stops it doesn't cover.
- `ScheduleDecode` and `ScheduleEngine` mirror `shared/src/schedule/{decode,engine}.ts`, `Models/Planner/` mirrors
  `shared/src/planner/`; keep them in step. There is no test target: parity is checked by compiling those files on macOS
  with small stubs against cases dumped from the shared code on the local sqlite. `app/parity/engine/run.sh` does it for
  decode + engine (README there; ~30 s, no Xcode build; must end `… lines identical`; 2026-12-11: 9,104 routes, 3,470
  departure, 2,640 last-departure and 416 timetable cases). Its `Stubs.swift` copies `LineRef`, `Departure`,
  `DeparturesRequest`, `TimeFormat`: add a field when the engine starts using one. `WalkRouter.swift` (Apple Maps walks at a
  journey's ends, and every walk's line for the journey's map, `path(_ walk)`: to a metro platform's exit where the walk uses one) has no TS twin: web and Android ask an
  OpenStreetMap router instead (`shared/src/planner/osmFootRouter.ts`).
- Line and trip pages start from the schedule (`ScheduleRoutes.swift`: the resolvers' `directions` and `trip` rules;
  `app/parity/routes/run.sh` compares them, ~1 min, must end `… identical`) and take the API's answer when it comes: description
  and marks (kept in `line-extras-v1`), vehicle, exact path. `TripViewModel` watches the trip's stops on `/realtime` only while
  the API hasn't answered for 1.5 s. Lines the packs have only in part (Volán away from Budapest) may change then.
- A stop is answered offline only if `ScheduleData.covers` it (every departure from it is in the packs and the calendar reaches
  far enough); `/realtime` is asked only for `realtimeStops` (BKK's and the HÉV's).
- Realtime is a live subscription: lists call `ScheduleStore.watch(stops)` (through the `DeparturesViewModel.updates`
  hook) and are told when deltas arrive; only the store asks `/realtime`, while someone watches (every 10 s; failures retry
  after 1, 2, 4, 8 s; 5 s timeout; refetch on foreground and network change). `at: null` answers and answers older than the
  one held are ignored; pages show deltas for up to 10 min (`keepSeconds`: the last known beats the timetable while new ones
  are asked for), plans use them for 90 s. They and the API's last answers (`LastAnswers`: trips, other operators' departures)
  stay in memory only: a swipe in the app switcher must clear live times, and iOS gives no sign of it (tried on iOS 26.5: a
  sleeping app gets no `didDiscardSceneSessions`, keeps its scene id and its `SceneStorage`, just as when iOS ends it).
  `departures` never waits for `/realtime` (except pull to refresh).
  One log line per request: `log show --predicate 'subsystem == "BudapestGONE"'` (Console.app on a phone).
  Cancellations age like the deltas. The web and Android follow the same rules since 2026-12-11 (`shared/src/schedule/realtime.ts`).
- A started journey (T-71): `ActiveJourney` (one, in the standard defaults, `active-journey-v1`) holds its `JourneyViewModel`; rules in
  `Models/Planner/JourneyMode.swift` mirror `shared/src/planner/journeyMode.ts`. The bar is the system's `tabViewBottomAccessory` from iOS
  26.1, a plain one under each tab's pages before (`journeyBarBelow`; hidden while typing). `JourneyActivity` is its Live Activity:
  told at every change of the journey while the app is awake (`show()`),
  asleep it can only go from its first step to its second (the stale date). `JourneyAwake` keeps the app awake during a journey
  (background location, started with the app in front; the position isn't used), so live times, the lock screen and
  `ActiveJourney.warn`'s notifications go on, with `/realtime` asked every 2 minutes while behind (`ScheduleStore.setSlow`; owner, 2026-12-18:
  every 10 s was excessive); `JourneyAwake.behind` stops what only the screen needs (the map's vehicles). iOS ends it at every
  install; the app starts it again when next opened. To see the iOS 18 bar on a newer simulator, put
  a higher version into `JourneyBar.swift`'s checks for a build.
- The stop timetable shows scheduled times only (`ScheduleEngine.timetable`, shared: `schedule/timetable.ts`), refreshed
  daily. Trips that end at the stop are left out unless nothing else comes.
  A day menu (today and the next 6 days, any other day in a calendar behind "Other day") and an "Earlier" toggle (today) sit
  above it; the "i" by the heading says the times are scheduled. The departures' time sheet has pills for today and the
  next two days, and the same calendar.
- `DeparturesViewModel.load`: offline part shown at once; other operators' stops fetched from GraphQL and merged in
  (dedupe by id, sort by time then trip, re-cut by limit/perLine); on failure the offline part (and last good API rows) stay.
- `scheduleURL` user default overrides the origin of `/schedule` and `/realtime` (development only; the widgets read their own
  domain, `….app.widgets`).
- URLSession decodes `Content-Encoding: br` (checked on macOS over HTTPS/HTTP and the iOS 26.5 simulator; not run on iOS 18.2).
  `ScheduleStore.plain` decompresses with the Compression framework if a body ever arrives still compressed.

## Shared with the web by rule, not by code
- Stop search (`Models/Search.swift`): `Search.score` and `Usage` mirror `shared/src/search.ts` and `usage.ts` (same numbers,
  same `usage-v1` JSON in the standard defaults). A stop's page records the visit; `StopsSnapshotStore.search` ranks. The
  Routes tab still has its own simpler ranking.
- Alerts (`Views/Alerts.swift`): `AlertsCache` holds every current alert once (~32 KB, also in Caches) and filters it by line or
  stop; one request for all of them, at most every 5 min, replaces the list. Pages draw what is stored at once (`known`), so
  nothing moves when the answer comes. `ServiceAlert.follow` asks again every 10 min while its `.task` lives.
- What is stored: each fact once, under its own id, in one file per kind; pages filter it and never store their own copy; a new
  answer replaces the whole file. Live times are not stored.
- `Network.fetch` stops its HTTP request when its task is cancelled and throws `CancellationError`: callers must not show
  that as a failure.
- Map layers: `MapLayers.kinds` filters line shapes, vehicles and stops (`MapView.lines(_:of:)`, applied in `stopMarkers`
  before the 150 cap and again in `mapStops`); with every kind on nothing is narrowed.
- The trip page's stats line and map box are worked out in `TripViewModel` when the trip or path arrives, and a station's
  rows are grouped in `StationRows` when they change: not in the views, which redraw every second. The trip's stop list redraws
  only when the vehicle moved on (`TripBody.keepTime`).
- Map sheet (`MapCards.swift`): the system's detents (42% and large), drag and scroll; no buttons or gestures of our own. Its height
  lives in the UIKit sheet only (`SheetControl.swift`): SwiftUI's detent `selection` binding drifted from the real sheet on iOS 18
  (a row tapped mid-flick left the page low). A pushed page raises it with `animateChanges`; at full height the sheet is
  `isModalInPresentation`, or a hard flick down (≈4,400 pt/s) started a dismissal that was called off and sprang back to full.
- Main thread: `Network` parses answers on its own queue (one at a time: URLSession's delegate needs the order); a hidden Map tab
  knows it by `tabShown` and asks for nothing. `HangReports` keeps MetricKit's last 10 hang reports in Application Support/hangs.

- The vehicle you are on as a journey's start (T-81, T-82): `VehicleFinder` compares the phone's track with the vehicles' reports at the reports' own
  times (`VehicleMatch`, no state; `app/parity/vehicle/run.sh` tries it on a minute of live positions). Metro: the trains that just left the
  stations nearby. The planner's `aboard` is in `app/parity/planner/run.sh`. Such a journey's first ride is marked `caught`.

- Labels on a journey's map (`AppMapView.placeLabels`) run on every frame the map moves: a line's label keeps its place on the line and moves only when it
  has to. The web and Android have the same rule (`journeyLabels`, `places`). Exits show from `nearMetres` (`EXIT_ZOOM`).
- Metro exits on a journey's map (`JourneyMap.exits`, `inside`) and where to stand on the train (`MetroDoors`, M2 to M4; `MetroDoors.gaps` must be empty): T-92, T-93.

## Traps
- Routes page (`RoutesView`): no lazy stacks. On iOS 18 (the owner's phone) they make the page scroll down by itself; iOS 26
  doesn't show it. Fixed in 733c704, broken again by b9d524e, restored 2026-11-29.
- Tab root pages use `TabPage` (`Views/TabPage.swift`): standard large title, search field in the content. No
  `.searchable` there: with pull to refresh the page jumped (iOS 18; the cause is inferred).
- Strings: `timetable/Localizable.xcstrings` (en source, hu, pt-PT). Texts whose English the web and Android also have take their
  translations from `shared/src/i18n*.ts`: change them there, then from `server/` run `npx tsx ../shared/scripts/sync-ios-strings.ts`
  (`--check` only compares). Only what the iPhone alone says is written here. When editing it by script, keep Xcode's layout
  (`"key": value`, 2-space indent, keys in `localizedCompare` order with a few hand-added keys at the end) or the diff explodes.
- The simulator available here is iOS 26.5 (`iPhone 17`); deep link to a stop group: `budapestgone://station?id=<stationId>&from=<stopId>`.
- Rolling digits are the system's (`.numericText`, the owner's choice; always from above): SwiftUI draws each frame on the main thread
  (simulator: one number 8 % of it, five 16 %, sixty 36 %, plain text 2 %). So only through `RollingText`, which rolls where it is seen,
  and clocks tick together (`TimelineView(.seconds)`). Settings > Number test shows the cost on a phone.
- App icon: only `timetable/AppIcon.icon`. Don't add an `AppIcon` set to the asset catalog: iOS 26+ then shows its flat PNGs instead of
  the glass icon. iOS 18 gets a flattened copy Xcode makes. After changing it, redraw web's and Android's: `web/scripts/gen-app-icons.swift`.
