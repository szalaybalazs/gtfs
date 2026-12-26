# Tasks

The project's task list. One section per task, newest at the bottom. IDs are never reused.
Status: `todo`, `doing`, `done`. When a task is done, change its status and leave it here.

## Where things stand (2026-12-17)

**Done 2026-12-16/17** (T-3, T-54 to T-71; merged into `main`, not deployed, no APK released): journey mode on all three apps, line and trip
pages from the stored timetable, live times kept 10 min with their age, calmer planner, finer line shapes, Volán's stops merged into
BKK's, a small iOS widget. Reviewed by Gemini; the real findings are fixed.

**Decided by the owner:**
- Journey: native sheet on iOS (grows out of the bar from 26.1, plain on 18), an ordinary page on Android, a sheet on the web. The web's
  journey mode stays for now, may go later.
- One button, "Other ways on"; "End journey" under the journey; the lock screen shows whole minutes, no age of the times.
- The hurry notice goes once it can't help, and is never on a started journey.
- One delay rule everywhere (under a minute is on time). Each fact is stored once. Live times are not kept after a swipe away.
- The map doesn't move when a sheet opens. A place on the map is picked with OK in the title bar, no panel.

**Next:**
1. Try the Android build by hand (MIUI refuses installs over USB; the APK of 2026-12-17 is in the phone's Downloads): journey page, its
   notification, earlier departures, the hurry notice. The web's journey changes haven't been seen on screen either.
2. Ride a real journey with a change.
3. Deploy and import: the shapes (T-63) and merged stops (T-64) wait for it. Favourites on merged Volán stops must be saved again.
4. T-72's rest (VoiceOver names, touch areas, contrast), T-74, T-73, T-75's rest. Done 2026-12-18: T-29, T-30, T-59, T-71's iOS warnings (after a deploy and an import
   for T-30 and T-59; the warnings need a ride).

## T-1: Share the offline schedule with the iOS widgets

- **Status:** done (2026-12-11): the schedule lives in the App Group container, the widgets decode the lines they need from it
  (+2.5 MB of memory in the simulator); checked there with `/realtime` unreachable, not yet on the phone
- **Added:** 2026-11-26
- **Area:** `app/` (widgets, `Models/Schedule/`)
- **Problem:** the app itself has the offline schedule. Its widgets don't: they are a separate process and cannot read the app's
  stored files, so they still call the API and can hit a Lambda cold start. (Android's widget already reads the stored schedule.)
- **Idea:** store the schedule in an App Group container that both the app and the widgets can read, and have the widgets use the
  same departures engine, with realtime from `/realtime`.
- **Done when:** a widget shows departures from the stored schedule, and still works when `/realtime` is unreachable.

## T-2: Line shapes on the map without a connection

- **Status:** done (2026-11-26): published as `schedule/lines/`, loaded by iOS and web. 2026-12-11: trains (whole country) in the same
  file, Volán in `schedule/regional/`, downloaded only when that layer is on; needs a deploy and a new import
- **Added:** 2026-11-26
- **Area:** `app/` (`ViewModels/MapViewModel.swift`), possibly `server/` (publisher) and `web/`
- **Problem:** line shapes come from the API (`routeLines`). They are not in the offline files, so offline they show only if
  the map's Lines layer was loaded once before (a cached copy, which iOS may purge). Check the web app for the same gap.
- **Idea:** publish the shapes as one more content-hashed file with the offline schedule. Measure its size first (storage and
  download).
- **Done when:** a freshly installed app that has downloaded the schedule shows line shapes in airplane mode.

## T-3: Line pages, trips and the timetable offline

- **Status:** doing: iOS done (stop timetable 2026-11-29, T-19; line and trip pages 2026-12-16, `ScheduleRoutes.swift`,
  compared with the resolvers by `app/parity/routes/run.sh`); web and Android 2026-12-16 (T-58), not tried in airplane mode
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

- **Status:** doing (2026-12-11): favourites are picked per widget in a configuration screen; not run on a phone yet (T-39).
  Before that (2026-11-27): the widget shows the first two favourites with clock times from the stored schedule + realtime,
  redraws when the app goes to the background and on ↻, added from Settings; deep links budapestgone://station?id=… work.
- **Added:** 2026-11-27
- **Area:** `mobile/`
- **Do:** a widget like iOS "Departures" (two favourites, countdowns), configured by picking favourites. Prefer
  `react-native-android-widget` (widget UI in JS, renders from a headless task, so it can use the shared engine and the stored
  schedule: what T-1 wants on iOS). Deep link `budapestgone://station?id=&from=&lines=` as on iOS.
- **Check:** Android limits widget updates (≥30 min periodic); countdowns may need a minute-tick alarm or text that doesn't
  need ticking. Measure battery/network cost first.

## T-17: Android splash screen

- **Status:** todo
- **Added:** 2026-11-28
- **Area:** `mobile/`
- **Problem:** the Expo template's splash screen was removed; the app has none of its own.
- **Do:** consider adding one later.

## T-18: Timetable colours for several lines at one stop

- **Status:** done (found 2026-12-18): timetables use one fixed palette (`TIMETABLE_PALETTE`, commit f04618d), no variations of the route colour any more
- **Added:** 2026-11-28
- **Area:** `shared/src/lineVariants.ts`, iOS `LineVariants.swift`, timetable views
- **Problem:** lines of one colour get variations of that route colour, and there is not enough contrast between them.
- **Do:** drop the variations and rework how the lines are told apart.

## T-19: Timetable view without realtime data

- **Status:** done (iOS 2026-11-29, web and Android 2026-12-11): scheduled times only, from the offline schedule
- **Added:** 2026-11-28
- **Area:** timetable views (web, iOS, Android)
- **Idea:** consider showing only scheduled times there. The timetable is read for the pattern you can rely on in the long run,
  not for one trip in the next few minutes or hour, and the realtime icon is bothering.
- **Open:** a view with realtime might still be worth keeping (and what it means offline). Undecided.

## T-20: Pick several lines, then one stop's departures

- **Status:** todo
- **Added:** 2026-11-28
- **Area:** Routes page and departures (web has a multi-select, not good for several routes), iOS, Android
- **Do:** long-press lines on Routes to select several (iOS also gets a select icon). Then a normal departure view: pick a stop
  among all stops served by any of the chosen lines, and show all their departures from it in the relevant direction. For now
  it is enough if the lines share a platform; if they share none, say these are very different routes.

## T-21: iOS: no title in the top bar on Routes

- **Status:** done (2026-11-29, confirmed by the owner): standard large title and search field, as on Stops
- **Added:** 2026-11-28
- **Area:** `app/` (Routes tab)
- **Problem:** after scrolling down, Home and Stops show their title in the top bar; Routes doesn't.

## T-22: Web (PWA): the tab bar is replaced on each navigation

- **Status:** todo
- **Added:** 2026-11-28
- **Area:** `web/` (layout, page transitions)
- **Problem:** each screen replaces the whole view, the bottom menu bar included, so going back brings in a new bar.
- **Do:** keep the bar in place while pages change. Effort unknown.

## T-23: iOS: stop page stays on scheduled times although the server is reachable

- **Status:** done (2026-11-29): live subscription; the owner believes it is fixed. If it recurs, read the `realtime` log lines
- **Added:** 2026-11-28
- **Area:** `app/` (`ScheduleStore.swift`, `DeparturesViewModel.swift`, `StationDetailView.swift`); `shared/src/schedule/`
  has the same realtime rules; maybe `server/src/realtimeHandler.ts`
- **Report:** first open, Home favourites fast. Opening a platform page then showed scheduled-only departures for a long time
  (server reachable, not a cold start) until a pull-to-refresh. A tapped departure's trip had realtime; after going back the
  stop page maybe still showed scheduled times (owner unsure, it may update at once). Not reproducible on demand.
- **How it works:**
  - `StationDetailView.swift:101-104` `.task(id: request)` runs `DeparturesViewModel.run`: `load`, sleep 10 s, repeat
    (`DeparturesViewModel.swift:39-45`; its comment says 30 s, the constant at :32 is 10). Home cards use the same loop, one
    model per favourite (`FavoriteViews.swift:251`). Leaving a page cancels its loop; returning restarts it with an immediate `load`.
  - `load` (`DeparturesViewModel.swift:111-137`) shows the schedule plus the deltas at hand, then awaits `pending` (:131) and
    recomputes. The loop cannot start its next cycle until `pending` ends.
  - `ScheduleStore.realtimeNow` (`ScheduleStore.swift:289-323`): deltas fresh for 8 s (:280), dropped after 90 s (:317);
    a stop whose request is out joins it and sends nothing new (:296-297).
  - `runRealtimeBatch` (:326-354) adds every stop asked in the last 30 s (so Home's, right after leaving Home), cuts into
    chunks of 60, and applies nothing until all chunks have finished (:340). A failed chunk is silent (:348): no log, retry
    only by the next cycle, nothing in the UI.
  - `/realtime` has a 20 s idle timeout (:82) and no overall limit short of URLSession's default.
  - Pull to refresh (`StationDetailView.swift:96`) takes another path: `fetchFresh` (:259, :357-373) ignores `rtInFlight`,
    sends `fresh=1` (separate CloudFront entry, server waits up to 5 s for BKK).
  - The trip page asks GraphQL (`TripViewModel.swift:62`), not `/realtime`: realtime there says nothing about `/realtime`,
    and it does not warm the stop page's deltas. After more than 90 s on it, the stop page starts from the schedule until
    the new answer lands.
- **Hypotheses** (none confirmed):
  1. An empty but successful answer wipes good deltas: with no feed younger than 90 s the Lambda returns 200,
     `at: null`, `u: []` (`realtimeHandler.ts:63`, cached 3 s). The client ignores `at`, stores empty lists with a new
     timestamp (`ScheduleStore.swift:351`) and so shows scheduled times. Lambda instances have separate feed caches
     (`realtimeFeed.ts:275`, 2 s wait for a due refresh, up to 8 s BKK fetch when missing/old), and a failing instance
     could keep answering like this. `shared/src/schedule/realtime.ts` `fetchChunk` does the same.
  2. A stalled request (dead reused connection after resume or a network change, one slow chunk) holds its stops in
     `rtInFlight`: every caller joins it and the page's loop waits, for 20 s or more; repeated stalls keep it scheduled.
     Pull to refresh bypasses this, which fits the report.
  3. Repeated non-200s (throttling with `concurrency: { reserved: 10 }`, `sst.config.ts:187`; 5xx) fail silently every cycle.
  4. Less likely: actor contention. `ScheduleStore.check` decodes a new schedule on the actor (:169), delaying departures
     right after an update; that would delay the whole list, not only realtime. An older batch finishing after a newer or
     forced answer can also overwrite it (no ordering check at :351 / :370), but only until the next cycle.
  - Looked at, no fault found: the `.task(id:)` restart when the station or request changes, `rtInFlight` clean-up, row
    updates (`RowList` rows get the new values; a 1 s `TimelineView` redraws, 3600 s only under a collapsed map card).
- **Next:** log one line per `/realtime` request (stops, duration, status, `at`, row count) to tell 1-3 apart; check the
  Lambda's logs for `trips refresh failed` and throttles around an occurrence. Candidates for the redesign: ignore `at: null`
  answers (keep the last deltas), a short request timeout for `/realtime`, apply chunks as they arrive.
- **Suggested fix** (proposed 2026-11-29, not agreed, no code changed): live subscription. One realtime store in
  `ScheduleStore` polls while any page watches a stop and pushes new deltas to every watcher, whoever asked; pages stop
  asking and waiting. 5 s request timeout, retries after 1, 2, 4, then every 8 s, refetch when the app returns or the network
  comes back, ignore `at: null` answers, apply chunks as they arrive, log one line per request. About 1-2 hours.
  Smaller alternative (about 20 minutes): keep the per-page loop, with the timeout, a 2 s retry, `at: null`, chunks and log.
- **Waiting for:** Gemini's analysis of the iOS code (`gemini/budapestgone-ios.zip`) and its suggestion; decide after that.

## T-24: Android: swapping direction on M2 quit the app

- **Status:** done (2026-11-29): reproduced and fixed on the emulator (release build); not yet checked on the phone
- **Added:** 2026-11-28
- **Area:** `mobile/` (`components/StationStops.tsx`, line page `route/[id].tsx`)
- **Cause:** quick direction swaps crashed in `libmaplibre.so` (SIGSEGV, null pointer): the platforms' small map was keyed
  by the stop, so every swap destroyed and created a native map view.
- **Fix:** no key (one map that refits), and the stop group's data stays while the next loads. The departures card keyed by
  stop (an earlier guess) stays: it also ends the rows' fly-out animation on a stop change.

## T-25: Android dark mode: black route colour (night buses)

- **Status:** done (2026-11-29, confirmed by the owner): drawing order fixed (a path loaded late landed on top)
- **Added:** 2026-11-29
- **Area:** `mobile/` map; keep as an edge case in testing on every client (iOS is right, web unchecked)
- **Problem:** with a black GTFS route colour in dark mode, the map is a mess: the trip's line is drawn in black over the
  vehicle and the stops.
- **Done when:** a night bus trip in dark mode reads clearly on the map, and the test checks include such a line.

## T-26: Android: Nearby aim reports no compass on a phone that has one

- **Status:** done (2026-11-29): the owner's phone was at fault; the compass works on another phone
- **Added:** 2026-11-29
- **Area:** `mobile/src/lib/useCompass.ts`, expo-location
- **Problem:** on the owner's two Xiaomi phones, aiming shows the north-facing view, then "no compass" after 3 s. One of
  them may have a broken sensor; the other should work.
- **Tried:** a late reading clears the message; the watch restarts when the app returns to the screen (expo-location
  stops its sensors in the background and doesn't resume them). Neither explains no reading at all.
- **Next:** with USB debugging, `adb shell dumpsys sensorservice` (is the app registered, do events flow) and
  `adb logcat -s ReactNativeJS`. If expo-location is at fault, read the rotation-vector sensor another way.
- **Code check (2026-11-29):** nothing hardcoded; the north view is the placeholder until a first reading. expo-location
  reads the raw accelerometer and magnetometer. Option: a small native module on Android's rotation-vector sensor.

## T-27: Android: stops on the map and the timetable from the offline schedule

- **Status:** done: map stops 2026-11-29, timetable 2026-12-11 (`shared/src/schedule/timetable.ts`); not run on a phone yet (T-39)
- **Added:** 2026-11-29 (from Gemini's code review)
- **Area:** `mobile/` (`TransitMap.tsx`, `Timetable.tsx`), maybe `shared/` for web too
- **Problem:** the map asks the API for stops on every new area, and the timetable view asks it once per line every 15 s,
  although the stored schedule and stops snapshot hold both.
- **Done when:** both come from the device (the API only while there is no stored schedule), with realtime from `/realtime`.

## T-28: Android: schedule download decompresses in JavaScript

- **Status:** done (2026-11-29): the JavaScript decoder never ran; Expo's fetch decodes brotli natively. Removed
- **Added:** 2026-11-29 (from Gemini's code review)
- **Area:** `mobile/src/platform.ts`, maybe `server/`
- **Problem:** a new schedule version is brotli-decoded in JavaScript, which can stall the app while it updates (not
  measured). It only happens on a download, not at every start.
- **Done when:** measured on the phone; if it stalls, decoding moves off the JavaScript thread or the files come in an
  encoding Android decodes itself.

## T-29: iOS: GraphQL code generation is broken

- **Status:** done 2026-12-18: `./apollo-ios-cli generate` (in `app/`) runs from the committed files. `schema.graphqls` is the server's schema written out (how: its first lines);
  `Station`, `Stations` and `NearbyStations` have their `.graphql` files again (taken from the generated Swift). The true schema differs from the old copy in three
  places the app now follows: a stop's `routes` may be null, `Coordinates` is a scalar of its own (`CustomScalars/Coordinates.swift`: `[lon, lat]`), and the type of
  `stationsByRadius` is named `StationsByRadiu`. The stale `timetableTests/` are deleted. Seen in the simulator: a trip with its path, Routes, a stop
- **Added:** 2026-11-29 (from Gemini's code review)
- **Area:** `app/timetable/gql/`, `app/apollo-codegen-config.json`
- **Problem:** the generated `StationQuery`, `StationsQuery` and `NearbyStationsQuery` have no `.graphql` operation files, and
  `schema.graphqls` is older than the server schema (no `departures`, `alerts`, `station`, route `flags`…). Running
  `apollo-ios-cli` would fail, or drop those types. `app/timetableTests/` is stale too and belongs to no target.
- **Done when:** codegen runs from the committed files and reproduces `TimetableAPI/`; the tests are rewritten or deleted.
- **Do before:** the next GraphQL query change in the iOS app.

## T-30: Routes page from the offline schedule, without a server request each time

- **Status:** done in code 2026-12-18 on all three, live after the next deploy and import: `schedule/routes/<hash>.br` (9 KB, 693 lines) is the API's `routes` list, built by
  the same code (`server/src/common/routesList.ts`), plus the HÉV's lines, with long names, descriptions and marks. The apps list it with no request, and a line never
  opened online gets its title and marks from it. A manifest without it: the API as before. `server/scripts/check-routes-list.ts` compares file and API (identical).
  Not done: the unplanned replacement line (a `liveRouteId` the list lacks forcing a schedule check); it appears at the next check after an import, 30 min at most
- **Added:** 2026-11-29 (owner)
- **Area:** `app/` (`RoutesViewModel`, `ScheduleStore`), `server/` (route table), later `web/` and Android
- **Today:** lines show from the offline route table at once, then `RoutesQuery` is sent on every load, mainly for the
  descriptions and long names the table lacks, and replaces the list.
- **Idea:** put those fields in the offline files and drop the request. The schedule check (launch and foreground, at most
  every 30 minutes) then keeps the list current.
- **Edge case:** an unplanned replacement line. Options: a realtime answer naming a route id the table lacks forces a
  schedule check (`/realtime` trips carry a `liveRouteId`); pull to refresh on Routes as the manual fallback.
  Either one only helps once the server's import contains the line.
- **Done when:** Routes opens with full rows and no API request, and a newly imported line appears without reinstalling.

## T-31: Android: crash going back from a trip opened via a station

- **Status:** todo: reproduced again 2026-12-20 (log below)
- **Added:** 2026-11-29
- **Area:** `mobile/` (maps on the station and trip pages)
- **Seen:** Home favourite Deák Ferenc tér → station → departure → trip → Back, on the Redmi 9A: SIGSEGV (null pointer) in
  `libmaplibre.so`, main thread, from its run-loop callback. Crash reports (`app_crash` in the Apk Lambda's log) should
  show it if it recurs.
- **Seen again 2026-12-20 11:46** (owner, Redmi, build of 2026-12-18): Map tab → station sheet pulled to full → departure →
  trip → Back, second try. Same SIGSEGV (null pointer, fault addr 0) in `libmaplibre.so` on the main thread's looper. In
  logcat just before: Back key, `instanceHandle is null, event of type topWillStartRenderingFrame will be dropped` (the trip
  page's map view already unmounted), the map's SurfaceTexture disconnected, then the crash 5 ms later. So: a MapLibre
  run-loop callback firing after its map view was destroyed. Not caused by memory pressure.
- **Likely cause (2026-12-20, not confirmed on a device):** maplibre-native#4710 (open): `Map::Impl` keeps using itself after a
  `MapObserver` callback (onWillStartRenderingFrame / onDidFinishRenderingFrame) during which the map view is torn down; seen
  on TextureViews. Both of our crashes were TextureView maps (T-24's `MiniMap`, here the trip page's compact `TransitMap`).
  Mitigation: the trip page drops its preview map at `beforeRemove` (idle, ~300 ms before the screen detaches). If it still
  crashes: switch the compact maps to `androidView="surface"`, or wait for the maplibre-native fix.

## T-32: Stop map: show the lines through the stop and their vehicles

- **Status:** todo
- **Added:** 2026-12-06 (owner)
- **Area:** `app/` (`PlatformMiniMap` in `StationDetailView.swift`, and its bottom-sheet version), later `web/` and Android
- **Today:** a stop or stop group's map shows only its platforms; tapping it opens the same map as a bottom sheet, free to move.
  Unlike the trip's map there is nothing special to show on it.
- **Idea:** draw the shapes of the lines that run through the stop and show only those lines' vehicles.
- **Done when:** the stop's map shows its lines and their live vehicles, and nothing else.

## T-33: Custom tabs on Home (favourites)

- **Status:** done (2026-12-11) on iOS, web and Android. Tabs replace folders (T-34); the tab row is hidden while there is only one.
  Line badges are one "Lines" card per tab, moved and removed like any favourite. "Nearby stops on Home" is a setting.
- **Added:** 2026-12-06 (owner)
- **Area:** `app/` (`HomeView`, `FavoritesStore`), later `web/` and Android
- **Idea:** the user makes their own tabs on Home (e.g. "Work", "Home") and switches between them; each tab holds its own
  favourites (and folders, once T-34's folders exist). Tabs can be renamed, reordered and deleted, in Home's edit mode.
- **Done when:** a favourite can live in a custom tab, the tab choice is remembered, and the widgets' favourite picker still
  lists everything.

## T-34: Favourite folders

- **Status:** replaced by tabs (T-33) on 2026-12-11; iOS turns existing folders into tabs once
- **Added:** 2026-12-06 (owner)
- **Area:** `app/` (`HomeView`, `FavoritesStore`)
- **What:** Home's Edit button (next to the gear) turns on edit mode: favourites become separate rounded cards and slightly
  smaller tiles, each with an X (asks before removing); long press then drag reorders them live (system drag and drop, with
  haptics); dropping on a favourite in a folder files it there. "New folder" makes a folder; its menu renames, moves it
  up/down or deletes it (its favourites go back to the top level). Each favourite's folder button moves it in or out.
  Outside edit mode a folder is a section that folds away when its heading is tapped.
- **Storage:** `Favorite.folder` (optional, so "favorites-v2" stays readable by the web and widgets) plus
  "favorite-folders-v1" (id, name, collapsed; array order = Home order). Export/import carry `folders`; the web ignores them.

## T-35: iOS: Live Activity for a followed trip

- **Status:** done on iOS (2026-12-11; checked in the simulator, not yet on the phone). Android: T-41
- **Added:** 2026-12-11 (owner: "a really great idea", experimental for now)
- **Area:** `app/` (trip page, widget extension)
- **Idea:** "Follow" on a trip page: the lock screen and Dynamic Island show the delay, the stops left and "get off at the next stop".
- **First version:** counts down from the timetable and refreshes while the app is open. Updates in the background need push
  messages from the server: decide once the first version has been used (must stay in the free AWS tier).
- **Done when:** a followed trip counts down on the lock screen with the app closed, and ends by itself at the chosen stop.

## T-36: Leave-now reminder

- **Status:** done on iOS (2026-12-11; checked in the simulator, not yet on the phone). Android: todo
- **Added:** 2026-12-11 (owner, experimental for now)
- **Area:** `app/` first, then Android
- **Idea:** pick a departure and get a local notification when it is time to walk to the stop (distance and walking speed as in the
  planner, `shared/docs/planner.md`). No server. It uses the scheduled time: a delay that appears later is not included.
- **Done when:** the notification comes at the right minute with the app closed, and can be cancelled from the departure.

## T-37: A to B planner: from prototype to app

- **Status:** done (2026-12-11) on web, iOS and Android, with live times, a map and other ways there. Not yet used on a real trip, and
  not run on the Android phone yet
- **Added:** 2026-12-11 (owner)
- **Area:** `shared/src/planner/`, `web/` first, then Android and a Swift port for iOS
- **Idea:** your own walking speed instead of one average, several different routes, and "hurry" hints: where a minute made up on
  foot catches an earlier connection, and what it gains.
- **Known:** median 8 ms, p95 29 ms per plan on the Mac; same results as an independent search (162/162). In 26% of random trips hurrying pays:
  8 min gained for 1.3 min made up (medians). A quick interchange estimate isn't needed, since the real answer takes under 10 ms.
- **Open:** walking distance is the straight line × 1.3 (no streets, no metro depth): calibrate on real walks. Delays are untested.
  BKK and HÉV only until T-38.
- **Done when:** the web app plans between two places or stops and shows the hurry hints.

## T-38: Trains and Volán in the offline schedule

- **Status:** done (2026-12-11) as suggested: format 2, three packs (BKK + HÉV, trains, Volán around Budapest) at two thirds of the old
  download. Deployed and published 2026-12-11; the web reads it. App builds from before don't read format 2: they need a new build
- **Added:** 2026-12-11 (owner)
- **Area:** `server/` (publisher), `shared/src/schedule/`, `app/timetable/Models/Schedule/`
- **Why:** those stops would no longer wait for the API (slow cold start), and the planner could use trains.
- **Measured (Brotli 11, all that both iOS and browsers unpack by themselves):**
  | Data | Today's layout | By columns |
  |---|---|---|
  | BKK + HÉV (today's shards) | 804 KB | 438 KB |
  | Trains, whole country | ~150 KB | ~95 KB |
  | Volán around Budapest | | 80-105 KB |
  | Volán, whole country | | 0.9-1.1 MB |

  xz is 1-3% smaller but only iOS unpacks it; zstd is 5-8% larger. How the data is laid out matters far more than the algorithm.
- **Suggested:** separate files next to BKK's. Trains and Volán around Budapest always; all of Volán only when switched on (it took 72 MB of
  memory when loaded). Everything together is then smaller than today's download.
- **Needs:** schedule format 2, decoders in TypeScript and Swift, line grouping moved to `common/routeVariants.ts`, an engine that reads
  several datasets.

## T-39: Try the December Android build on the phone

- **Status:** doing: a newer build ran on the Redmi 9A on 2026-12-16 (T-58); the checks below are not gone through
- **Added:** 2026-12-11
- **Area:** `mobile/`
- **Do:** `npx expo prebuild -p android` (app.json changed), `scripts/release.sh build`, install over the released app (same key, no
  uninstall). Check: Home tabs and dragging, the Lines card, the map opening at your place, the timetable's colours, the widget's
  configuration screen.

## T-40: Home opens on the tab for where you are

- **Status:** done (2026-12-11) on iOS (checked in the simulator), web (checked in the browser) and Android (compiled only, not yet on the phone)
- **Added:** 2026-12-11 (owner)
- **Area:** `shared/src/tabByPlace.ts`, `app/timetable/Models/TabByPlace.swift` (keep them in step)
- **How:** a setting, off by default, shown with two or more tabs. As the app opens, Home goes to the tab with the saved stop
  nearest to you (within 1 km). A tab picked by hand stays for 30 minutes. The location is only read while the app is open.

## T-41: Android: follow a trip in a notification

- **Status:** doing (2026-12-11): written and built, not yet run on the phone
- **Added:** 2026-12-11 (owner: the Android equivalent of the Live Activity)
- **Area:** `mobile/modules/trip-follow/`, `mobile/src/lib/tripFollow.ts`
- **How:** the phone icon on a trip's page. Counts down to leaving, then to getting off, with the delay; warns one stop before; ends by
  itself. Tap it again to choose the stop to get off at, or to stop.
- **Done when:** on the phone it counts down with the screen off, the warning comes in time, and Stop works.

## T-42: Trains without a destination show a dash

- **Status:** done in code (2026-12-12, needs a deploy and an import): 2,052 trips (MÁV, GYSEV) get their last stop's name, in the packs and the API (`common/headsign.ts`). The feed cuts these trains at the border, so 473 from Keleti reads "Lőkösháza", not its real destination. Left: the stops snapshot's direction lists still skip these trips.
- **Added:** 2026-12-11
- **Area:** `server/` (publisher and resolver)
- **Problem:** some international trains (473 from Keleti) have no headsign in the feed, so their rows show "—".
- **Do:** use the last stop's name where the feed has none, in one place for the packs and the API.

## T-43: A missed change keeps the old arrival time when the next way on isn't known

- **Status:** done on the journey's page (2026-12-12, TypeScript and Swift, parity 364/364): the arrival moves to that of the next vehicle between the same two stops, carried onward as the other vehicles' arrivals are (`updatedJourney(…, world)`); 50 of 65 such cases in the harness got a new arrival. Open: list rows keep the old arrival; the row's text still only says the change is missed; not seen in an app.
- **Added:** 2026-12-11 (found in review)
- **Area:** `shared/src/planner/live.ts`, `app/timetable/Models/Planner/JourneyLive.swift` (keep them in step)
- **Problem:** when a delay makes you miss a change, the journey shows the arrival with the next vehicle, but only if the planner worked it
  out (it does for tight changes only). For a change that had plenty of time, the row says you won't make it and the arrival stays.
- **Do:** plan again from that stop once the change is missed, or take the next vehicle from the "These go there too" list.

## T-44: Smaller findings of the December review

- **Status:** partly done (2026-12-12): Android writes each schedule file to a temporary name and moves it (and now waits for the write: it didn't), not run on a phone; Portuguese texts all use the formal form (six changed, plus two widget texts on iOS). Open: the three iOS items below.
- **Added:** 2026-12-11
- **Do:**
  - iOS: the Live Activity can stay on the lock screen after arrival while the app doesn't run (iOS decides when it may wake).
  - iOS: "time sensitive" alerts are asked for without the entitlement, so a Focus may hold them back.
  - iOS: a leave reminder keeps the time known when it was set, also when the bus runs late.
  - Android: schedule files are written in place; a kill in the middle could leave a broken line-shapes file until its next version.
  - Portuguese planner texts mix formal and informal address.

## T-45: Map layers: turning off a kind of line leaves its stops

- **Status:** done in code (2026-12-12) on all three, not seen on a screen. Web and Android have no "all on" default (the list of ticked kinds starts empty), so there none ticked means all: unticking the last kind brings every stop back; vehicles are narrowed there too now. The menu's heading there still says "Lines".
- **Added:** 2026-12-11
- **Area:** map layers menu: iOS `app/timetable/Views/MapView.swift` (`MapLayers`), web `web/src/components/TransitMap.tsx`,
  Android `mobile/src/components/TransitMap.tsx` and `map/StopLayers.tsx`
- **Problem:** unticking a kind (tram, bus, …) in the layers menu removes only that kind's line shapes (and vehicles). Its stops stay on
  the map, so the choice looks like it did nothing, or only half of it.
- **Do:** the kinds filter the stops too. A stop shows while at least one of its lines is of a kind that is on (a stop group served by
  bus and tram stays while either is on). Check on all three; keep the stop marker's colour in line with what is still shown.
- **Done when:** with only Tram on, the map shows tram lines, tram vehicles and stops that trams serve, and nothing else.

## T-46: Android: real walks at a journey's ends

- **Status:** done online (2026-12-12): Android installs the same OpenStreetMap foot router as the web (`shared/src/planner/osmFootRouter.ts`); not yet seen on a phone. Offline it still estimates: shipping the walking graph stays open.
- **Added:** 2026-12-11 (owner: iOS measures them with Apple Maps, web with an OpenStreetMap router; Android later)
- **Area:** `mobile/` (install a router with `setWalkRouter`, `shared/src/planner/walks.ts`)
- **Now:** walks between stops are real on Android too (the schedule's walks file, from OpenStreetMap). The walk from the origin to the
  first stop and from the last stop to the destination are still the straight line × 1.3.
- **Options:** the same public OpenStreetMap foot router as the web (`web/src/lib/walkRouter.ts`: online only, light use, no
  guarantees); or ship the walking graph (~4 MB, `server/src/common/walks.ts`) and route on the phone, which also works offline.
- **Done when:** a plan on the phone shows the same first/last walk distances as the web for the same ends (online), and still plans
  offline with estimates.

## T-47: Server: hardening left from the December code review

- **Status:** done in code (2026-12-12), **not deployed**. After the deploy: move the old manifest archive (`aws s3 mv s3://<bucket>/schedule/manifests/ s3://<bucket>/history/manifests/ --recursive`); the database shrinks at the first import (shapes 672 → 35 MB, lossless); `sst diff` was not run. Left: the stops snapshot may list a raw route id where the regional line id is meant (273 stations, seen, not changed); iOS's `schema.graphqls` still lists the removed fields.
- **Added:** 2026-12-11 (code review; the code-only fixes of the same review are in: paging and radius limits, the unused `shapes`
  query removed, no stack traces in errors, stale realtime rows dropped, a pause after a failed BKK fetch, `/apk` slows wrong passwords)
- **Area:** `server/sst.config.ts`, `server/src/resolvers.ts`, `server/src/lambda.ts`, `server/src/jobs/`
- **Do, most useful first:**
  - Cap the API Lambda (`concurrency: { reserved: 3 }`, free): today parallel requests scale to the account's limit.
  - A depth limit on queries (about 8) or remove the fields no app uses (`Stop.trips`, `Route.trips`, `Agency.stops`): the schema
    has cycles (Stop → Route → Stop), so one request can fan out until the 29 s timeout. Clamp the `timetable` range and the bbox span too.
  - `/graphql` through a function URL like `/realtime` (API Gateway bills each request and cuts at 30 s), with `readTimeout`
    on the route (SST's default is 20 s, shorter than a cold start that downloads the database).
  - Import: refuse to publish a pack whose trip count fell by more than about 30% against the last manifest (unless forced);
    after a failed publish store the source signature with a mark, so the next check runs the import again.
  - `Stop.routes` / `Station.routes` / `Stop.headsigns` from the import's `stop_routes` and `stop_headsigns` tables instead of
    aggregating `stop_times` on each cold instance (1.3 s + 0.8 s for the stops around Deák tér on the Mac).
  - Shapes are 37% of the database the Lambda downloads (86% of them Volán's): simplify or drop them before the upload.
  - `ensureRealtime(kinds)`: `departures` doesn't need the vehicles feed, and one feed's update shouldn't refill both tables.
  - Lifecycle: the manifest archive expires with the 60-day rule (move it to `history/`), and nothing aborts unfinished
    multipart uploads (a 1-day rule).

## T-48: A vehicle more than 30 minutes late leaves the list while still on its way

- **Status:** done (2026-12-11): the look-back is 90 min in the shared engine, the Swift engine and the resolver (needs a deploy for the API's part)
- **Added:** 2026-12-11 (code review)
- **Area:** `shared/src/schedule/engine.ts`, `app/timetable/Models/Schedule/ScheduleEngine.swift`, `server/src/resolvers.ts`
- **Was:** trips were looked for from 30 min before now by their scheduled time, so a bus due 10:00 and running 40 min late
  had no row from 10:31 until it left.

## T-49: Planner: findings of the December code review

- **Status:** done (2026-12-12), all eight, in TypeScript and Swift; compared by `app/parity/planner/run.sh` (348/348 cases). Also: a journey whose first vehicle can't be reached is never listed (the plan now reads the feed's real times) and says so on its page; the first ride is boarded where you leave latest; a ride's other vehicles show when they get you to the destination. Open: the very first list is from the timetable until `/realtime` answers (under a second); arrive-by plans from the timetable alone; skipped stops and extra trips aren't modelled.
- **Added:** 2026-12-11 (code review; read from the code, none reproduced)
- **Area:** `shared/src/planner/`, `app/timetable/Models/Planner/` (the same on both: change them together and compare, see app/AGENTS.md)
- **Do:**
  - "Later" restarts from the journeys it added last, so other lines' departures in between are never offered (A 10:00,
    B 10:02 listed; Later adds A 10:10; B 10:04 and 10:09 are skipped). Keep the last search time and its whole result.
    The web also restarts from its last six extras where iOS uses the last batch.
  - Arrive-by keeps the "hurry" variant of a route over a safe one found by an earlier search (same lines, later departure wins).
  - A trip that calls at a stop twice (243, 197, 281, 60A, Volán loops): the journey's live times take the first update for
    the stop, whichever call it is. Rides need the stop sequence. RAPTOR can also ride such a loop back to the stop it boarded at.
  - With live delays the whole day's timetable is rebuilt for every plan (twice per refresh, up to 8 times for "Later"): rebuild
    only the delayed lines, share it between the plans of one refresh, and show the first list before looking for more.
  - The hurry search's lower bound assumes walks of 1.3 × the straight line; OpenStreetMap walks are often shorter, so it can
    prune a journey up to about 50 s better per walked change.
  - On the night the clocks go back, between 00:00 and 01:00, trips of the day before are missing (`network.ts`, `o === 0 && … < 0`).
  - The planner reads only delays from `/realtime`, the journey page also absolute times.
  - "leave at" within 90 min: iOS plans again every 30 s, the web only in "now" mode.

## T-50: What the three apps still do differently

- **Status:** done (2026-12-12) except: iOS's API-fallback stop search and the Routes tab keep their own ranking; the new Android and web pieces were type-checked and partly seen in a browser, not on a phone.
- **Added:** 2026-12-11
- **Missing on iOS (web has it):** stop search that ignores accents and learns from use (iOS: prefix, then contains); "Earlier"
  and "Stops here" on a line's page; a saved line-from-stop opens the stop group, not the line's page; the trip marker doesn't
  ignore a small step back; clear all favourites and their count; Home's "browse lines" and "See all".
- **Missing on the web:** address and place search in the planner (stops only); "Stop group view" in Settings; asking before a
  favourite is removed on Home; dragging tabs.
- **Missing on Android (web has it):** the "Stops here" map full screen; Home's empty state link and the nearby section's
  "See all", pin, denied hint and retry; Retry on Stops; the tapped row's line and destination while a trip loads; the compass
  button hides on the web without a sensor, not on Android.
- **Numbers that differ (iOS / web and Android):** list refresh 10 s / 15 s; a line's page asks for at least 20 and shows 5 with
  "Show more" / 10 and no "Show more"; station "Show more" widens to 6 h / adds 20 rows; favourite cards look 6 h / 3 h ahead;
  Nearby 2 h, 25 rows, gone rows stay 8 s / 3 h, 20 rows, 10 s; planner stop picker 12 / 30 stops; timetable days: today + 2 and
  a calendar / 7 days (app/AGENTS.md says 7); Stops paging 30 / 20; alerts kept 60 s / 5 min.
- **Nobody links to:** the full alerts page (`/alerts` on web and Android, `AlertsListView` on iOS).
- **Same logic written twice (web and Android), to move into `shared/`:** favourite → stops, lines, title and link (three
  copies with the widget); the timetable's state and colours; departure rows (key, kept and leaving rows); Routes grouping and
  chip colours; the Nearby page's model; `platformNote`, `linesUrl`, `formatBytes`, the theme and language lists.

## T-51: Speed: what the December code review measured or suspects

- **Status:** done (2026-12-12; busiest stop 0.178 → 0.071 ms, last departure of 8 stops 3.1 → 0.1 ms on the Mac; `app/parity/engine/run.sh`). Left: `scheduleTimetable` could skip runs the same way; nothing measured on the phones.
- **Added:** 2026-12-11
- **Do:**
  - Start: the stops snapshot (5.9 MB of JSON, 46 ms on the Mac) is parsed before the schedule (22 ms) becomes usable, so the
    first departures wait for it. Making the schedule usable first needs care: lists ask the API while the snapshot isn't ready.
  - Engine: every trip of every service of a pattern is tested, also on days it doesn't run (9,338 calls for 1,019 that run at
    the busiest stop; 71,887 for a group of 8 platforms). Skip a pattern's service that runs on no day of the window; give
    `lastDeparture` an early exit. Mirrored in Swift: compare after.
  - Web: every departure row draws again each second (Android compares rows first: `memo(Row, sameRow)`); Home's cards measure
    every child each tick.
  - iOS: the trip page works out its length and map region from the whole path every second; the station timeline regroups
    every second (with T-4).
  - iOS: zooming out starts vehicle requests that are never cancelled; alerts and "Disruption" tags are only fetched when a
    page appears.

## T-52: Smaller findings of the December code review

- **Status:** done (2026-12-12). Left: both `LineBoard.tsx` still key rows by trip id alone.
- **Added:** 2026-12-11
- **Do:**
  - Favourites: when reading them fails once (storage busy, damaged JSON) the list is empty in memory and the next change
    stores that. Tell "nothing stored" from "couldn't read", and keep a copy before the first write.
  - A trip that calls at a stop twice gives two rows with one key (web and Android lists; iOS keys them by call).
  - `gql` treats an answer with errors and only null fields as "not found" (no retry offered).
  - Android "Earlier": the answer is dropped if another page was opened meanwhile (it used to write onto that page); it could
    apply to its own page instead.
  - 33 texts in `shared/src/i18n.ts` are used nowhere (`trip.*`, `map.*`, `after.*`, `route.terminus`); English `map.refreshed`
    is the Hungarian word.

## T-53: Metro exits in the journey planner

- **Status:** server side and apps done in code (2026-12-12, nothing deployed, no app built): planner in TypeScript and Swift
  (parity 364/364 with and without the exits file), the three journey pages and maps. Seen on the web against the local
  schedule server ("3 min walk · 20 m · Entrance H", "Exit E"); iOS builds; not seen on a phone
- **Added:** 2026-12-12 (owner: walk to the right exit, show its letter, use both BKK's data and OpenStreetMap)
- **Area:** `server/src/common/exits.ts`, `server/docs/schedule-format.md` (Exits); then `shared/src/planner/`,
  `app/timetable/Models/Planner/` and the three journey pages
- **Have:** `schedule/exits/<hash>.br` (5.5 KB): 273 exits at the 48 metro stations (262 from BKK, 11 only in OpenStreetMap),
  173 with a letter, seconds between each exit and platform (BKK's 15/30 s grid: a floor, not a measurement), 20 line-change
  times; the walks file measures a metro platform from its best exit. HÉV and rail have no exit data.
- **Apps:** `shared/src/planner/exits.ts` / `PlannerExits.swift` decode it (shared/docs/planner.md, "Metro exits"): the walks
  that exist only because of an exit, the exit's seconds in a walk, the change seconds inside a station, exits at a journey's
  ends; the walk row says "Exit C" / "Entrance C" / "by lift", the map draws the walk to the exit.
- **Left:** build and look at it (iOS in Xcode, web, Android); `try-planner.ts` still plans without exits; the router is asked
  only for the exit a plan chose; step-free exits are unused (no accessibility setting); nothing tells the user which exit
  when it has no letter (107 of 273).
- **After deploy:** the next import rebuilds the walking graph with the entrances (`REBUILD_WALK_GRAPH=1` forces it).
- **Weak spots:** letters live in BKK's stop names and were not checked against the signs (Corvin-negyed differs from
  OpenStreetMap); Örs vezér tere A–E have no times.


## T-54: Widgets: Android catch-up and new kinds (iOS too)

- **Status:** in progress: the small iOS one is written (2026-12-16); the rest are ideas to pick from (the Android widget has
  not run on a phone yet, T-39)
- **Added:** 2026-12-12 (owner: Android's widget needs to catch up, and both platforms could have more kinds)
- **Area:** `mobile/src/widget/`, `mobile/app.json` (widget list); `app/BudapestGONEWidgets/`
- **Today:** one widget each. iOS "Departures": medium only, two favourites picked in the widget's settings, countdowns that
  tick by the minute ("Now", `5'`, a clock time from an hour on), live mark, each row opens its stop. Android "Departures":
  the favourites picked per widget, 2 to 4 rows by height, clock times (Android redraws a widget every 30 min at best), live
  times in green, ↻ with the time of the last redraw. A followed trip is a Live Activity on iOS and a notification on Android.
- **Android behind iOS:**
  - No countdowns. Try: redraw when the phone is unlocked (`USER_PRESENT`) and when the app's schedule or realtime changes,
    then minutes for departures within ~15 min of the redraw and clock times beyond; measure battery before any minute alarm.
  - A favourite with nothing coming shows only its badges (iOS says "No departures").
  - The live mark is a colour only (iOS draws the live icon); a late or cancelled departure isn't told apart.
  - One layout: no small size.
- **New kinds, most useful first:**
  1. **One favourite, small** (iOS small, Android 2×1): the next departure large, the two after it small.
     iOS done 2026-12-16 ("Favourite", a widget of its own so that its settings ask for one favourite): one line as above,
     several lines a row each with their next times, three or four rows. Seen in the simulator only. Android's left.
  2. **iOS lock screen and StandBy** (accessory rectangular / inline / circular): the next departure of one favourite.
  3. **The right favourite by itself**: the widget follows Home's "tab for where you are" (T-40) or the time of day (morning:
     towards work), instead of a fixed pick; iOS Smart Stack relevance for the same.
  4. **A journey** (home → work and back): "leave in 6 min · 9 → M3 · arrive 08:42" from the offline planner. Check iOS's
     ~30 MB widget memory limit first (the planner needs all three packs); Android's headless task has no such limit.
  5. **Stop board, large**: six rows of one stop, as its page shows them.
  6. **Nearby**: the nearest stop's departures. Needs location for widgets (iOS asks separately; Android needs background
     location, probably not worth it).
  7. Small additions to the existing widget: a mark when a favourite's line has a disruption; "last: 23:50" late in the
     evening (`lastDeparture` exists); an iOS button to flip direction (interactive widgets), a Control Center control that
     opens Plan or Nearby.
- **Watch for:** widgets read the stored schedule themselves (iOS `StoredDepartures`, Android `taskHandler.tsx`): every new
  kind must work with no network, and must not ask `/realtime` more often than the app does.

## T-55: iOS: the map's bottom sheet is the system's own

- **Status:** done 2026-12-16 (checked in the iOS 26.5 simulator; not yet on the owner's iPhone, iOS 18.6)
- **Added:** 2026-12-16 (owner: the "Departures" / "Stops" / "Details" buttons don't feel native)
- **Area:** `app/` (`MapCards.swift`, `AppMapView.swift`, `TripView.swift`)
- **Done:** no expand buttons: low (42%) with the next rows readable, or pulled up, by the system's own drag and scroll. The map
  stays where it is when the sheet opens, even if it covers what was tapped (owner, 2026-12-16: the slide was a sudden jump).

## T-56: iOS: last known live times stay while new ones load

- **Status:** done 2026-12-16
- **Added:** 2026-12-16 (owner: back in the app after a short walk, a stop showed the timetable instead of the live times)
- **Area:** `app/` (`ScheduleStore`, `LastAnswers`, `TripViewModel`, `DeparturesViewModel`)
- **Done:** live times, cancellations, a trip and other operators' departures are kept for 10 minutes and replaced quietly. In
  memory only: swiping the app away clears them (owner, same day). The planner still plans with deltas of at most 90 s.

## T-57: iOS: taps and sheets sometimes take seconds

- **Status:** doing: causes found and removed 2026-12-16; the multi-second freeze itself was never reproduced, so wait for the phone
- **Added:** 2026-12-16 (owner: sometimes seconds pass before a tab appears, most after the app was away)
- **Area:** `app/`
- **Done:** rolling numbers are the system's again (owner, 2026-12-16: the native look is worth it), drawn only where seen, on one clock;
  Settings > Number test measures them on the phone; API answers are read off
  the main thread; the hidden Map tab no longer asks for vehicles; a tab tap no longer rebuilds all five pages; no location call on
  the main thread; the trip page redraws only when something moved.
- **Next:** use it on the iPhone for some days. If it still freezes, `HangReports` has the stacks (the app's Application
  Support/hangs, last 10): read them through Xcode's Devices window.

## T-58: Web and Android: what iOS got on 2026-12-16

- **Status:** done 2026-12-16 (web tried in the browser, Android on the Redmi 9A; neither released)
- **Added:** 2026-12-16 (owner: iOS first, the others later)
- **Area:** `shared/`, `web/`, `mobile/`
- **Done:** line and trip pages from the stored schedule (T-3); live times kept 10 min with their age, red from 2 min (T-56, T-67); alerts
  stored once (T-62); earlier stops fold (T-66); badges in two rows (T-68); planner tags; an end picked on the map, and no walk from
  a picked stop's platform (T-69); walk dots (T-60); the star on a platform (T-61); a tapped stop slides clear of the card (T-55).
- **Found on the phone and fixed:** crossed-out times without their line (too thin for the screen; `Struck`), the arrival of a ride's other
  vehicles cut off, the journey's map hidden in part by a tall card, stop search slow to follow typing.
- **Left:** airplane mode, reduced motion, an address under the map pin (Photon was down). Web keeps the map card's "Departures" / "Details" buttons.

## T-59: Stop names lose BKK's " M" / " H" when built from the stored files

- **Status:** done in code 2026-12-18 on all three, live after the next deploy and import: a stop's own name is in the snapshot where it isn't the group's (1,684 of 48,200
  stops, +5 KB), and line and trip pages built from the stored files use it. Lists, search and the planner keep the group's name. Checked against the API's names by
  `server/scripts/check-routes-list.ts`
- **Added:** 2026-12-16
- **Area:** `server/src/common/stopsSnapshot.ts`, the clients' decoders
- **Problem:** the stops snapshot has one name per stop group, so a line or trip page first reads "Fővám tér" and becomes
  "Fővám tér M" when the API answers (offline it stays short).
- **Idea:** a platform's own name in the snapshot where it differs from the group's. Measure the size first (~960 KB now).

## T-60: iOS: calmer walks, standard badges and arrows in the planner

- **Status:** done 2026-12-16
- **Added:** 2026-12-16 (owner: too many dots on a walk, badges of other sizes, an arrow before the arrival)
- **Done:** dots keep their distance on the screen at every zoom (2.6 widths apart, 5 pt); the planner's badges have the standard
  size; "These go there too" has an arrow before the arrival; the age counter moves its stopwatch smoothly from 9 s to 10 s.
  A map that stood still kept showing replaced lines (two paths, twice the dots): fixed.

## T-61: A platform looked saved when only one of its lines was

- **Status:** done 2026-12-16 (web and Android with T-58)
- **Added:** 2026-12-16 (owner: Hűvösvölgy's platforms)
- **Done:** on a stop's page the star is filled only when that platform, or that whole stop, is saved; the sheet says "This
  platform" or "The whole stop, all platforms" instead of "The whole stop" for both.

## T-62: iOS: alerts stored once, shown at once

- **Status:** done 2026-12-16
- **Added:** 2026-12-16 (owner: the page must not move when the app comes back; store each fact once)
- **Done:** every current alert in one file, filtered by line or stop; a new answer replaces it.

## T-63: Vehicle paths cut corners

- **Status:** done 2026-12-16, live after the next deploy and import
- **Added:** 2026-12-16 (owner: the tram's turn at Szent János Kórház was two straight lines)
- **Done:** lines are kept to 1 m instead of 8 (the city's and trains' file 95 -> 155 KB, Volán's, loaded when needed, 230 -> 394 KB);
  simplifying no longer drops loops and dead ends; BKK's side steps to each stop's pin are left out. Curves instead of points were
  tried: three times the bytes for the same error.

## T-64: Volán's stops on top of BKK's

- **Status:** done 2026-12-16, live after the next deploy and import
- **Added:** 2026-12-16 (owner: two stops overlap, the lower can't be tapped)
- **Done:** a Volán stop within 6 m of a BKK bus stop becomes that stop at import (468 on the November file; only a stop BKK's buses call at counts). Favourites saved on one
  of those Volán stops have to be saved again.

## T-65: iOS: the followed trip's card

- **Status:** done 2026-12-16; its look on iOS 18 is not checked
- **Added:** 2026-12-16 (owner: native background, normal text colours, how old the times are)
- **Done:** see-through background with the phone's light or dark text; a stopwatch with the age of the times; asked every 60 s, then
  30, 20 and 10 as departure nears. Only while the app is awake: iOS lets no app run when the screen goes on.

## T-66: Earlier stops on a trip's page

- **Status:** done 2026-12-16 on all three (web and Android with T-58)
- **Added:** 2026-12-16
- **Area:** `app/` (`TripView`, `EarlierStops`)
- **What:** the owner picked the faded line of five sketches: the line fades in from above, "16 earlier stops" in the brand colour with
  a chevron, the first stop folded away too. A tap makes the rows (they are in memory already), the list grows downwards with
  its line and the stops slide in one after another, the one nearest the vehicle first.

## T-67: iOS: old live times in red, planner tags that fit the journey

- **Status:** done 2026-12-16 on all three (web and Android with T-58)
- **Added:** 2026-12-16
- **Area:** `app/` (`RefreshedAge`, `StationDetailView`, `PlannerView`, `TripActivityWidget`)
- **What:** the age counter is red from 2 minutes on, and a stop's top card has it too. A journey with one vehicle
  says "No changes" instead of "Fewest changes" / "Safe changes"; one you have to hurry for has a "Hurry" tag. The word is
  "change" everywhere, never "transfer". The followed trip's card has the standard badge (compact Dynamic Island: still narrow).

## T-68: iOS: every line of a stop, two rows at first

- **Status:** done 2026-12-16 on all three (web and Android with T-58). Trains' long names: later
- **Added:** 2026-12-16
- **Area:** `app/` (`LineBadges`)
- **What:** a stop's badges fill two rows, then "+8" with a chevron; a tap opens all of them.

## T-69: Planner: ends on the map, and at a stop itself

- **Status:** done 2026-12-16 on all three (web and Android with T-58: `fromStops` / `toStops` in `shared/src/planner/plan.ts`)
- **Added:** 2026-12-16
- **Area:** `app/` (`PointPicker`, `PlannerView`, `JourneyPlanner`)
- **What:** "Choose on the map" beside "My location": the place under the pin is the title, OK at the top right takes it (no panel over
  the map: owner, 2026-12-16). A stop picked as an end is reached at any of its platforms: no walk to its middle.

## T-70: Planner: off the bus a stop early, to walk where it goes anyway

- **Status:** done 2026-12-16 (not deployed)
- **Added:** 2026-12-16 (owner's screenshot: bus 64 left at Bátori László utca 09:45, 164 m on foot to tram 56A 09:50 at Hűvösvölgy, where
  the 64 ends)
- **Area:** `shared/src/planner/`, `app/timetable/Models/Planner/`
- **Cause:** the search keeps one number per stop, how soon you can board there. Off the 64 at 09:45 and on foot you are ready for
  the tram some seconds before the 64's own arrival at 09:47 plus the few steps there, so the walk won, though both catch the 09:50.
  The tidying afterwards only looked again at where a vehicle is boarded, never at where the one before it is left. Arrivals
  were right, the choice of stops was not. "Risky" is the rule of under 3 min to spare: 09:45 to 09:50 less the walk is 3:01 at 5 km/h, so a
  bus some seconds late is enough.
- **Fix:** `finish` (plan.ts, JourneyPlanner.swift) chooses each change again among all the stops the same two vehicles call at: a
  second less to walk is worth a second to spare, nothing over 5 min to spare counts. The last ride is left where the walk is
  shortest for the same arrival.
- **Numbers** (1 500 random plans, estimated walks): journeys that could ride on with no more walking and no less to spare 402 of 5 024,
  now 0 (11 changes to the same boarding stop, the others with the next vehicle boarded further along too); last rides left
  early for nothing 9, now 0. No arrival later, no departure earlier, less walking in 597 journeys (67 s each), more in none. 10.2 ms a
  plan before and after. Parity 368/368 (four new cases: this morning on the 64).
- **Left:** the change at Hűvösvölgy itself stays "risky" (about 2:30 to spare, under the 3 min).

**2026-12-24, open:** with the walking graph (`WALK_GRAPH`), `dump-planner-cases.ts` stops at its own check of this: a journey
still leaves the 64 at Bátori László utca (Községház utca → Nagyajtai utca, 09:31). Without the graph it passes. Not from the
exit names: df501c3 fails the same way. With that check skipped, iOS and shared agree (436/436).

## T-71: Journey mode: start a journey and be guided through it

- **Status:** web, Android and iOS built 2026-12-16 (not ridden yet); iOS warnings while the app sleeps built 2026-12-18, not seen on a phone
- **Added:** 2026-12-16 (owner, after DB Navigator's)
- **Area:** `shared/`, `web/`, `mobile/` first (owner, 2026-12-16: easier to work on), then `app/`
- **What the owner described:** "Start" on a journey puts a bar above the tab bar, on every tab. It slides up into the whole journey:
  vehicles with live times, changes, walks. A notification comes when an update puts a change at risk. "I missed it" or "look for
  alternatives" at any change, also before it goes wrong, swaps the rest of the journey for another one.
- **Already there:** the journey page with live times, risky and missed changes and the arrival they cost (`JourneyLive`,
  `planner/live.ts`); the planner, offline; the followed trip (Live Activity on iOS, T-35, a foreground service on Android, T-41).
- **Built (web, Android):** rules in `shared/src/planner/journeyMode.ts`, the stored journey and the planning of the rest in
  `activeJourney.ts`, bar and sheet in each app's `JourneyBar.tsx`. Android's notification is the followed trip's, one vehicle after
  the other, and sounds when a change turns tight, impossible or cancelled (`journeyFollow` in `tripFollow.ts`; no native change).
  The web warns by notification only while its page is still open in the background.
- **Left there:** ride a real journey with a change; alternatives from the stops still ahead while on a vehicle (now: from where you
  get off); it goes by the clock, not by where you are; walking inside a metro station is only estimated when the rest is planned from a platform.
- **Built (iOS, 2026-12-16):** the same rules in `Models/Planner/JourneyMode.swift`, the stored journey in `ViewModels/ActiveJourney.swift`,
  bar and whole journey in `Views/JourneyBar.swift`. From iOS 26.1 the system's floating bar above the tabs, on iOS 18 an ordinary
  one joined to them. Lock screen and Dynamic Island: `JourneyActivity.swift` and the widgets'
  `JourneyActivityWidget.swift`. Asleep, its countdown (whole minutes) runs and it moves on one step by itself; delays come only when iOS wakes the app.
- **One button, "Other ways on" (owner, 2026-12-16; it was two, with "I missed it"):** plans from the vehicle's stop, at the time it leaves, or
  now once it has left. On all three apps.
- **Earlier departures (owner, 2026-12-16):** a button on top of that list: "Already left" (last 20 min, at most 4: you may be on one) and
  "Not left yet" (sooner than the one chosen, the next 4), each planned on from where it is left. `shared/src/planner/earlier.ts`, iOS
  `Models/Planner/JourneyEarlier.swift`. One that left before the ride to it would have come in is listed too (owner: you caught an earlier
  train); choosing it drops the part before, and the journey starts at its stop. One not left yet that you can't reach isn't listed. Tried on the iOS simulator; on web and Android not seen on screen yet.
- **Earlier departures count back from the one chosen (owner, 2026-12-18: with the departure far off the list began now and left a gap
  before it):** the three just before the chosen vehicle, and "Earlier departures" stays on top for three more each time, back to 20 min
  ago. "These go there too" names two at most (one sooner, one later; it was five). The started journey's map is 220 high, as the
  planned journey's. All three apps; in the parity check. Seen on the iOS simulator (2026-12-18), not on web or Android.
- **One delay everywhere (owner, 2026-12-16: the lock screen said 1 min late, the app on time):** the lock screen is told the moment the
  app's journey changes, and every label goes by `RealtimeStatus` (under a minute is on time; some rounded 30 s up to "1 min late").
- **The whole journey is an ordinary sheet on iOS (owner, 2026-12-16):** growing out of the bar was hard to close by touch and didn't feel native. A tap
  or a pull up on the bar opens it; a sheet can't follow the finger on the way up. From iOS 26.1 the sheet grows out of the bar and
  shrinks back into it (the system's zoom, on an ordinary sheet: swiping down works from its inner pages too).
- **End journey, opening (owner, 2026-12-16):** "End journey" stands under the journey on all three (at the top it was taken for the way back).
  The lock screen and the island open the app, then its sheet; already open, it goes back to its first page. On Android the started
  journey is a page like any other (`active-journey.tsx`, the tab bar stays), no bottom sheet; its notification opens it. Not tried on the phone yet.
- **Review (Gemini, 2026-12-17), fixed:** a vehicle chosen that left before you could have walked over counted as missed; "Not left yet" named
  the latest four; a swapped change could say "hurry" with time to spare; Android: journey pages of several tabs lost each other, one
  stayed after the end, the notification kept a vehicle swapped away; iOS: the lock screen's starts and updates now wait for each other;
  web and Android keep a journey's live times 10 min, as iOS. Journey mode is now part of `app/parity/planner/run.sh`.
- **Hurry notice (owner, 2026-12-17), all three:** "Reach the stop within 3 min" goes once even a fast walk from where you start can't catch
  the vehicle (it counted down to 0), and is never on a started journey or its other ways on. Not seen on web or Android yet.
- **Warnings on iOS (2026-12-18):** while a journey runs the app asks for the position in the background (`JourneyAwake.swift`, the
  `location` background mode), so iOS keeps it awake: live times every 10 s, the lock screen always right, and `ActiveJourney.warn`
  sends one notification per change of what is wrong (risky, missed, cancelled; the same thing not twice within 5 min; none with the
  app in front), with "Other ways on" on it (`budapestgone://journey?ways=<leg>`). Needs "While Using the App" and a journey started
  with the app in front; without either it is as before. Behind, live times are asked every 2 minutes, not every 10 s (owner, 2026-12-18): a
  warning can be up to about 2.5 minutes late. The map's vehicles are not asked for while the app is behind. In the
  simulator: a journey starts, and `/realtime` was still asked every 10 s a minute after going to the background. **Not seen:** the
  notification itself, its button, the battery it costs, whether iOS 18.6 keeps the app awake for a whole journey.
- **Was left on iOS:** a notification when a change turns risky or missed, once per change of state, with "Other ways on" on it.
- **The hard part of that:** a sleeping app hears nothing. Two ways:
  - The app stays awake with background location while a journey runs (as navigation apps do): no server and no AWS cost, and it
    knows when you are at a stop; costs battery, shows iOS's location mark, needs the `location` background mode. Try this first.
  - The server watches the journey and sends a push: no battery, but a journey has to be stored on the server and checked every minute, and
    it needs Apple's push key. Must fit the free tier.
- **Done when:** a real journey with a change is ridden with the app closed, the warning comes in time, and a swapped rest is followed.

## T-72: Text size and other accessibility settings on iOS and Android

- **Status:** doing: text size built on iOS and Android 2026-12-18; left: the "Also" list below, the widgets, a look at Android on the phone
- **Seen on the iOS simulator at the largest ordinary size (2026-12-18):** Home, a stop, a trip, the planner, a journey, other ways on. Only a trip's
  long stop names were cut: they now shrink back to the default size at most (rows keep one height; that fix is compiled, not looked at).
- **Built (owner, 2026-12-18: the largest sizes needn't be supported, the ordinary ones should):** texts grow up to the largest ordinary
  size (×1.35) and stop there. iOS: `Font.app(size:)` in place of every `.font(.system(size:))`, `TextScale.factor` for the badge and
  the fixed columns and heights beside texts (`LineBadgeCore.swift`); a change of the setting draws the app anew (`TextSized`). Android:
  every text is `components/Text.tsx` (`maxFontSizeMultiplier`), `RouteBadge` grows with `useTextScale()` and sizes its own text.
  The web's sizes are pixels and stay.
- **Added:** 2026-12-16 (owner: text size is very important; iOS doesn't break but many texts keep their size; on Android most
  grow, but line badges look bad, their text is no longer in the middle)
- **Area:** `app/timetable/Views/` (and the widgets), `mobile/src/components/`
- **iOS, cause:** 185 places ask for a fixed size (`.font(.system(size: 17))`), which ignores the phone's text size. One helper in
  `Theme.swift` that scales with it (`UIFontMetrics` / `@ScaledMetric`), used everywhere; then rows that must wrap or stack at the
  largest sizes, and the fixed widths beside them (`JourneyColumns`, badges, icons).
- **Android, cause:** React Native scales every text, but the box around it has a fixed height: `RouteBadge` is 24 or 32 high, its
  text outgrows it. Scale the badge with the text up to a limit (`LineBadges` already reckons with `fontScale`), and go through the other
  38 fixed heights. Check also that Android's extra font padding is off in badges (`includeFontPadding`).
- **Also:** bold text, higher contrast and reduced motion settings; VoiceOver and TalkBack names for icons, badges and the map's
  stops; live and late times not told apart by colour alone; touch areas of at least 44 pt / 48 dp.
- **Done when:** at the largest ordinary size nothing is cut off or overlaps on Home, a stop, a trip, the planner and a journey on both
  phones; at the largest accessibility size everything can still be read; line badges keep their text in the middle.

## T-76: Journey warnings that can be read; late stops that take one line

- **Status:** doing: 1 and 2 built 2026-12-18 (iOS on the phone, not yet seen with a real warning; Android and web type-checked); 3 left
- **Added:** 2026-12-18 (owner, after the first warning on the phone: it came, and "Other ways on" opened the right page)
- **1. Coloured text doesn't read:** red text on the warning card is hard to read when it is long, worst in dark mode; so are the green, red
  and yellow times of the lock screen's Live Activity. Another way to show the state is needed (a dot, a filled card, an icon), the same on iOS,
  Android and web. Sketches were shown in the session of 2026-12-18.
  **Chosen: C**, a solid chip with the state's word (white on red `#dc2626`, black on amber `#f59e0b`) above the sentence in the text's own colour:
  the warning card on all three, `TroubleChip` (in `Color.swift`, shared with the widgets) on the Live Activity. The journey bar's line and the Live
  Activities' "On time" / "3 min late" carry a solid dot and plain text. The notification itself was fine as it is. Not changed: coloured times
  elsewhere in the app (departure rows, the journey page's times).
- **2. A very late vehicle's stop (done 2026-12-18, no screenshot, from the owner's words):** on a trip's page a stop where the vehicle waits showed three
  times when late (the due one crossed out, the real arrival, the real departure). The crossed-out one is gone there: real arrival, real departure
  (`stopTimes`, `TripView.swift`). If the owner meant the journey page's rows, that is still to do.
- **3. The journey page's layout:** "These go there too" stays, but the page is cluttered: paddings and spacing to be looked at with (1).
- **4. The lock screen's steps (iOS, built 2026-12-18, not seen on the phone):** no "Leave for" step: from the start it says where the first
  vehicle leaves from and counts down to its departure. The countdown is the system's ("1 hr, 30 min", then "42 min"), right with the app asleep;
  while the app is kept awake (`JourneyAwake.running`) it is whole hours from two hours up, half minutes under three ("2½ min") and seconds in the
  last minute (`ContentState.countdown`). The last walk says "Walk to" and the place, with no time. Not asked for and not changed: the app's own
  bar ("Leave in 5 min") and Android's notification.
- **5. Later the same day (iOS built and on the phone, not looked at; Android and web type-checked, after APK 202612181958):** a passed stop's dot
  is solid with a paler ring (see-through, the line's end showed inside the first stop's); folded-away stops come in with waits that shrink
  (`stopInWait`), 12 px, no bounce; the maps' compass is in the top left corner (`AppMapView`), clear of the sheets' X, and the station's full
  map has one too; the lock screen shows the destination only, not BKK's "via ► destination".
- **6. Android's favourites editor works like iOS's (2026-12-18, APK 202612182021 on the phone, not published):** on Home, with the real
  cards, corner badges (minus asks first, arrow moves to a tab), a hold to drag (`ReorderList`, cards of any height), the chosen chip's menu
  (rename, move, delete), chips dragged, "New tab", and the Lines card's lines in a sheet. Tried on the Xiaomi: edit mode, a card dragged and
  put back, the remove question, the chip's menu, the lines sheet. Not tried: dragging chips, moving to a tab, renaming, dragging in the
  lines sheet, the page scrolling by itself at the edges. The old page and Settings' "Edit favourites" row are gone.
- **8. Android's sheets are the system's (2026-12-18, APK 202612182037 on the phone, not published):** `formSheet` pages of the tab's stack
  (react-native-screens, Material's bottom sheet). On the Map tab a stop or a vehicle opens its real page as a sheet at 42 % with the map
  live above, pulled up to the whole page (`sheet-station`, `sheet-trip`; the floating card stays only on the full-screen maps over a page,
  which are Modals). Every small sheet goes through one `/sheet` page as tall as its content (`BottomSheet` leaves its content in
  `lib/sheet.tsx`). Tried on the Xiaomi: a stop's sheet (opens, map pans above it, pulls up, X closes and unselects), the language picker
  (pick, drag down). Not tried: a vehicle's sheet, tapping another stop with a sheet open, the time filter, alerts, favourite sheet, stop
  picker, lines editor, the keyboard in a sheet. Known: the sheet's top corners are square, the round map buttons sit under the sheet.
- **9. Android's journey notification (2026-12-18, compiled, never seen):** title "line → destination", text "from stop · leaves hh:mm",
  expanded one row per leg with coloured badges (`modules/trip-follow`, `tripFollow.ts` `journeyContent`).
- **7. Marks and their names (2026-12-18):** the call-ahead buses are BKK's "Telebusz" (GTFS pickup_type 2), the accessible mark reads
  "Accessibility"; on iOS the marks beside departures grow no further than the text. iOS started with `KEEP_AWAKE=1` keeps the screen on.
- **Done 2026-12-18 (iOS, Android, web; iOS built and on the phone, the others type-checked):** "Other ways on" lists one way per path (where it
  gets on and off, whichever lines: `distinctWays`), three at most, two departures only when there is one path; the plan it would replace is above
  them, its times crossed out once its vehicle is gone; Start journey goes back to the list of plans.

## T-75: Android: speed and what iOS has (audit of 2026-12-18)

- **Status:** doing: the safe ones done 2026-12-18 (type-checked; no build, not on the phone)
- **Added:** 2026-12-18 (owner: Android surely has speed to gain; iOS's recent work may not all be there; address search and routing must work and be fast)
- **Found:** back from the background a departures list already kept its rows and live times (10 min, as iOS). Every ticket T-56 to T-72 has its Android part
  except the ones below. Address search and routing read as working end to end.
- **Done:** a trip's answer older than 10 min is no longer shown as live (the timetable with what `/realtime` holds, until the new answer); a trip page and other
  operators' departures left and opened again keep their last answer 10 min (`gcTime`, it was 5); the trip page's rows are drawn anew only when their own props change
  and its stats once per answer (it redrew all of it every second); `localParts` keeps the minute it worked out (Intl ran for every row at every tick); stop search
  reckons how often a stop is opened only for the stops that match; Photon gets 3 s, then the phone's own lookup (it had no limit); the planner's network is built
  4 s after launch (`useWarmPlanner`), not at the Plan tab's first opening; the widget's configuration screen uses the app's `Text`.
- **Left, each needs a look on the phone first:** reading the 5.9 MB stops file with the native `File.text()` instead of decoding it in JavaScript; one shared 1 s
  clock for lists and cards (iOS: T-57); `inlineRequires` and React Compiler; planning a question once instead of up to six times as walks and live times come in.
- **Done when:** the Redmi 9A opens a trip and the Plan tab without a visible wait, measured before and after.

## T-73: Our own address search, instead of Photon

- **Status:** parked 2026-12-18 (sized up and options weighed, see below; other features first)
- **Added:** 2026-12-16
- **Area:** `server/src/jobs/`, `shared/src/planner/placeSearch.ts`
- **Why:** photon.komoot.io refused connections twice on 2026-12-16, with minutes of answering in between. The web then has no
  addresses at all; Android falls back to the phone's own lookup (`mobile/src/lib/deviceGeocoder.ts`: whole addresses only, one answer).
- **Idea:** the import already reads OpenStreetMap's Budapest extract about once a month for the walks. Take the streets, house numbers
  and named places from it too and publish them as one more schedule file: searched on the device, offline, as fast as stops, no AWS cost.
  Measure the size first (a guess: under 1 MB for streets and house numbers).
- **Owner, 2026-12-18:** Photon cuts out too often on Android to rely on at all. The phone's own lookup can't replace it alone: it answers whole
  addresses only, one answer, nothing while typing, and it needs the network too. This file is the way; the web needs it only as far as it comes free.
- **Sized up 2026-12-18 (a sub-agent; counts measured with Overpass, sizes estimated but for the names):** size is no obstacle. In Photon's box
  (18.6–19.7, 47.1–47.9): 315,327 house numbers, 14,260 street names (55 KB brotli, measured), 51,917 named places. Streets about 0.5 MB brotli;
  with every house number about 1.5 MB; with named places and their kind about 2.1–2.5 MB (3.5–4 MB in memory): under the owner's 10 MB for
  always-on, so no opt-in. One binary file, typed arrays, no JSON; a prefix search over folded words; the number looked up in its street's block,
  else the nearest of the same parity, else the street's middle marked as about. What limits it is the data: house numbers on about 60–70 % of
  Budapest's buildings (about 40 % around it), places perhaps a third to a half of the shops, so businesses are helped, not solved: then the
  phone's own lookup (Android) or Apple Maps (iOS) when online; Photon is the same data and can go. The BBBike extract (61.6 MB) covers only
  18.76–19.41, 47.33–47.66 (no Szentendre, Vác, Százhalombatta). `osmPbf.ts` reads no relations: no town boundaries to tell two Petőfi utca
  apart (`addr:city`, postcode or the nearest place node instead). ODbL: "© OpenStreetMap contributors" in the app. About 5 days, 2 more for iOS.
- **If addresses only need to work online (options weighed 2026-12-18, quotas from memory: check before building):**
  1. Apple Maps Server API (the favourite): the same results as iOS, businesses included, free with the Apple developer account (about 25,000
     requests a day); needs a signed token, so a small Lambda handing out short-lived ones. To check first: Apple's terms for use from an Android app.
  2. Google Places Autocomplete: the best coverage of businesses; a free monthly allowance, but a billing account with a card.
  3. Geoapify, LocationIQ, MapTiler: free tiers of a few thousand requests a day; the same OpenStreetMap data as Photon, so more reliable, not better.
  4. HERE: good businesses, a free tier, untried in Budapest.
  Not Nominatim's public server (its policy forbids search as you type). A middle way: the offline file for streets and house numbers (about
  1.5 MB) and Apple's search online for businesses.
- **Owner, 2026-12-18:** parked: keep these in mind, other features first.
- **Done when:** "Hajós utca 12" is found on Android in airplane mode as it is typed, and Photon is gone or only a fallback.

## T-74: Following one trip becomes part of the plan

- **Status:** todo
- **Added:** 2026-12-16 (owner)
- **Area:** `app/timetable/TripFollower.swift`, `TripView.swift`, the widgets; `mobile/src/lib/tripFollow.ts`, `mobile/modules/trip-follow/`
- **What:** no "Follow" as a feature of its own any more. A single trip is followed as a started journey (T-71): the same bar, the same
  lock screen view, one thing to learn.
- **To carry over first:** "Get off at the next stop" as a notification (a followed trip has it, a journey on iOS doesn't yet), and choosing
  the stop to get off at on the trip page. Android's journey notification is built on the followed trip's: keep that part.
- **To decide:** whether the trip page keeps a button that starts a journey with just that vehicle (from your stop to the one chosen),
  or only the planner starts one.
- **Done when:** `TripActivityAttributes` and the follow buttons are gone on iOS and Android, and nothing a followed trip could do is lost.

## T-77: "It looks like you missed it": the position, used for one thing only

- **Status:** todo (to be agreed before building)
- **Added:** 2026-12-18 (owner)
- **Area:** `app/timetable/ActiveJourney.swift`, `JourneyAwake.swift`; `mobile/src/lib/tripFollow.ts`, `mobile/modules/trip-follow/`
- **What:** in a started journey, around a vehicle's departure, compare where the phone is with where that vehicle is. If the vehicle has
  left and the phone is clearly not on it, one notification: "It looks like you missed the 61. See other ways?" A touch opens the other
  ways on, planned from where the phone is. Nothing else in a journey uses the position (owner): steps go on by the timetable and live times.
- **Rule to start from:** both positions fresh (the vehicle's under 30 s old, the phone's under 20 s and accurate to 50 m), the vehicle more
  than about 150 m past the stop, the phone still within about 100 m of the stop or more than 300 m from the vehicle. Never in the metro
  (no vehicle positions, no GPS). Once per vehicle. Without the permission nothing changes.
- **To settle:** iOS already holds background location during a journey to stay awake (`JourneyAwake`: the position is not read); Android
  would need the permission and a location-type foreground service. False alarms are the risk: poor GPS, a bus held at the stop.
- **Done when:** boarding late on purpose in a test (standing at the stop while the bus leaves) brings the notification within a minute on
  iOS, its touch opens the other ways from the stop, and a normal boarding brings none on ten rides.

## T-78: Alerts for a favourites tab

- **Status:** in progress (step 1 done on iOS, 2026-12-18)
- **Added:** 2026-12-18 (owner)
- **Area:** `app/timetable/Views/HomeView.swift`, `Views/Alerts.swift`, `Models/Favorites.swift`; later `server/`, `mobile/`, `web/`
- **What:** a tab of favourites is the unit: its alerts are the ones on the lines its cards show (a stop counts for its card's lines,
  not for every line that stops there), in force now or starting within 24 hours. Works planned for later stay on the lines' pages.
- **Step 1, in the app (done on iOS):** Home shows the chosen tab's alerts above its favourites (`AlertsSection(within:)`), and a dot marks
  every tab that has some (`HomeView.alerted`, read from `AlertsCache`). To do: the same on web and Android; decide whether Home should
  show one folded bar only, so the departures stay at the top.
- **Step 2, notifications (to be decided):** one toggle per tab, weekdays only or every day (owner: no hours, it would overcomplicate).
  The owner does not want the server to hold anyone's favourites, nor a hash of them. Two ways that keep to that:
  (a) a push topic per line at Google's push service: the phone subscribes itself, the server publishes "new alert on line 61" and
  never knows who listens; a second, weekday-only topic per line does the toggle; Google holds the list per install, and iOS gains the
  Firebase library; (b) the server keeps bare device tokens and wakes every phone silently on a new alert, the phone decides: late or
  missing on iOS in Low Power Mode and after the app is swiped away. The phone checking by itself is out: gaps of an hour or more on iOS.
  Either needs a scheduled check of the alerts on the server that publishes only the new ones (free tier).
- **Done when:** a new disruption on a line of a tab with alerts on reaches the phone within a couple of minutes, once, and a tab set to
  weekdays stays silent at the weekend.

## T-79: Found by the automated testing night (2026-12-19), not fixed

- **Status:** todo (each item to be confirmed by hand first: found by agents tapping through the iOS 27.2 simulator after midnight)
- **Added:** 2026-12-19
- **Fixed that night, on the branch `automated-testing`:** a favourite with a group id that no longer exists opened "Stop not found";
  other-day plans listed today's vehicles under "These go there too" (iOS and shared planner); a journey's minutes disagreed with its
  times; "1 stops"; "Leave in 3,240 min"; "1 minute" on the lock screen; night lines black on black in dark mode.
- **Bugs left:**
  1. A stop page stays at landscape width after rotating to landscape and back (reproduced twice; leaving the page cures it).
  2. Start journey on a plan left open after its first vehicle has gone starts it without a word ("Get off in 19 min"); starting a
     journey replaces a running one without asking.
  3. "Other ways on" for a later ride lists departures from before the journey began under "Already left: on one of these?".
  4. The lock screen can show an old countdown while the phone sleeps (6 min shown, 9 min on waking), and stayed "0 min · Leaves
     from" for half a minute after the departure.
  5. After the position jumped 1.7 km the plan list kept one plan from the old place (once).
  6. Routes: a drag that starts on a line tile did not scroll the page (synthetic touches: try with a finger).
  7. S70 opens with the stop and "Towards" both Budapest-Nyugati, so "No departures" until swapped.
  8. A followed trip's lock screen: the age label is cut ("<1…"), the countdown reads "24:−−".
  9. Same From and To gives a plan "00:00 – 00:00, 1 min, Fastest, Walk".
- **Rough edges:** "Fastest" on a card that looks slower than its neighbour; a plan with a 22 min walk listed above one that leaves at
  the same time and arrives 12 min sooner; "These go there too" rows you cannot reach in time; "1 h 0 min"; line pages count "1404 min"
  to tomorrow's departure (by rule they count in minutes; stop pages write hours); changing the text size or the language sends you
  back to the tab's first page (`.id(size)` at the root); a new long-named tab is not scrolled into view and a second "Home" is
  accepted; "–" with no word on a card whose line has nothing coming; stop search forgives no typo and finds no address; past days
  can be picked in the timetable's calendar and snap back; the trip header's second line is a via stop with no label; Routes search
  looks only inside the chosen kind; a full trip page has no fold under 10 passed stops and an opened fold cannot be closed again.
- **Suggested features (the testers', ranked by me):** "No more today · first tomorrow 04:21" on favourite cards and nearby rows;
  the journey sheet marking what is behind you; a journey for another day as a reminder with its day ("Mon 06:24") rather than a live
  journey; ask before replacing a running journey; planned changes of the next day or two counted in Home's bar; a Follow button on
  the map's vehicle card; "Not in service" on a grey vehicle; repair a favourite whose stop no longer resolves; typo-tolerant stop
  search. (Using the position to notice a missed vehicle was suggested again: T-77.)
- **Round 4 (re-check of the fixes, 01:00):** all seven seen working except the lock screen of a journey days away, which still
  read "12 hr"; it now shows the day and time (built, not seen). New: tapping the Live Activity opened the other installed build
  (`com.actegon.timetable`, Debug) since both claim the URL scheme, a simulator-only matter; a journey keeps "My location" in the
  language it was planned in; walk chips on a plan card differ from the text by a minute ("4" beside "3 min walk"); the line page
  wrote "-55 sec" for a bus just gone; "Get off at" lists the boarding stop first; the map's layers menu jumps after each toggle;
  in dark mode the journey bar is hard to read over yellow tiles. Suggested: an in-app mark for a followed trip with a stop button;
  remember the Plan destination across a relaunch.
- **Test data, not bugs:** the simulator's "Astoria M / M2" favourite points at a tram platform (F01013), so its card shows "–".

## T-80: Share a journey

- **Status:** todo (to be agreed before building)
- **Added:** 2026-12-20 (owner)
- **Area:** `shared/src/planner/` (a journey to and from a link), `web/src/pages/JourneyPage.tsx` + `web/src/main.tsx` (a route that opens a
  link); share buttons on iOS (`ShareLink`), Android (`Share.share`) and the web (`navigator.share`)
- **What:** a Share button on a planned journey and on a started one. It sends a link; whoever opens it sees the whole journey (each leg,
  vehicle, change, walk) with its live times, the same page the planner shows.
- **Idea to start from (no server, nothing stored):** the link holds the journey itself, e.g. `/j?d=<service date>&l=<trip id>.<from
  stop>.<to stop>~…` plus the walks' ends. The web app rebuilds it from the static schedule and keeps it live from `/realtime`, like any
  journey. Today the web journey page only reads the planner's in-memory selection (a reload goes back to `/plan`), so it needs this anyway.
- **To decide:**
  1. Who opens it: anyone in a browser (the web app; works without our apps), or the apps open it too (universal link / app link).
  2. Started journey: only the plan, or also which step you are on now ("on the 61, 4 stops to go").
  3. Message text next to the link (e.g. "I arrive at Széll Kálmán tér at 17:42"), which changes if the journey is late.
- **Done when:** sharing a planned and a started journey from each app gives a link that opens the same journey with live times in a
  phone browser where our app was never opened, and a journey of yesterday says it is over.

## T-81: Plan on from the vehicle you are on

- **Status:** doing: steps 1 to 3 done (iPhone, 2026-12-24: the planner's start, and an icon in the trip page's top bar beside Follow, which goes with T-74). Left:
  (4) "Other ways on" while riding. (5) Android has both since 2026-12-24 (`useVehicleFinder`, `OnBoardButton`, shared `vehicleMatch.ts`); not on the web (owner)
- **Added:** 2026-12-23 (owner)
- **Area:** `shared/src/planner/` (`raptor.ts`, `plan.ts`, `activeJourney.ts`) and its Swift copy `app/timetable/Models/Planner/`; the trip pages
  (`TripView.swift`, `web/src/pages/TripPage.tsx`, Android's `trip/[id].tsx`)
- **What:** on a trip's page, "Where to?": pick a destination, get the ways there that begin with this very vehicle: stay on until X, change
  to Y. Choosing one starts it as a journey (T-71), already on board.
- **Why it isn't there:** a plan starts from a point, on foot (`PlanQuery.from`). Planned from the next stop, the search may put you on another
  vehicle, asks for 60 s to spare to board the one you sit in, and `finish` may move the first ride to a later trip. "Other ways on" plans
  from where you get off, so it can't say "get off two stops sooner" (left open in T-71).
- **Engine:** a query can start `aboard` (trip id, service date, the last call it left) in place of `from`.
  - The search starts with this trip as its first ride: each stop still ahead is reached at the vehicle's live time, and changes go on from there.
    One search covers all the stops ahead; the vehicle counts as one of the 5 rides.
  - `finish` keeps the first ride's vehicle and boarding stop (no `later(0)`, no other boarding stop). Where to get off stays free, so the
    existing choice of the best change applies.
  - No walk from the start, no direct walk, no hurry to the first vehicle. The "different routes" searches skip the first ride.
  - "Stops ahead" = arrival by live time still to come; one the vehicle is standing at counts.
  - Already works: a journey whose first vehicle has left (`earlier.ts` makes them), live times, swapping the rest.
  - Live times: ask `/realtime` for the stops ahead (60 a request) before the first plan, else a late vehicle is planned on the timetable.
- **Screens:** a "Where to?" button on the trip page opens the planner's own place picker (recent places, stops, addresses), then the planner's
  list, with "On the 61 · next stop Móricz" in the place of the start. Then the journey page and Start as they are.
- **Steps:** (1) TypeScript engine and a script that checks it, (2) Swift copy and parity cases, (3) iOS screen, (4) "Other ways on" while riding
  uses it too (T-71's open point), (5) web and Android screens.
- **Not in it:** vehicles the timetable doesn't
  have (replacement runs: the button is hidden); arrive-by.
- **Decided (owner, 2026-12-23):**
  - Only for a vehicle you are already on. Not on it yet: the ordinary planner does that, and here it would need asking where you get on.
  - A sooner vehicle from your next stop gets no special handling: it shows up as "get off at the next stop, take the ...".
  - With a journey already started, this one replaces it, after asking.
- **Follows from that:**
  - The button is there only while the trip is under way (it has left its first stop and has a stop ahead). Its words say what it assumes:
    "I'm on it: where to?". Nothing asks where you got on: the journey starts at the last stop the vehicle left.
  - It doesn't replace Follow, which also serves a vehicle still to come. Both stay on the trip page; Follow goes with T-74, on its own.
- **Main way in (owner, 2026-12-23):** the planner's start: "the vehicle I'm on", found by the phone's position (T-82). The trip page's button is
  the second way, and the one for the metro, which has no GPS and sends no positions.
- **Done when:** for random trips under way, every journey found begins with that trip, its first change is at a stop still ahead, and it arrives
  no later than the best of one plan from each stop ahead (at most 4 more rides); TypeScript and Swift agree in `app/parity/planner/run.sh`; on
  iOS, a late vehicle's page leads to a started journey that says when to get off.

## T-82: "Which vehicle am I on?", found by position

- **Status:** todo, built together with T-81's iPhone screen (owner, 2026-12-23: the start of a journey could be the vehicle you are on, found by
  GPS). On the iPhone since 2026-12-24: right in the simulator put on three real vehicles, and on recorded traffic (`app/parity/vehicle/run.sh`); not
  tried on a real ride yet
- **Added:** 2026-12-23 (owner: "could be a cool function")
- **Area:** iOS first: the planner's start, `LocationManager.swift`, `VehiclesQuery` (`MapViewModel.swift`); the matching rule in `shared/`
- **What:** in the planner, "I'm on a vehicle" as a start. The app compares the phone's position with the vehicles around it and suggests the
  likeliest ("On the 61 towards Hűvösvölgy?"), others below it. A tap confirms, then T-81 plans on. It never picks one without asking.
- **Already there:** live vehicles in an area with trip, position, heading and time of the fix (`vehiclePositions(bbox)`, the map uses it); the
  phone's position to about 10 m. No server change. Only with the app open and only when asked, so no background location.
- **Rule to start from:** compare tracks, not one moment: a few fixes of both over 20-30 s, each vehicle's fix set against where the phone was
  at that fix's time; distance, direction and speed have to agree. Two close together (61 and 59 on one track): both are listed.
- **Limits:** the metro sends no positions and has no GPS (offer the lines of the nearest station instead); a vehicle's fix can be old; standing in a jam
  or at a stop looks like any vehicle there.
- **To settle:** T-77 keeps the position to one use *within a started journey*; this is before one starts and asked for, so it doesn't break that.
- **Done when:** on ten real rides (bus and tram), the right vehicle is first or second in the list within 30 s on at least nine.

## T-83: "I caught it": telling a journey that a change it called missed was made

- **Status:** built on all three 2026-12-23, not seen on a screen or a phone yet (neither the buttons nor the notifications)
- **Added:** 2026-12-23 (owner)
- **Area:** `shared/src/planner/` (`journeyMode.ts`, `live.ts`) and `app/timetable/Models/Planner/` (`JourneyMode.swift`, `JourneyLive.swift`);
  `ActiveJourney.swift` (the notification), the warning card in `JourneyBar.swift` / `JourneyView.swift`; web's and Android's `JourneyBar.tsx`, `active-journey.tsx`
- **Problem:** "You won't catch the 61 at Móricz" is worked out from times alone. If you ran, or the vehicle waited, the journey still counts it as
  lost: it never says you are on it, keeps the later arrival, and the warning stays. The only answer offered is "Other ways on".
- **What:** a second button beside "Other ways on", in the app's warning and on the notification. The journey then goes on aboard that vehicle:
  warning gone, its own arrival time back, next step "get off at …". Later changes are still watched and can warn.
- **Words (suggested):** "I caught it" · "Elértem" · "Consegui apanhar". The notification's body already names the line.
- **When it shows:** the warning can come long before the vehicle leaves, when "I caught it" makes no sense. So from a minute before its live
  departure on. The notification goes out first with "Other ways on" only; at that moment it is replaced, silently, by one with both buttons.
- **Rules:**
  - Stored with the journey, for that one vehicle (trip, service date, stop), so it survives a restart and every live update. Today each update
    works "missed" out afresh and would bring the warning back.
  - The rides before it count as finished, even if the feed still has the previous vehicle arriving later.
  - "Other ways on" stays under the journey, for a wrong tap; choosing one drops the mark.
  - From the notification it works without opening the app; the lock screen follows at once.
- **Not in it:** a cancelled vehicle that ran after all; having caught a different vehicle ("Earlier departures" in "Other ways on" does that).
- **Goes with:** T-77's "It looks like you missed it" should carry the same button.
- **Done when:** in a test journey whose change is called missed, the button (in the app, and on the notification with the app closed) puts you on
  that vehicle with its arrival, no live update brings the warning back, a later tight change still warns; TypeScript and Swift agree in
  `app/parity/planner/run.sh`.
- **Built:** `caughtRide` / `canCatch` in `journeyMode.ts` and `Journey.caught` / `canCatch` in Swift; the ride carries `caught`, the walk to it loses its
  connection, so nothing is left to be missed. iOS: a second notification category, swapped in silently when the vehicle leaves (only if the
  warning is still there), its button works without opening the app. Android: on the ongoing notification. The web's notification has no button.

## T-84: A journey's full map says the journey itself, without a second sheet
- **Status:** built on all three 2026-12-23; labels seen in the iOS simulator, not on the web or Android
- **Why (owner, 2026-12-23):** opening the map brought up a sheet with the journey, which is the page you came from.
- **Now (second round, the first one's two-line cards were disliked):** small white labels: the time at each stop you board or leave, the line's badge
  and minutes on each ride, a walking figure and minutes on each walk. Each shows only where it fits, so zoomed out it is calm and zooming in brings
  the details; the times at a change wait until their ride is 130 pt long on the screen. A ride's or walk's label is in the middle of the part in
  view and moves there once the map comes to rest. Only a tapped stop or vehicle opens a card.
- **Code:** `placeLabels` in `AppMapView.swift`, `journeyLabels` in `shared/src/planner/journeyMap.ts`: the same rules, keep them alike.

## T-85: Metro exits are easy to miss
- **Status:** todo, needs the owner's choices
- **Found 2026-12-23:** the data is live (48 stations, 273 exits) and the planner uses it, but it shows only as grey text at the end of a walk's row on the
  journey page; no map marks an exit. Nothing is said when a metro station itself is picked as an end, at changes inside a station,
  or for exits without a letter (24 of the 48 stations have none).
- **Do:** a labelled marker on the maps, a line of its own on the walk, "Exit" where there is no letter.
- **Open:** what to say when the station itself was picked.

## T-86: Hungarian endings on stop names and line numbers
- **Status:** built on all three 2026-12-23, squares as "téren" (owner, in the review); not seen in the apps; the exceptions wait for the owner's review
- **Why (owner):** "Nem éred el az 56-ost Hűvösvölgynél" instead of "56: ezt nem éred el Hűvösvölgy megállónál", in all five sentences: missed change,
  risky change, "ha … érsz, még eléred", other ways on from, arrived.
- **Forms:** where (-nál/-nél), to (-hoz/-hez/-höz), from (-tól/-től), the article (a/az/none), the line number's object form (56-ost, M2-est).
  Places that take -ban or -on have their own set (Zuglóban, Csillaghegyen).
- **How:** the rules are `shared/src/hungarian.ts` and its Swift twin `app/timetable/Models/Hungarian.swift`; the exceptions `hungarian.json` (the app has a
  copy). `app/parity/hungarian/run.sh` compares both on every stop name and line. Nothing runs on the server.
- **Review:** `web/review.html` on the dev server (launch.json: hungarian-review, port 5177): one name at a time in the real components, right is good,
  left the next ending; the article is a choice of its own (`article` in the list), and the card has the lines that stop there. Each choice is saved into both lists. After a new timetable: `npx tsx scripts/dump-hungarian-cases.ts --review` in `server/`.
- **Owner's rule (2026-12-23):** a town or a part of the city takes -on/-en (or -ban/-ben) without an article, also at HÉV stops and in double names;
  anything else -nál/-nél (Cinkota alsónál, a Sörgyárnál). Árpádföld keeps -nál by choice.
- **Company names (owner, 2026-12-23):** the name with "megállónál" (az Orion megállónál, a Tungsram megállónál). BudaPart is a proper name and keeps -nál.
- **By last word:** each word is -nál, -on (`onWords`: a Batthyány téren) or neither.
- **Wording (owner, 2026-12-23):** "4 perc alatt oda kell érned a Batthyány tér megállóhoz, így 6 perccel előbb érkezel" (always "megállóhoz", but stations);
  chip "Szoros" with "Átszállás a Batthyány téren"; chip "Lekésed" with "Valószínűleg nem éred el az 56-ost"; "Más lehetőségek a Batthyány térről indulva".
- **"You're there" with the stop** is only in Android's notification; the others show the stop under it, without an ending.
- **Fallback:** today's wording for a name no rule covers: house numbers, abbreviations ("Isk.", "Zrt."), slashes.
- **Exceptions known:** híd takes back vowels, Sashalom → Sashalmon, settlements and districts by hand (about 40-50 in BKK, about 1,100 train stations),
  "vá." is vasútállomás and stays. Also fixes "a MNB" (az MNB).

## T-87: Landmarks added to a stop's name left off in sentences
- **Status:** built on all three 2026-12-23 (owner's note from the review); not seen in the apps
- **Rule:** only in sentences, in every language, with one list; lists, headings and the map keep the full name. "Szent Gellért tér - Műegyetem" is
  "a Szent Gellért téren". Street corners ("a Baross utca és a Fóti út sarkán") and "Town, place" names stay whole (owner, 2026-12-23: not shortening
  at any price).
- **Setting:** "Short stop names", on by default (`short-names`).
- **Not when unclear:** if another stop on one of the same lines could be meant, the name stays whole. The 14 short forms are `short` in
  `hungarian.json`, written by `dump-hungarian-cases.ts --review` (again after a new timetable).

## T-88: "Use colloquialisms" switch, with crowdsourced names
- **Status:** todo (owner's idea, 2026-12-23)
- **What:** a setting, off by default (nobody is forced into it): sentences then use the names people say, "a Móriczon", "a Blahán", "a Széll Kálmánon", "az Örsön",
  "a Keletinél" for Móricz Zsigmond körtér, Blaha Lujza tér, Széll Kálmán tér, Örs vezér tere, Keleti pályaudvar. Lists, headings and the map keep the
  full name, as on the sign. Aimed at younger users.
- **Any language:** a list of names per language, so others can have them too; Hungarian first, and only Hungarian if the others have none worth using.
- **Crowdsourcing:** users suggest a nickname for a stop, and also a better ending or article for any name (T-86's lists). Nothing goes live by itself:
  suggestions wait for the owner, for example as cards on the review page (`web/review.html`).
- **To decide:** where suggestions are sent and kept (no paid AWS tier), how abuse is kept out, how many equal suggestions make a card.
- **Not in here:** shortening two-part names (T-87), which is for everyone.

## T-89: Android: compact, consistent layout; native sheets; fast on weak phones
- **Status:** done in code and looked at on the Redmi 9A (2026-12-24); left: the owner's own look, and publishing the APK
- **Order on pages:** service changes come after the thing itself: on a line's page and a trip's page the line / trip card and the stops first, notices below.
- **One scale:** now 14 font sizes (10 to 34) and 15+ spacings. Make tokens for text, spacing and radius in `mobile/src/theme.ts`, and use only those.
  Text and paddings smaller where they are too big, so more fits on the screen; touch targets stay 48 dp.
- **Service change sheet:** always full height, short or long, so they all look the same (owner, 2026-12-23; as on the iPhone); its badge and title clear of
  the round corners.
- **Sheets:** every one the system's own bottom sheet (`formSheet`), the same everywhere. Replace what is left of our own (`Modal`, hand-drawn drags) where
  it costs more than the system's.
- **Speed:** measured on the Redmi 9A (release build, `dumpsys gfxinfo`), before and after; no page worse.
- **Done:** tokens in `theme.ts` (7 text roles, 28 to 11; spacing on 4; 5 radii), every page and sheet on them; notices as ONE row under the card of what the page is
  about (on a line under the from / towards rows too), opened in place, so a long stop list never hides them; full-height notice sheet; the pickers, favourites,
  time, places and lines all on one `BottomSheet`; black badges edged only on the black page; dark navigation bar.
- **Stays a `Modal`:** the full-screen maps (a sheet's drag would fight the map's) and the name dialog; they are mounted only while open.
- **Measured, both builds back to back:** Home at rest 13.9 -> 10.2 s of CPU in 10 s (frames no smoother), Home scroll frames over 16 ms about 71 -> 45 %, a trip page at
  rest 17.5 -> 2.1 s (this one in separate runs), panning the map 7 to 11 -> 4 to 8 s, cold start 526 to 581 -> 512 to 544 ms. A journey's stops opening: the same, no gain.
- **Not better:** Home at rest still uses about a core: the countdowns' rolling digits draw some 20 frames each second.

## T-90: Web: no bottom sheets of our own
- **Status:** done and live (2026-12-24). Asked for by the owner (2026-12-23): with apps on both phones few will use the web on a phone, and hand-made sheets are costly to keep and
  make no sense on a desktop.
- **Rule:** what has a page of its own is opened by navigation; only what belongs to the page you are on stays, as a dialog.
- **On the map:** tapping a stop doesn't leave the map (owner, 2026-12-23). A small fixed card comes up at the bottom: the stop's name, its lines and one
  button, "Indulások megtekintése" ("See departures"), which goes to the stop's page. No dragging, no page inside it; a tap on the map or ✕ closes it.
  A vehicle gets the same card: line, destination, next stop, "Járat megtekintése" ("See trip"); it stays while the vehicle is followed.
  Back from the page returns to the map as it was left, the card included.
- **Navigation:** the started journey (its own page, from the bar), the planner's place picker with its map.
- **Dialog:** service changes (they must stay openable from any page), the departure time, what to save as a favourite, a Lines card's lines.
  One shared component on the browser's `<dialog>` (Escape, focus and the backdrop come from the browser): in the middle on a wide screen,
  at the bottom on a narrow one, no dragging.
- **Goes:** `useDragDown`, `useSheetHistory`, the map card's drag code, the `sheet` props of the stop group and trip pages.
- **Web only:** Android keeps its own system sheets, the map's with the whole stop page included. Pages are drawn in each app, `shared/` holds only logic and
  texts: take out of it only what Android doesn't use either, and type-check `mobile/` afterwards.

## T-91: Web: the Android layout pass, on desktop and phone widths
- **Status:** done and live (2026-12-24), looked at live in Chromium at 1280 px; not tried in Safari, Firefox or on a phone.
- **Done:** Android's scale as Tailwind tokens, notices as one row, two columns from 1280 px (the map, stops or nearby stops beside the lists), hover and
  pointer for a mouse, the dark theme's black icons and badges readable, a trip's rows drawn again only when they change.
- **Check at** about 375, 768 and 1280 px: compact spacing and type from one design scale, notices after the thing itself, nothing stretched or
  empty on a wide screen, speed.
- **Done when:** each page has been seen at the three widths before and after, and the shared parts still suit Android.

## T-92: Metro exits on the map, and the right one chosen
- **Status:** doing: all three steps done in code (2026-12-24), markers on the iPhone and the web. Live since 2026-12-24: the halls are gone
  from the published exits, and the web names and marks Exit B at Astoria. Left: the exit's name seen on Android's map
- **Found (2026-12-23):** every exit has a position (48 stations, 273 exits) and the walk already starts from the chosen one; the maps just don't mark
  it. The dots also run straight from the platform to it.
- **Wrong data:** where all exits hang off one underground hall (`LM2AS1` at Astoria: 60 s from the platforms, 30 s more to each of A to J), the hall is
  published as an exit without a letter, and often wins. Also at Blaha Lujza tér, Batthyány tér and Határ út.
- **Steps:** (1) `readExits` (`server/src/common/exits.ts`): a hall is walked through, not an exit, nor added back by `mergeOsmEntrances`; an Astoria case in
  `check-exits.ts`; planner parity. (2) A marker with its letter on the maps: `JourneyView.swift`, `AppMapView.swift`, shared `journeyMap.ts`, both
  `JourneyMap.tsx`; platform to exit drawn fainter. (3) The street walk measured for the best 3 or 4 exits before one is chosen.
- **Limits:** BKK's times to the exits are rough steps (90 s to every exit at Astoria); only timing on site makes them better.

**2026-12-24 (owner: Deák needs it badly):** an exit without a letter is called by the place BKK names it by: "Exit: Sütő utca"
at Deák Ferenc tér (A–E have letters). Eight exits at seven stations have such a name. The M1 platforms' own exits and the
stations with one exit stay "Exit": BKK and OpenStreetMap have no name for them. Needs a server deploy and an import, a web
deploy and a new APK.

## T-93: Which carriage and door to board on the metro
- **Status:** doing (owner, 2026-12-24): the data is in (`MetroDoors.swift`, from the article below), the drawing is on the iPhone's journey page
  (`MetroTrain.swift`). Since 2026-12-24 the list is published in the exits file (`server/src/common/metroDoors.ts`) and web and Android draw it too. Left: checking the data on rides. M2, M3 and M4; not M1, which is too short to matter.
- **What:** in a journey, the train drawn simply, carriage by carriage, with the door nearest the way out or the way to the next line marked.
- **Needs, per platform and direction:** where the escalators and stairs meet the platform (metres from the front of the train), which exit or line each leads to, the
  train's length, carriages and doors.
- **Not from the Leszálló app:** its door data is a developer's own collected work, partly sold in it, and copying it whole is likely protected by the EU's database
  right. Its author can be asked for a licence.
- **Door, not only the carriage (owner, 2026-12-24).**
- **A list to start from (owner's find):** https://velvet.hu/bpma/2015/06/17/metro/ : four pictures (M1 to M4) with the carriage and the door at each station, both
  directions, collected by its journalists in 2015. The article is © Index.hu, so its pictures aren't copied; what it says is checked against our own rides. M3 was
  rebuilt between 2017 and 2023, so its stations need checking first. It doesn't say which exit letter an escalator leads to.
- **Our own instead:** first see what OpenStreetMap has of platforms and escalators underground (from the extract the walking graph is built from), then fill in the rest on
  rides: a small page where you tap the door you got off at and what was in front of it.
- **The drawing (owner, 2026-12-24; done on the iPhone):** a low rounded box for each carriage (about 40 by 10), its doors as grey lines standing on the bottom edge, not reaching
  the top, the door to use in the brand colour, an arrow at the front the way it goes. No other icons, no numbers.
- **Which way it faces (owner, 2026-12-24):** as you see it standing on the platform, phone pointing at the train: it goes right to left on a platform between the tracks, left
  to right on one beside them (the metro keeps to the right); the boarding station decides. Done. The platforms are from Wikipedia's station
  pages, BKK's lifts and the distance between the two tracks; at a terminus the train may leave from either track, taken as between them. Right-hand running:
  the owner, and 97 to 100 % of the tracks' drawn length.
- **Deák Ferenc tér's street exit (owner, 2026-12-25):** the doors for M1, on M2 and M3; the article has none. The list matches the article's data in both directions, but for
  Puskás Ferenc Stadion, where the article gives the same doors both ways: OpenStreetMap has stairs at both ends, so ours (first and last door) stay.
- **Done when:** right on ten real changes and exits, on all three lines.

## T-94: Saved places in the planner: Home, and others you name
- **Status:** done, to be tried by the owner on the iPhone (owner, 2026-12-24): stories for the web first (`Planner / Saved places`), to choose between pills on the Plan page and rows in the place list.
  Owner: the pills go under the form, where there is room until a trip is planned
- **What:** Home is there from the start, empty until it is given an address; a tap plans the way there from where you are. A plus adds others by
  name and address. No icon to choose. Kept on the device (`plan-saved`).
- **Done:** web (live 2026-12-24), Android (tried on the Xiaomi) and the iPhone (tried in the simulator, `Views/SavedPlaces.swift`): the plus asks for the address first, then the name; an ✕ on "To" empties it, which
  brings the pills back.

## T-95: iPhone: Stops opened slowly, then a crash on the way to Home
- **Status:** waiting for it to happen again (owner, 2026-12-24: no recording now); then copy `Application Support/hangs` and the crash reports off the phone. Seen (2026-12-24, about 15:00, on the iPhone 16 Pro, iOS 18, Low Power Mode on, as usual)
- **What happened:** on the Routes page, a tap on Stops did nothing for 2 to 3 s. By the time the Stops page came, Home had been tapped too; after a few
  more seconds the app closed instead of showing Home.
- **Build:** 1.2 (6), installed from the Mac that day (commit adca56a, the map labels at 4 pt).
- **To check first:** the phone's crash and hang reports, once it is at home with the Mac: its `BudapestGONE` reports, and the app's own
  `Application Support/hangs` (`HangReports`, MetricKit). A report ending in `0x8badf00d` would mean iOS closed it for not answering.
- **Symbols:** of the last build before saved places (14:07, UUID 10B8F677-…): `~/Library/Developer/Xcode/Archives/2026-12-24/BudapestGONE-1.2-6-symbols`.
- **Looked at (2026-12-24, 17:00):** the phone has no report of it: none of the app's since 2026-12-21, no memory report since 2026-12-03, and MetricKit gave
  no past diagnostics. The reports of 2026-12-16, 18 and 21 are all the tapped reminder's (fixed, 47bf709); the one of 2026-12-11 is Metal's debug layer.
- **Ruled out in the simulator:** building all nearby stops at once. At Deák tér the main thread was busy 0.95 s of 10 s with it and 1.12 s with a lazy list
  (Home's own ticking included), so the lazy list was not kept.
- **New:** `HangReports` keeps crashes and processor overuse too, not only hangs (before, a crash's diagnostics were thrown away).
- **Next:** a Time Profiler recording on the phone itself, in Low Power Mode, while Routes, Stops and Home are tapped.
- **Done when:** the cause is known from a report, Stops answers a tap at once in Low Power Mode, and tapping through the five tabs quickly right after a
  start doesn't close the app.

## T-96: A departure that has gone counts to -9, not -10
- **Status:** to do (owner, 2026-12-25); very small. The iPhone's favourites first, then the web and Android.
- **What:** a departure that has left counts 0, -1, -2… before its row or time goes. At -10 the number gets a digit wider and pushes its neighbours aside for one second, just
  before it disappears. It should stop at -9 and start leaving then.
- **Where:** the iPhone's `Countdown.lingerSeconds` (10; `Models/Countdown.swift`); shared `LINGER_S` (`lookAhead.ts`) and `BOARD_LINGER_S` (`lineBoard.ts`), both 10. Around you already
  goes at 8 (`NEARBY_LINGER_S`). Check the favourites' cards for a limit of their own, and that a row on its way out keeps the last number it showed.
- **Done when:** on Home, a stop page and the line board, no countdown ever shows -10, on all three.

## T-97: iPhone: the planner's network built with less work, as on Android and the web
- **Status:** to do (owner, 2026-12-25). It is not known to be slow on the iPhone: measure first, on the phone in Low Power Mode.
- **Why:** the shared TypeScript build was made cheaper (2026-12-25; on the Xiaomi 9.0 to 9.5 s of work became 5.4 to 5.7 s, with the same results). The Swift copy still has the old loops.
- **What to bring over, where it helps:**
  - `ScheduleDecode.swift` `ensureTrips`: a throwing call for every number; read small ones (one byte, nearly all) in the loop itself, into arrays of the right size.
  - `PlannerNetwork.swift`, the day's timetable: go run by run (`patternRuns`, `runFirst`): a run's trips share a service, so the many that don't run that day are skipped at once.
    Leave out the sort when the trips are already in order.
  - `PlannerNetwork.swift` `minGraph`: a `Set` entry per trip and a dictionary lookup per hop and profile; take the quickest of a pattern's profiles first, then look up once per hop.
  - Nearby stops: leave out those too far north, south, east or west before working out the distance.
- **The owner's idea: the iPhone's tensor hardware** (Neural Engine, GPU). To look at after the above. First impression, not measured: the build is mostly unpacking, sorting and
  looking up, not matrix arithmetic, so it fits badly. The lower bounds (shortest paths over all stops) and the nearby-stop distances are the parts that could be put as arrays;
  try Accelerate on the processor before the GPU (Metal), as moving the data there costs time too. Results must stay equal to the web's.
- **Done when:** measured before and after on the iPhone, and `sh app/parity/planner/run.sh` finds no difference.

## T-98: Planner: find the connections that only work because something is late
- **Status:** to do (owner, 2026-12-26).
- **Now:** known delays go in before the search, so a late vehicle can be caught. But delays are only asked for at the stops of journeys already found, then the search runs again, up to
  3 rounds (`follow()` in `shared/src/planner/usePlanner.ts`). A vehicle late at any other stop is not known about, and a journey possible only because of it is missed.
- **What:** ask `/realtime` for the stops around the start and the destination up front, together with the first search, so that the first round with delays already has them.
- **To decide:** how many stops (requests and mobile data count, and no paid AWS tier), and whether the busiest places to change are worth asking for too. A late vehicle at a change
  far from both ends would still be missed without them.
- **Stays as it is:** arrive-by, and leaving more than 90 minutes from now, use the timetable only.
- **Where:** shared (web and Android), and the iPhone's Swift copy: check how it asks for delays first.
- **Done when:** a made-up case, where a journey works only because a vehicle is late at a stop no scheduled journey uses near the start or destination, is found on all three; the first
  results come no later than now; `sh app/parity/planner/run.sh` finds no difference.
