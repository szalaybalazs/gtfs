# web/

React 19 + Vite 8 + TanStack Query + Tailwind 4 PWA, pnpm. No test runner; Storybook exists (`pnpm storybook`, always on port 5890, reserved for it; never run it on 6006).

## Commands (run from web/)
- Type-check: `npx tsc -b` (what `pnpm build` runs first). Lint: `npx oxlint <paths>` (a few existing warnings in
  `useGeolocation.ts`, `glmap.ts`).
- Dev: `pnpm dev`. `/graphql` proxies to the live API unless `API_PROXY` is set; `/schedule` and `/realtime` proxy to
  budapestgone.com unless `SCHEDULE_PROXY` is set (see server/AGENTS.md for `serve-schedule`). Launch configs in
  `../.claude/launch.json`: `web`, `web-local`, `web-schedule` (5175, local schedule + live API), `storybook`.
- Engine parity with the server: `server/scripts/check-schedule-parity.ts` imports `src/lib/schedule/{decode,engine}.ts`
  directly, so those two files must stay free of DOM, storage and `import.meta.env` (type-only imports are fine).

## Departures data flow
- `src/lib/schedule/store.ts`: the offline schedule in IndexedDB (`offline-schedule`: `files` = content key -> ArrayBuffer,
  `kv` = manifest, rejected version). Stored copy used at start; manifest checked at start and on tab focus at most every 30 min;
  only new keys downloaded, one transaction per version. It also installs the stops snapshot (`stations` file) into
  `src/lib/stopsSnapshot.ts`, which no longer fetches anything itself.
- `src/lib/schedule/engine.ts`: departures with the server resolver's semantics + realtime merge. `RouteBook` = line variants and
  "A-B" combined services, from the route table file.
- `src/lib/schedule/realtime.ts`: one batched `/realtime` request for all lists (8 s freshness, 40 ms batching, refreshes every
  stop asked for in the last 30 s, sorted chunks of 60). `realtimeNow` never waits: the deltas at hand (last ones up to 90 s
  old), plus a `pending` promise; `useDepartures` recomputes when it settles. Data-level test: `scripts/check-realtime-now.ts`
  (slow, failing and recovering `/realtime`; how to run it is in its first line).
- `src/lib/schedule/departures.ts` + `src/lib/useDepartures.ts`: offline part first; stops of other operators (Volán/MÁV) from
  GraphQL in a second query, merged in when it arrives (kept on failure); whole request from GraphQL only while the schedule isn't
  loaded (a failing `/realtime` keeps the schedule's times, never the API). Query key `['departures', ids, routeIds, limit, after, arrivals, perLine]` is relied on by
  Storybook stories.

## Traps
- Probing modules from the browser console with `import('/src/lib/…')` can give a different module instance than the app's after
  an HMR update (Vite adds `?t=`), so state looks empty. Check behaviour through network requests or the UI instead.
- The old dev proxy dropped query strings on `/graphql` (`rewrite: () => '/'`); now kept.
- `REFRESH_MS` (15 s) drives departures refetches; `useSteadyLimit` keeps the query key from changing often.
- Settings shows the offline storage size and a "Delete and re-download" action (`resetSchedule`).
- i18n: `src/lib/i18n.ts` (en + hu in one file) and `i18n.pt.ts`; every key needs all three.
