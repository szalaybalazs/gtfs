# Journey planner

An offline journey planner engine in TypeScript: no UI and no network of its own. Web and Android use it through `usePlanner.ts`
(plans) and `useLiveJourney.ts` (a planned journey on live times); iOS has a Swift copy (`app/timetable/Models/Planner/`, keep in step).
Code: `shared/src/planner/` (`network.ts`, `raptor.ts`, `bounds.ts`, `plan.ts`). Try it: `cd server && npx tsx scripts/try-planner.ts`
(plans named Budapest trips, checks invariants, measures; reads the local `timetable.sqlite` only).

## The idea
Planners assume one walking speed for everyone. Someone who needs 17 minutes to the metro where the planner assumes 20
is told about a later metro, misses a bus further on, and a small difference at the start becomes a large one at the end. So:

- **Walking speed is personal** (`walkKmh`), and every connection is measured against it.
- **Hurry options**: journeys that work only if you are at some stop a little sooner. Each says on which leg, by how many
  seconds, at what pace, what it gains at the arrival, and where you end up if you miss it.
- **Fragile transfers**: connections with little to spare are flagged, with the arrival you fall back to.
- **Different routes**, not the same line one departure later: fewest transfers, least walking, robust.

## API
```ts
const net = buildNetwork(scheduleData, stopsFromSnapshot(stations))   // once per schedule version (~30 ms)
const res = planJourneys(net, routeBook, { from: {lat, lon}, to: {lat, lon}, departAt: ms, settings?: {walkKmh: 5.5, …}, delay? })
// res: { baseMs, date, journeys: Journey[], runs }
```
`Journey`: `kind` (`safe` | `hurry`), `labels` (`fastest`, `hurry`, `fewest-transfers`, `least-walking`, `robust`, `walk`),
`departure`, `arrival` (seconds from `baseMs`), `rides`, `walkM`, `walkS`, `effortS`, `fragile`, `hurry: {gainS, safeArrival, needS}`,
`legs`: `RideLeg` (line, headsign, trip id, service date, stops, times) and `WalkLeg` (role, metres, seconds) whose `connection`
describes the boarding it leads to: `availableS`, `marginS`, `hurry: {needS, kmh} | null`, `fragile`, `ifMissedArrival`.
Types and every setting with its default are in `plan.ts` (`PlannerSettings`, `DEFAULT_SETTINGS`).

Inputs are what the clients already hold: `ScheduleData` and `RouteBook` from the schedule store, and the stops snapshot's
stations (`stopsFromSnapshot` flattens them; only stop id, station id, name and position are used).

## How it works
1. **Network** (`network.ts`). Stop positions come from the stops snapshot. Footpaths join stops within 400 m in a straight
   line. Per service day, every trip running that day, the evening before or the next morning is grouped into *lines*:
   a pattern's trips, sorted, split so that none overtakes another (RAPTOR needs that). Built on first use, cached.
2. **Walking** (`walks.ts`), time = distance / `walkKmh`:
   - **Between stops** (changes): the schedule's walks file, from OpenStreetMap (server/docs/schedule-format.md, "Walks"):
     the shortest walk over the city's footways and streets, so the Danube, railways and big stations count. A pair with no
     walk under 1500 m (the river with no bridge near) is no footpath at all. `applyWalks` puts them on the network (`fpWalk`).
   - **At the ends** (origin to first stop, last stop to destination, walking all the way): a router the app installs
     measures the walks of the journeys found, and the query is planned again with them (`PlanQuery.walks`, twice at most:
     the second plan may use other stops). Web: an OpenStreetMap foot router (`web/src/lib/walkRouter.ts`); iOS: Apple Maps
     (`WalkRouter.swift`); Android: none yet (TASKS.md T-46).
   - **Otherwise** (no walks file, a stop it couldn't place, an end not measured): straight line × `detour` (1.3). OSM's walks
     put the median walk between stops at 1.28 × the straight line (p90 1.94 ×), so 1.3 holds on average, not per pair.
   - Inside the engine a known walk is carried as walk / `detour` "estimate metres" (`fpMetres`), so the estimate arithmetic
     is the same either way; the lower bounds keep the straight line (never more than the walk).
   Stairs, lifts and metro depth are only as good as OpenStreetMap's paths (the metro stop is placed on the nearest walkable way).
3. **Search** (`raptor.ts`): RAPTOR rounds, one per ride, giving the earliest arrival for each number of rides. Each stop has
   two labels: when a vehicle gets you there, and when you can board there (arrival + walk + slack). One footpath between
   rides; origin and destination are coordinates reached on foot (`maxAccessM`, 1500 m straight line).
4. **Pruning** (`bounds.ts`): one backward Dijkstra per query over "fastest ride between consecutive stops, no waiting" gives
   a lower bound from every stop to the destination; labels that cannot beat the best arrival are dropped.
5. **A plan is several searches** (`plan.ts`, 9 on average):
   - the plain search at your pace with `slackS` (60 s) to spare before each boarding;
   - the **hurry** search: walks at `walkKmh × hurryFactor` (1.3) keeping `hurrySlackS` (15 s), bounded to arrivals at least
     `hurryMinGainS` earlier than the safe one;
   - the **robust** search (5 min to spare at every transfer), only if the fastest journey has a fragile transfer;
   - the **less walking** search (nearest stops at both ends, transfers under 150 m);
   - **different routes**: the fastest journey's rides one at a time, with every line running that ride's corridor (same
     boarding and alighting stations) banned, so the 6 is not offered as an alternative to the 4;
   - **missed-connection** searches from the transfer stop, just after the vehicle left (at most 8 per query).
6. **Tidying**: earlier rides are moved to the latest trip that still connects comfortably, so waiting happens at the origin
   and `departure` is "leave at". A comfortable transfer is never turned into a fragile one by this.
7. **Selection**: one journey per route (same line sequence or same station sequence); alternatives arriving more than
   max(15 min, 50 % of the fastest's duration) later are dropped; then anything another option beats or equals in arrival,
   rides, walking time, hurry effort and fragile transfers is dropped; at most `maxOptions` (6).

### Thresholds
| What | Rule (defaults) |
|---|---|
| A connection needs hurrying | at your pace with 60 s slack it fails; `needS` = how much sooner you must be at the stop |
| Hurry is possible | it holds at 1.3 × your pace with 15 s to spare (same-stop changes cannot be hurried) |
| Hurry is worth offering | arrives ≥ 5 min before the best safe journey, gains ≥ 3 × the seconds to make up, ≤ 5 min made up per leg |
| Fragile transfer | less than 3 min to spare after the walk at your pace |

When giving up part of the 60 s slack is already enough, `hurry.kmh` equals your own pace: "don't dawdle" rather than "run".

### Realtime
`PlanQuery.delay(tripId, serviceDate)` shifts a whole trip or cancels it (`delaysFromRealtime` builds it from the departures
engine's `Realtime`). The day's timetable is rebuilt for such a query (~70 ms). Coarse: skipped stops, live-only trips and
delays changing along a trip are not modelled. Not exercised by the script.

## Measurements
`server/scripts/try-planner.ts` on `timetable.sqlite`, Wednesday 2026-11-25, BKK + HÉV: 376 routes, 5622 stops, 50 596
footpaths, 1358 lines and 49 305 trips in the day's timetable. Node 26 on the development Mac, after warm-up, each query the
median of three runs (the machine was shared, numbers moved ±50 % between runs).

| | median | p95 | max |
|---|---|---|---|
| 12 named trips | 5.6 ms | 23.9 ms | 23.9 ms |
| 300 random trips, 9 times of day | 8.3 ms | 29.0 ms | 55.5 ms |

- Build: network 28 ms, first query of a day +69 ms (decodes every route's trips), bounds graph 16 ms.
- Memory above the decoded schedule and parsed snapshot: 25.6 MB after the first query (network 5.4 MB, day timetable with
  every route's trips decoded 18.7 MB, bounds graph and search scratch 1.6 MB), about 48 MB after ~1000 queries, the growth
  being trip ids decoded per route on demand (the departures engine's own lazy decode).
- Correctness: on 1150 journeys (3260 rides, 3260 connections) every invariant holds: times monotonic, each ride is that trip
  on that service date at those stops in the schedule, each connection fits the walk recomputed from coordinates (hurry ones
  only at the hurried pace), no option dominated, no line sequence twice. The fastest safe arrival equals an independent
  connection-scan search in 162 of 162 queries.
- A worthwhile hurry option exists in 26 % of the random queries: median gain 8.1 min for 1.3 min made up, best 35.5 min for
  34 s (night buses). The fastest safe journey has a fragile transfer in 60 % of them.

### The interchange-to-interchange estimates idea
Tested in two forms (`bounds.ts`, last section of the script; 132 queries):

| Pruning | plain search | full plan | line scans per plan |
|---|---|---|---|
| none | 2.7 ms | 11.9 ms | 23 129 |
| hub table: 64 busiest stops × all stops, to and from (1.4 MB, 183 ms to build) | 3.0 ms | 8.3 ms | 15 943 |
| exact bound, one Dijkstra per query (0.95 ms, nothing stored) | 2.6 ms | 6.6 ms | 14 616 |

- **For pruning: yes, lower bounds help** (the full plan is 1.8 × faster, 37 % fewer line scans), **but a precomputed table
  does not**: the per-query Dijkstra is tighter, cheaper overall and needs no storage or rebuild per schedule version. The
  network is small enough (5622 stops) that precomputation buys nothing. The exact bound is the default; the hub table is
  kept only as the measured alternative.
- **For fast first answers: no.** A timetable-free estimate (fastest rides, no waiting) is a median 49 % of the real journey
  time (p5 29 %, p95 64 %), short by a median 29 minutes, and the real answer takes under 10 ms anyway. Waiting and
  transfers are most of what such an estimate leaves out, which is exactly what this planner is about.

## Known limits
- Walks are distances only: stairs, hills and crossings take no extra time. Stops outside BBBike's Budapest extract (about half
  of the Volán and train stops) keep the estimate, and so do the ends on Android (T-46) and whenever the router can't be reached.
- Depart-at only (no arrive-by), one walking leg between rides, no walk-then-walk, at most 5 rides, BKK + HÉV only (what the
  offline schedule holds).
- "Hurry on the access leg" means "leave right now and walk briskly"; for a query in the future it just means leaving earlier,
  which the UI should word differently.
- The hurry search minimises arrival, not effort: a journey with several small hurried legs can be offered where another with
  one hurried leg exists.
- "If missed" assumes you are at the transfer stop just after the vehicle left, and is computed for at most 8 connections.
- Alternatives come from banning the fastest journey's corridors, not from a full multi-criteria search: a good third route
  can be missed.
- No fares, accessibility, bikes, or line-specific boarding time (metro platforms are as far as their stop position).
- The server's parity script doesn't cover it. iOS's copy was compared on 400 planned journeys (2026-12-11, identical; see app/AGENTS.md),
  and again with the walks file and walks at the ends (300 queries, identical).
- With OSM's walks (`WALK_GRAPH=… npx tsx scripts/try-planner.ts`, 2026-12-11): 50 414 of 50 596 footpaths have a real walk,
  142 none; every invariant holds on 563 journeys; the fastest arrival equals the connection scan's in 160 of 162 queries (the
  other two need more than 5 rides).

## What a UI needs
- A walking speed setting (km/h; could be learnt from the pedometer later) and origin/destination as coordinates.
- A list of options with their labels; for hurry options the sentence the data supports:
  "Be at ⟨stop⟩ ⟨needS⟩ sooner (⟨kmh⟩ km/h) → arrive ⟨gainS⟩ earlier; if you miss it: ⟨ifMissedArrival⟩".
- Fragile transfers shown on the leg, with "if missed: ⟨time⟩"; worth hiding when the loss is under a few minutes.
- Times are `baseMs + seconds × 1000`. A later search is the same call with a later `departAt`.
- The first call of a day costs ~100 ms more: build it when the planner screen opens, not on the first query.
