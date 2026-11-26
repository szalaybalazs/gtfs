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

## T-5: Make the map's bottom sheets intuitive (iOS)

- **Status:** doing (2026-11-26): web approved; iOS ported (shared `VehicleHeader`/`TripHeader`/`StopHeader` in `Views/HeaderCards.swift`, one sheet whose header stays while `TripBody`/embedded `StationDetailView` grow under it, `latestDelay`, newest-report age, Trip details, Stop details + platform minimap, slate unassigned vehicles). round 2 after the owner's try: Close text button that closes from any size, stable small-sheet height (reserved rows, animated), stop page prefetched hidden under the small card, layers/locate fixed bottom right (the sheet covers them), favourites runs keyed per departure, map badges grow/fade in place, low-floor marker setting respected. Round 3/4: BKK's single via from the schedule's stop headsigns (`viaOf`/`currentVia`); the sheet's page is always mounted and only the header+button set its height, against a one-frame freeze when pulling up/down (cause inferred from code, not profiled). Round 5 (measured in the simulator with a frame logger): a hidden page ticking every second cost 33-50 ms per second; pulling up laid out the page from zero height (trip: 250-600 ms incl. its mini map, stop: ~385 ms). Now the page is laid out at full size and only hidden, its clocks pause while hidden, sheet lists are lazy: pulling up the trip sheet ~110 ms in the simulator; the stop sheet not re-measured. Release build passes; round 2 not yet checked on a device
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
