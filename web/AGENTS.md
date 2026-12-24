# web/

React 19 + Vite 8 + TanStack Query + Tailwind 4 PWA, pnpm. No test runner; Storybook exists (`pnpm storybook`, always on port 5890, reserved for it; never run it on 6006).

**Where offline matters (owner, 2026-12-18):** iOS and Android come first for anything that has to work offline; people will use those apps, and the
web app is mostly the owner's way to try things in a browser. The web still gets features, and what comes free from `shared/` (the stored
schedule) stays; offline work that only the web would need comes last.

## Commands (run from web/)
- Type-check: `npx tsc -b` (what `pnpm build` runs first). Lint: `npx oxlint <paths>` (a few existing warnings in
  `useGeolocation.ts`, `glmap.ts`).
- Dev: `pnpm dev`. `/graphql` proxies to the live API unless `API_PROXY` is set; `/schedule` and `/realtime` proxy to
  budapestgone.com unless `SCHEDULE_PROXY` is set (see server/AGENTS.md for `serve-schedule`). Launch configs in
  `../.claude/launch.json`: `web`, `web-local`, `web-schedule` (5175, local schedule + live API), `storybook`.
- Most logic lives in `../shared/src` (imported as `@gone/shared/…`, see `shared/AGENTS.md`); `src/lib` keeps only browser
  code (map, geolocation, compass, analytics, theme, navigation). `src/platform.ts` gives shared code its browser side
  (localStorage, IndexedDB, fetch origin, `fresh=1` after a reload); `main.tsx` imports it first.
- pnpm workspace at the repo root (`web`, `shared`); the lockfile is the root one.

## Layout
- `components/Layout.tsx`: tabs along the bottom below 768 px, a side menu that is always open from there. Its width is the CSS variable
  `--sidebar` (0 on phones, `index.css`): whatever is `fixed` and fills the page starts at `left-[var(--sidebar)]`.
- **Sizes** (`index.css`, the same scale as Android's `theme.ts`): `text-page|title|section|row|body|note|tag` (line heights included),
  `rounded-small|control|card|sheet`, `p-gutter`, `space-y-section`, `list-row` (a tappable row). No one-off `text-[15px]`.
- **Wide screens:** a page's column is `page`, and from 1280 px `two-col` puts beside it what a phone has further down (map, stops, nearby).
  What can be clicked shows it to a mouse (`hover:`).
- **No bottom sheets (T-90):** what has a page is opened by navigation (the started journey `/journey`, the planner's places `/plan/from|to[/map]`); what
  belongs to the page you are on is a `components/Dialog.tsx` (the browser's `<dialog>`). The map's card (`MapCard`) only links to the page; Back finds the
  map and the card as they were (`lib/mapMemory.ts`).
- **Service changes:** one row (`Alerts`) right under the card of what the page is about, as on Android.
- **Dark theme:** the page is pure black. Black badges get an edge only straight on it (`onCanvas`, `lib/canvasEdge.ts`).

- Two columns (from 1280 px): the page scrolls the main one, `components/SideColumn.tsx` scrolls by itself under the header (`--header`, set by `NavBar`).
- A page's small map opens the big one in `Dialog` without a title (`MiniMap`), not full screen: that looked like the Map page.
- `/map`: stops and vehicles are layers of the map (`lib/mapSprites.ts`, pictures drawn on a canvas); only the selected one, your place and a trip's
  own stops and vehicle are HTML markers. 430 markers made iPhones lag (2026-12-24): don't add per-stop or per-vehicle elements there.

## Departures data flow
- `shared/src/schedule/store.ts`: the offline schedule, stored through the platform (web: IndexedDB `offline-schedule` in `src/platform.ts`, with
  `files` = content key -> ArrayBuffer and `kv` = manifest, rejected version). Stored copy used at start; manifest checked at start and on tab focus at most every 30 min;
  only new keys downloaded, one transaction per version. It also installs the stops snapshot (`stations` file) into
  `shared/src/stopsSnapshot.ts`, which no longer fetches anything itself.
- `shared/src/schedule/engine.ts`: departures with the server resolver's semantics + realtime merge. `RouteBook` = line variants and
  "A-B" combined services, from the route table file.
- `shared/src/schedule/realtime.ts`: one batched `/realtime` request for all lists (8 s freshness, 40 ms batching, refreshes every
  stop asked for in the last 30 s, sorted chunks of 60; a request is given up after 5 s, 8 s with `fresh=1`; an answer from an
  older feed than the one held is ignored; cancellations age like the deltas). `realtimeNow` never waits: the deltas at hand (last ones up to
  10 min old), plus a `pending` promise; `useDepartures` recomputes when it settles. Data-level test: `scripts/check-realtime-now.ts`
  (slow, failing and recovering `/realtime`; how to run it is in its first line).
- `shared/src/schedule/departures.ts` + `shared/src/useDepartures.ts`: offline part first; stops of other operators (Volán away from Budapest) from
  GraphQL in a second query, merged in when it arrives (kept on failure); whole request from GraphQL only while the schedule isn't
  loaded (a failing `/realtime` keeps the schedule's times, never the API). Query key `['departures', ids, routeIds, limit, after, arrivals, perLine, atLeast, hours]` is relied on by
  Storybook stories (`hours`: null by default, 6 for favourite cards).

## Traps
- Probing modules from the browser console with `import('/src/lib/…')` (or `/@fs/…/shared/src/…`) can give a different module instance than the app's after
  an HMR update (Vite adds `?t=`), so state looks empty. Check behaviour through network requests or the UI instead.
- The old dev proxy dropped query strings on `/graphql` (`rewrite: () => '/'`); now kept.
- `REFRESH_MS` (10 s, as iOS) drives departures refetches; trip pages ask the API every `TRIP_REFRESH_MS` (15 s); `useSteadyLimit` keeps the query key from changing often.
- Settings shows the offline storage size and a "Delete and re-download" action (`resetSchedule`).
- Departure rows are memoised (`memo(DepartureRow, sameRow)` in `components/Departures.tsx`): a new row prop must be added
  to `sameRow`, or the row won't redraw for it.
- `components/LineBadges.tsx` works out its rows from `badgeWidth()` (RouteBadge.tsx): a change to the badge's size or font goes into both.
- A walk's dots on the journey map are points placed per zoom (`walkDots`, JourneyMap.tsx): MapLibre stretches `line-dasharray` between whole zooms.
- `components/ReorderRow.tsx`: wrapping drag-to-reorder row (Home's tab chips, pointer events); `ReorderList` is the vertical one.
- The planner's picker asks photon.komoot.io for addresses, and the journey map asks routing.openstreetmap.de for the walks'
  lines, both straight from the browser (shared modules, see shared/AGENTS.md).
- Data-level tests in `scripts/` (how to run each is in its first line): `check-realtime-now.ts`, `check-favorites-read.ts`,
  `check-shared-models.ts` (favourite requests and links, row keys and readings, chips, `moveTab`).
- i18n: `shared/src/i18n.ts` (en + hu in one file) and `i18n.pt.ts`; every key needs all three.
- The owner's iPhone has iOS 18, the simulator here only a newer one: in a box as tall as its content (a `Dialog`), don't use `flex-1` for the part that
  scrolls; its 0 % counts as no height there (2026-12-24, the dialog closed up to its title). `flex-initial min-h-0` is right.
