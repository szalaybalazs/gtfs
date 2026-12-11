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
- GraphQL: operations in `timetable/gql/*.graphql`, generated Swift in `TimetableAPI/` (`apollo-ios-cli`, config
  `apollo-codegen-config.json`).

## Offline schedule (Models/Schedule/)
- `ScheduleFiles`: where the files are (App Group container, `schedule/`, named by content key, `/` -> `_`), the manifest and the
  `/realtime` request, shared with the widgets. `ScheduleStore` (actor, app only) writes them, `manifest.json`
  last as the switch; check at launch and on becoming active, at most every 30 min. Decodes the packs (BKK + HÉV, trains,
  Volán around Budapest) into one `ScheduleData` and its `RouteBook`, installs the stops snapshot into `StopsSnapshotStore` (which reads the stored file itself at launch), batches
  `/realtime` (same rules as web), returns the offline part of a request plus the stops it doesn't cover.
- `ScheduleDecode` and `ScheduleEngine` mirror `shared/src/schedule/{decode,engine}.ts`, `Models/Planner/` mirrors
  `shared/src/planner/`; keep them in step. There is no test target: parity was checked by compiling those files on macOS with
  small stubs (`LineRef`, `Departure`, `DeparturesRequest`, `TimeFormat`, `RealtimeStatus`) against cases dumped from the shared
  code on the local sqlite (2026-12-11, format 2: every trip of all 9104 routes, 960 departure and last-departure cases, 4552 timetables, 400
  planned journeys, all identical; again for the planner with the walks file and router walks at the ends: 300 queries,
  all identical). The harness lived in a scratch folder; recreate it if either side changes. `WalkRouter.swift` (Apple Maps
  walks at a journey's ends) has no TS twin: the web asks an OpenStreetMap router instead (`shared/src/planner/walks.ts`).
- A stop is answered offline only if `ScheduleData.covers` it (every departure from it is in the packs and the calendar reaches
  far enough); `/realtime` is asked only for `realtimeStops` (BKK's and the HÉV's).
- Realtime is a live subscription: lists call `ScheduleStore.watch(stops)` (through the `DeparturesViewModel.updates`
  hook) and are told when deltas arrive; only the store asks `/realtime`, while someone watches (every 10 s; failures retry
  after 1, 2, 4, 8 s; 5 s timeout; refetch on foreground and network change). `at: null` answers and answers older than the
  one held are ignored; deltas apply for up to 90 s. `departures` never waits for `/realtime` (except pull to refresh).
  One log line per request: `log show --predicate 'subsystem == "BudapestGONE"'` (Console.app on a phone).
  Cancellations age like the deltas (90 s). The web and Android follow the same rules since 2026-12-11 (`shared/src/schedule/realtime.ts`).
- The stop timetable shows scheduled times only (`ScheduleEngine.timetable`, shared: `schedule/timetable.ts`), refreshed
  daily. Trips that end at the stop are left out unless nothing else comes.
  A day menu (7 days) and an "Earlier" toggle (today) sit above it; the "i" by the heading says the times are scheduled.
- `DeparturesViewModel.load`: offline part shown at once; other operators' stops fetched from GraphQL and merged in
  (dedupe by id, sort by time then trip, re-cut by limit/perLine); on failure the offline part (and last good API rows) stay.
- `scheduleURL` user default overrides the origin of `/schedule` and `/realtime` (development only; the widgets read their own
  domain, `….app.widgets`).
- URLSession decodes `Content-Encoding: br` (checked on macOS over HTTPS/HTTP and the iOS 26.5 simulator; not run on iOS 18.2).
  `ScheduleStore.plain` decompresses with the Compression framework if a body ever arrives still compressed.

## Traps
- Routes page (`RoutesView`): no lazy stacks. On iOS 18 (the owner's phone) they make the page scroll down by itself; iOS 26
  doesn't show it. Fixed in 733c704, broken again by b9d524e, restored 2026-11-29.
- Tab root pages use `TabPage` (`Views/TabPage.swift`): standard large title, search field in the content. No
  `.searchable` there: with pull to refresh the page jumped (iOS 18; the cause is inferred).
- Strings: `timetable/Localizable.xcstrings` (en source, hu, pt-PT). When editing it by script, keep Xcode's layout
  (`"key": value`, 2-space indent, keys in `localizedCompare` order with a few hand-added keys at the end) or the diff explodes.
- The simulator available here is iOS 26.5 (`iPhone 17`); deep link to a stop group: `budapestgone://station?id=<stationId>&from=<stopId>`.
- App icon: only `timetable/AppIcon.icon`. Don't add an `AppIcon` set to the asset catalog: iOS 26+ then shows its flat PNGs instead of
  the glass icon. iOS 18 gets a flattened copy Xcode makes. After changing it, redraw web's and Android's: `web/scripts/gen-app-icons.swift`.
