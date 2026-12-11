# shared/

TypeScript used by `web/` and the Android app (`mobile/`), imported as `@gone/shared/<path>` (no build step: apps compile
the `.ts` sources). pnpm workspace at the repo root.

## Rules
- No DOM. `tsconfig.json` has no DOM lib on purpose; `src/globals.d.ts` declares the few globals both runtimes have (fetch,
  timers, TextDecoder). Anything else (storage, files, device language, location, foreground events, analytics) goes
  through `src/platform.ts`, which each app installs before any shared module runs (`web/src/platform.ts`).
- React hooks are fine (`react`, `@tanstack/react-query` are peer dependencies); markup is not: UI stays in each app.
- `src/schedule/{decode,engine}.ts` are also imported by `server/scripts/check-schedule-parity.ts` and mirrored line by line
  by iOS (`app/timetable/Models/Schedule/`): after changing them run the parity check (server/AGENTS.md).
- `src/planner/`: offline journey planner ([docs/planner.md](docs/planner.md)). `usePlanner.ts` wires it to the schedule store,
  the stops snapshot and `/realtime`; `places.ts` holds the form, recent places and the `walk-kmh` setting. Web: `/plan`.
- Storage keys (`favorites-v2`, `locale`, …) are the same on every platform: favourites export/import moves between them.
- `src/routePage.ts`: which stop a line's page shows and its departures there (web and Android; iOS: `RouteDetailsViewModel`).

## Commands
- Type-check: `pnpm --filter @gone/shared typecheck` (or `npx tsc -p .` here). Web's `npx tsc -b` also checks what it imports.
