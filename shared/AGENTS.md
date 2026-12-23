# shared/

TypeScript used by `web/` and the Android app (`mobile/`), imported as `@gone/shared/<path>` (no build step: apps compile
the `.ts` sources). pnpm workspace at the repo root.

## Rules
- No DOM. `tsconfig.json` has no DOM lib on purpose; `src/globals.d.ts` declares the few globals both runtimes have (fetch,
  timers, TextDecoder). Anything else (storage, files, device language, location, foreground events, analytics) goes
  through `src/platform.ts`, which each app installs before any shared module runs (`web/src/platform.ts`).
- `src/i18n.ts`, `src/i18n.pt.ts`: every text of web and Android, and the source of the iPhone's shared ones: after changing one run
  `npx tsx ../shared/scripts/sync-ios-strings.ts` from `server/`.
- React hooks are fine (`react`, `@tanstack/react-query` are peer dependencies); markup is not: UI stays in each app.
- `src/hungarian.ts` + `.json`: Hungarian endings on stop names and lines; mirrored by iOS, check with `app/parity/hungarian/run.sh` (T-86).
- `src/schedule/{decode,engine}.ts` are also imported by `server/scripts/check-schedule-parity.ts` and mirrored line by line
  by iOS (`app/timetable/Models/Schedule/`): after changing them run the parity check (server/AGENTS.md).
- `src/planner/`: offline journey planner ([docs/planner.md](docs/planner.md)). `usePlanner.ts` wires it to the schedule store,
  the stops snapshot and `/realtime`; `places.ts` holds the form, recent places and the `walk-kmh` setting. Web: `/plan`.
- Storage keys (`favorites-v2`, `locale`, …) are the same on every platform: favourites export/import moves between them.
- `src/routePage.ts`: which stop a line's page shows and its departures there (web and Android; iOS: `RouteDetailsViewModel`);
  `lineRequest(more)` / `lineDepartures(..., more)` drive its "Show more".
- `src/lookAhead.ts`: the hours, row counts and linger times the three apps must agree on (iOS is the reference; each
  number names its Swift source).
- Page models shared by web and Android (markup stays in each app): `departureRows.ts` (`departureKey`, the one key for a
  departure row everywhere: it ends with the scheduled time, so a loop line's two calls differ; kept, leaving and new rows;
  the reading rows are compared by before they redraw), `favoriteCard.ts` (a favourite's request, title and link; page
  names differ per app, so links are built with roots: `favoritePath(link, roots)`), `timetableView.ts`, `routesList.ts`
  (`stationLinesUrl(root, …)`), `nearbyDepartures.ts`, `alerts.ts` (one list of every current alert, stored, filtered by line or stop).
- `favoriteActions.moveTab(id, to)` takes a step (-1 / 1) or `{ before }`. Favourites that couldn't be read (storage failed,
  text that isn't JSON) are not replaced by an empty list: the next change joins what the device holds, damaged text is kept
  under `<key>-damaged` (`web/scripts/check-favorites-read.ts`).
- Start: the stored packs become usable first, the stops snapshot ~60 ms later (`schedule/store.ts`, `STOPS_AFTER_MS`);
  `useStopsSnapshot().pending` tells lists to wait for it instead of asking the API; code outside React that needs the
  stops awaits `storedStopsLoaded()` (the Android widget).
- Journey mode (T-71): `src/planner/journeyMode.ts` (rules, no state: where you are, what is wrong ahead, putting another way on in
  the place of the rest) and `activeJourney.ts` (the one started journey, kept in storage with its last times; `useRest` plans the
  other ways on). Each app's `JourneyBar.tsx` draws it.
- `src/planner/placeSearch.ts`: addresses for the planner's ends from Photon (photon.komoot.io; only the typed text and, for
  English, `lang=en` leave the device; `lang` accepts en/de/fr only). `src/planner/osmFootRouter.ts`: walking metres at a
  journey's ends and the walks' lines for its map from the OpenStreetMap foot router (web and Android; iOS: Apple Maps).
- The engines rely on the TRIPS order of the format (runs sorted by pattern; within a run trips sorted by start) and on
  travel and dwell times being non-negative: an encoder change that breaks either breaks departures.
- `gql` throws when an answer has errors and only null fields (Retry, not "not found").
- Map layers (`mapData.ts`): `chosenKinds(layers.lines)` is null with no kind or every kind ticked, otherwise the ticked kinds;
  `kindGroups` narrows stop groups, platforms and their lines to them, `shownVehicles({ kinds })` the vehicles. A replacement
  bus counts as what it replaces (`layerKind`); a vehicle without a line always shows. Cases in `web/scripts/check-shared-models.ts`.

## Commands
- Type-check: `pnpm --filter @gone/shared typecheck` (or `npx tsc -p .` here). Web's `npx tsc -b` also checks what it imports.
