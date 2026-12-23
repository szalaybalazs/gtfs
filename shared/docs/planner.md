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
const res = planJourneys(net, routeBook, { from: {lat, lon}, to: {lat, lon}, departAt: ms, settings?: {walkKmh: 5.5, …}, delays?, walks? })
// res: { baseMs, date, journeys: Journey[], runs }
planJourneys(net, routeBook, { from, to, departAt: now, delays, aboard: { routeId, tripId, serviceDate } })  // on that vehicle already
planArriveBy(net, routeBook, { from, to, arriveBy: ms, now? })          // "be there by"
planLater(net, routeBook, { from, to, delays? }, last, seenKeys)        // the next journeys of a list
liveDelays(realtime, routes)                                           // `delays`: one object for all the plans of a refresh
```
`Journey`: `kind` (`safe` | `hurry`), `labels` (`fastest`, `hurry`, `fewest-transfers`, `least-walking`, `robust`, `walk`),
`departure`, `arrival` (seconds from `baseMs`), `rides`, `walkM`, `walkS`, `effortS`, `fragile`, `hurry: {gainS, safeArrival, needS}`,
`legs`: `RideLeg` (line, headsign, trip id, service date, stops, times) and `WalkLeg` (role, metres, seconds, and the metro exits it uses: below) whose `connection`
describes the boarding it leads to: `availableS`, `marginS`, `hurry: {needS, kmh} | null`, `fragile`, `missed`, `ifMissedArrival`.
A ride has its delay at each of its two stops (`delayS`, `arrDelayS`) and, when its trip calls at a stop twice, which call
it is (`fromSeq`, `toSeq`: the feed's stop sequence; 0 otherwise).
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
     is the same either way.
   - **Metro exits** (`exits.ts`, the schedule's exits file: server/docs/schedule-format.md, "Exits"; absent or unreadable:
     every stop is a point, as before). A metro platform is left through an exit, not at its point:
     - *between stops*: the pairs a platform's walk lists name are footpaths even when the stops are over 400 m apart (their
       straight line, `fpDist`, is the one between the ends walked between, at most 400). Their time is the walks file's
       metres at your pace plus the platform's seconds at the listed exit of each end that lists the pair (`fpAdd`: `out`
       where the walk leaves, `in` where it arrives; the other where the file has -1). Those seconds are BKK's figure for the
       way inside the station: no pace and no hurrying shortens them;
     - *a change inside a station* between two lines takes at least its published seconds (`fpMin`), however short the walk
       between the two points; -1 closes that direction;
     - *at the ends*: a platform is as near as its nearest exit (that decides which platforms are in reach), and is walked to
       or from the exit where the walk (a router's metres where known, by the exit's key `exitKey`, else the straight line
       x `detour`) plus `in` (boarding) or `out` (alighting) is least at your pace. Lifts only when the platform has nothing else;
     - a `WalkLeg` says what it used: `fromExit` / `toExit` (`station` and `index` in the file, `label`, which may be empty
       or used twice in a station, `lift`, position), `stationS` (the exits' seconds inside `durationS`) and `minS` (a
       change's own seconds). `distanceM` stays the street metres. Hurrying shortens only the rest: `leastS(leg)`.
   The lower bounds (`bounds.ts`) leave the exits' seconds and the changes' own out: they stay true lower bounds, with the
   added pairs in (they are footpaths like any other) and with walks shorter than the straight line between the stops.
3. **Search** (`raptor.ts`): RAPTOR rounds, one per ride, giving the earliest arrival for each number of rides. Each stop has
   two labels: when a vehicle gets you there, and when you can board there (arrival + walk + slack). One footpath between
   rides; origin and destination are coordinates reached on foot (`maxAccessM`, 1500 m straight line).
   A trip that calls at a stop twice (a loop) is not ridden from that stop back to itself.
4. **Pruning** (`bounds.ts`): one backward Dijkstra per query over "fastest ride between consecutive stops, no waiting" gives
   a lower bound from every stop to the destination; labels that cannot beat the best arrival are dropped. It is a true
   lower bound: a footpath costs the walk the search itself takes at the hurried pace (OpenStreetMap's where known: half of
   those are shorter than 1.3 × the straight line the bound used to assume), and a vehicle that today runs a hop faster than
   any timetable (it is catching up) adds that hop (`Timetable.quicker`).
5. **A plan is several searches** (`plan.ts`, 9 on average):
   - the plain search at your pace with `slackS` (60 s) to spare before each boarding;
   - the **hurry** search: walks at `walkKmh × hurryFactor` (1.3) keeping `hurrySlackS` (15 s), bounded to arrivals at least
     `hurryMinGainS` earlier than the safe one;
   - the **robust** search (5 min to spare at every transfer), only if the fastest journey has a fragile transfer;
   - the **less walking** search (nearest stops at both ends, transfers under 150 m);
   - **different routes**: the fastest journey's rides one at a time, with every line running that ride's corridor (same
     boarding and alighting stations) banned, so the 6 is not offered as an alternative to the 4;
   - **missed-connection** searches from the transfer stop, just after the vehicle left (at most 8 per query).
6. **Tidying** (`finish`): earlier rides are moved to the latest trip that still connects comfortably, so waiting happens at
   the origin and `departure` is "leave at". Moving a ride to a later trip never turns a comfortable transfer into a fragile one.
   The search only knows how soon you can board at a stop. So it leaves a vehicle wherever walking on is a few seconds
   sooner than riding on, even when both catch the same next vehicle, and boards that one at the first stop where it can be
   caught. With the vehicles settled (the arrival cannot change any more) the stops are chosen again:
   - **each change**, among all the stops the two vehicles call at: never more to walk than the search's change; a second less
     to walk is worth a second to spare; spare time over `robustMarginS` (5 min) is worth nothing; at least `slackS` is kept
     (the robust search: its 5 min), or what there was when that was less. Riding round a long detour to save a short walk
     therefore loses. A comfortable change can end up a fragile one when that saves at least as much walking (rare: 12 of
     5 000 journeys gained a fragile change, 105 lost one);
   - **the last ride** is left where the walk is shortest for the same arrival or an earlier one;
   - **the first ride** is boarded where you leave last, then where the walk is shortest. (Múzeum körút, between Kálvin tér and
     Astoria: the 9 is boarded at Astoria, five minutes later, not at Kálvin tér where it calls first.)
7. **Selection**: one journey per route (same line sequence or same station sequence); alternatives arriving more than
   max(15 min, 50 % of the fastest's duration) later are dropped; then anything another option beats or equals in arrival,
   rides, walking time, hurry effort and fragile transfers is dropped; at most `maxOptions` (6).

### On a vehicle already (`PlanQuery.aboard`, iOS `JourneyQuery.aboard`, T-81)
Every journey begins with the vehicle you are on, boarded at the last stop it has left; `from` is not used, nothing is walked to first
and there is no walk all the way. `departAt` is now, and `delays` should hold the feed's times of the stops it has ahead.
- **Search:** the trip is the first ride: round 1 is its stops ahead at its own times (none before now: standing at a stop, you can get
  off now), and the other rounds go on from there. So one search weighs every stop to get off at. It counts as one of the `maxRides`.
- **Tidying:** the vehicle and where it was boarded stay; where to get off is chosen as at any change.
- **Different routes** bans the corridors of the rides after it, never its own.
- **None found** when it isn't under way (not left its first stop, at its last), is cancelled, or isn't in the timetable.
- It has no "Later" and no arrive-by. The journey's `departure` lies in the past (a minute before it left that stop).
- `server/scripts/try-planner.ts` checks it on random trips against the independent connection scan (on time, late, standing at a stop).

### Thresholds
| What | Rule (defaults) |
|---|---|
| A connection needs hurrying | at your pace with 60 s slack it fails; `needS` = how much sooner you must be at the stop |
| Hurry is possible | it holds at 1.3 × your pace with 15 s to spare (same-stop changes cannot be hurried) |
| Hurry is worth offering | arrives ≥ 5 min before the best safe journey, gains ≥ 3 × the seconds to make up, ≤ 5 min made up per leg |
| Fragile transfer | less than 3 min to spare after the walk at your pace |

When giving up part of the 60 s slack is already enough, `hurry.kmh` equals your own pace: "don't dawdle" rather than "run".

### Realtime
`PlanQuery.delays` (`liveDelays(realtime, routes)`, from the departures engine's `Realtime`):
- **Per stop, the feed's own times.** A trip gets, at every stop the feed reports, exactly the time the journey's page shows
  (`reportedDelay`, one function for both: the real time against the timetable where there is one, else the delay; BKK
  sends delay 0 and the truth in the times, so reading delays alone plans on the timetable). Stops without a report run as
  late as the last reported one before them, never past the next reported one (`liveProfile`). Almost every trip moves as a
  whole and keeps the timetable's arrays; the others get their own. Cancelled trips are dropped. Skipped stops and trips
  the timetable doesn't have are not modelled.
- **Early vehicles count**: a vehicle that leaves before you can be at its stop is not found, one that left is not either.
- **Only the routes the feed speaks of are rebuilt**, the others are taken from the day's plain timetable, and the result is
  kept in the `delays` object: pass the same object to every plan of one refresh (the list, its "Later" searches, the plan
  after the walks were measured) and the day is built once. A plan with realtime costs what one without does plus ~2 ms.
- The feed only answers for the stops asked. `usePlanner` asks for the stops of the journeys listed, plans with the answer,
  and asks again when that plan uses other stops (three rounds at most, the stops known so far staying in).

### The list (`usePlanner.ts`, iOS: `PlannerViewModel` + `ScheduleStore.journeys`)
- Planned from the timetable alone at once and shown; then with the real times as above; then with the walks at the ends
  measured; a few more journeys are looked for after the first list is on the screen (`AT_LEAST`).
- Planned again every 30 s while it leaves within 90 min: "now", and "leave at" then (both apps).
- Whatever is listed first has the feed's times laid over it (`listed`, live.ts): a journey whose first vehicle has left,
  or leaves before you can be at its stop even hurrying (`Connection.missed`), is never offered, and one that now takes
  hurrying is dropped when another listed journey gets there as soon without. This is what catches the plan made before
  the real times came, and the journeys "Later" added (those are not searched for again, only brought up to date).
- **Later** (`planLater`): the same search a second after the soonest journey of the last search (all it found, listed or
  not), until one finds something not listed yet. The state is the last search's time and departures (`LaterFrom`), not
  the journeys last added: another line may leave between two of those.
- **Arrive by** (`planArriveBy`): one journey per route (its latest departure) and, when hurrying lets you leave later
  still, that one beside it, never instead of it. Planned from the timetable alone.

### A journey being looked at (`live.ts`, iOS: `JourneyLive`)
- `updatedJourney`: the rides' real times (by stop, and by call when the trip calls there twice), what that does to every
  walk: `missed` when the vehicle leaves in less than the walk takes at the hurried pace (the first vehicle as well as one
  after a change); the arrival then is `ifMissedArrival` where known.
- `journeyOptions`: the other vehicles of each ride still ahead (by stop group), each with `destinationArrival`: no new plan,
  the journey's own walks, and at every later ride the vehicle that gets you on soonest between that ride's own two stops
  (the same platforms, any line, the planned one included), caught with the walk and `slackS` after you arrive. Later rides
  are looked up from when the first of the options could have you there until 30 min after the last; nothing to catch in
  that time leaves it null (the page then shows nothing).

### The night the clocks go back
A service day starts at noon minus 12 h, which that Sunday is 01:00 summer time: 00:00 to 01:00 has negative times. The
day before's trips are kept while they end after that hour, not after time 0.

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

### After T-49 (2026-12-12, all three packs with OSM's walks, the parity harness's cases)
- A plan with realtime: 11.8 ms on average (the same from the timetable 9.6 ms); it was 33.8 ms while every such plan
  rebuilt the whole day. The four plans of one refresh: 40 ms instead of 133 ms. iOS (the harness, `--time`): 13 ms a plan.
- The true lower bound costs nothing: 1.50 ms instead of 1.49 ms per bound, and slightly fewer line scans (7 598 against
  7 652 per hurried search). The old one (every walk 1.3 × its straight line) was too high for 34 240 of 68 162 footpaths,
  yet no answer could be found that it changed (30 000 hurried searches). With realtime in which vehicles catch up (142
  plans, 2 176 hops faster than the timetable) the pruned and the unpruned search agree in every plan.
- "Later" four times on 197 lists: a search a minute after the soonest journey skipped 13 journeys that were the fastest of
  their minute; a second after it skips none, at the same cost (14 ms and 10 searches per "Later").
- Plans with realtime agree with their page: of the journeys planned with made-up realtime, laying the same realtime over
  them moves 4 (they alight at a stop the feed said nothing of, which the page reads as the boarding stop's delay).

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
- Two platforms at one point (H8's at Mátyásföld alsó): the hurry search can change between them with 15 to 60 s to spare, and as there is
  nothing to walk the journey is called safe (its change is marked fragile). Rare: `try-planner.ts` counts them.
- Walks are distances only: stairs, hills and crossings take no extra time. Stops outside BBBike's Budapest extract (about half
  of the Volán and train stops) keep the estimate, and so do the ends on Android (T-46) and whenever the router can't be reached.
- One walking leg between rides, no walk-then-walk, at most 5 rides, only what the offline schedule holds.
- Arrive-by is planned from the timetable alone (it could take `delays` now that a refresh's plans share the timetable).
- A plan knows the real times of the stops asked for only: a journey through other stops is planned on the timetable until
  the next round has asked for them, and the very first list is the timetable's (it is on the screen before `/realtime`
  answers, about a second; a vehicle that left early can be listed for that long).
- "Hurry on the access leg" means "leave right now and walk briskly"; for a query in the future it just means leaving earlier,
  which the UI should word differently.
- The hurry search minimises arrival, not effort: a journey with several small hurried legs can be offered where another with
  one hurried leg exists.
- "If missed" assumes you are at the transfer stop just after the vehicle left, and is computed for at most 8 connections.
- Alternatives come from banning the fastest journey's corridors, not from a full multi-criteria search: a good third route
  can be missed.
- No fares, accessibility (a lift is never chosen where there are stairs; step-free exits are in the file, unused), bikes.
  HÉV and train stations have no exit data: their platforms are as far as their stop position.
- The router is asked only for the walk to the exit a plan chose (from the estimates): another exit can be nearer by
  street than it looked, and is found only if a later plan picks it.
- The server's parity script doesn't cover it. iOS's copy is compared by `app/parity/planner/run.sh` (README there):
  376 cases, about 3 400 journeys, with made-up realtime, "Later", arrive-by, loops, the night the clocks go back and the
  metro's exits (2026-12-16: identical, with and without the exits file).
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
