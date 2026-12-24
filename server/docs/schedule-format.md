# Offline schedule format (v2)

Built by `src/common/schedule.ts`, published by `src/jobs/publishSchedule.ts`, served by CloudFront at `/schedule/…`.
Decoded by `shared/src/schedule/decode.ts` (web, Android) and its Swift port. Reproduce the sizes locally:
`node scripts/build-schedule.ts` (no uploads); check an encoder or decoder change with `npx tsx scripts/check-schedule-roundtrip.ts`.

## Files

| Path | Cache | What |
|---|---|---|
| `schedule/manifest.json` | 30 s | The current version: `{format: 2, version, builtAt, feed, firstDay, lastDay, packs: {bkk: {key, bytes, routes, trips, stops}, rail: {…}, volan: {…}}, stations: {key, bytes}, lines: {key, bytes}, regionalLines: {key, bytes}, routes?: {key, bytes, lines}, walks?: {key, bytes, pairs}, exits?: {key, bytes, exits, platforms}}` |
| `schedule/p/<hash>.br` | immutable | One pack (below). Brotli (quality 11, window 24), served with `Content-Encoding: br` |
| `schedule/stations/<hash>.br` | immutable | Stops snapshot (every operator's stop groups, stops, directions, lines), JSON v3, see below |
| `schedule/routes/<hash>.br` | immutable | The Routes page's lines with descriptions and marks, JSON v1, see below |
| `schedule/lines/<hash>.br` | immutable | Line shapes for the map: a GeoJSON FeatureCollection, simplified paths of BKK and HÉV lines per direction and of every train line in the country (track that only fast trains skip straight across is left out), properties `{routeId, name, type, color}` (`src/common/routeLines.ts`). ~100 KB |
| `schedule/regional/<hash>.br` | immutable | The same for Volán (`regionalLines` in the manifest), ~236 KB. Not part of an update: an app downloads it when the map shows Volán lines |
| `schedule/walks/<hash>.br` | immutable | Walking metres between nearby stops, for the journey planner (below). ~67 KB. Absent when the import had no walking graph: clients then estimate every walk |
| `schedule/exits/<hash>.br` | immutable | Metro exits (below): where they are, their letters, the seconds between exit and platform and between two lines' platforms, and which exit each walk of the walks file starts at. JSON, ~5.5 KB. Absent when BKK's feed has no entrances: a metro platform is a point then, as it was |
| `history/<time>.json`, `history/latest.json` | | Per-import summary of what changed (analysis data); `latest.json` also has a hash per route for the next import to compare with |
| `history/manifests/<time>-<version>.json` | | Every manifest, kept to diff versions (not served: only `schedule/` is; `history/` never expires) |

Update: fetch `manifest.json`; if `version` is unchanged, stop. Otherwise download the stations, lines, walks, exits and every pack whose
`key` differs from the one you hold (keys are content hashes), then swap them in together. `bytes` is the compressed size.
A client loads every pack the manifest lists, whatever its name.

## Packs

A pack is one self-contained file: its own stop list, service days, route rows, strings, patterns, profiles, trips and trip
ids, all numbered from 0 inside the pack. Rules in `PACKS` (`src/common/schedule.ts`):

| Pack | What | Size (Nov 2026 feeds) |
|---|---|---|
| `bkk` | BKK and HÉV, every trip | 349 KB (2.1 MB unpacked), 287 844 trips |
| `rail` | MÁV (198), GYSEV (134), Gyermekvasút (1743): trips that run on a useful day | 109 KB, 17 269 trips, 8 363 routes (a train is a route) |
| `volan` | Volán (`hkir_V…`): runs that call at a stop in the Budapest box (lon 18.75–19.4, lat 47.3–47.7) and run on a useful day | 96 KB, 7 440 trips |

Format 1 was 812 KB for BKK and HÉV alone (64 shards 804 KB + stop, calendar and route files).

**Useful days** are the days BKK's feed has (manifest `firstDay`…`lastDay`, about six weeks from the day it was published).
Every pack's service days are cut to them. So the trains' days, which the import writes out from "today", don't change a
pack by themselves: a pack's bytes depend only on the feeds.

**Covered stops.** A pack says for each of its stops whether the packs together hold every departure from it. `bkk` and
`rail` stops all are. A `volan` stop outside the box is not when some run that never reaches the box calls there (3 729 of
6 324): a client must ask the API for those stops, and only answer the covered ones itself.

### Updates, compared with format 1
A changed pack is downloaded whole. Format 1 had 64 shards (~6 routes, ~12.6 KB each) that only changed with their routes'
timetables, and a separate 2.5 KB calendar. BKK's trip ids carry a code per route and timetable revision (1 600 codes for
360 routes), so a new feed changes only the revised routes. With a share f of routes changed, format 1 downloaded about
804 KB × (1 − (1 − f)^5.9): 5 changed routes ≈ 65 KB, where format 2 downloads the whole `bkk` pack, 349 KB. They are level at
about 35 changed routes (9 %). And as the days are inside the pack, `bkk` changes with every new BKK feed even when no
timetable did (the days move on), where format 1 fetched the calendar alone. So: the first download is 555 KB instead of
812 KB and now has trains and Volán; a typical later update costs more than before, up to 349 KB for a new BKK feed, 109 KB
for a new train feed, 96 KB for Volán. An import with no new feed (the backup cron) changes nothing, as long as BKK's feed starts no more than two days back
(the trains' days are written out from two days before the import). How often real imports
changed how many shards was never read back from `history/` (it is in S3): do that before deciding this needs anything.

## Number encoding
- `u`: unsigned LEB128 varint (7 bits per byte, low bits first, high bit = more).
- `z`: a signed number as `u(n >= 0 ? 2n : -2n - 1)`; decode `v` as `v` even → `v / 2`, odd → `-(v + 1) / 2`.
- `str`: `u(byte length)` + UTF-8.
- `bytes`: `u(length)` + raw bytes. A **section** is a `bytes`.
- Front-coded id: `u(shared)`, `str(suffix)`: the first `shared` UTF-16 code units of the previous id, then the suffix
  (never splitting a surrogate pair; ids are ASCII in practice).

## Pack layout
`u(2)` format, `u(flags)` (bit 0: `/realtime` knows this pack's stops and routes; only `bkk`), `u(maxSeconds)` (the latest
scheduled departure of any trip, in seconds from its service day's start), then eleven sections in this order:

1. **STOPS**: `u(count)`, then `count` × `str(stop id)`. Stop number = position. Numbered as the stop lists first mention them.
2. **COVERED**: `ceil(count / 8)` bytes; stop `i` is covered when bit `i & 7` (lowest bit first) of byte `i >> 3` is set.
3. **CAL**: `u(base)` (a day number: days since 1970-01-01), `u(maskCount)`, then per mask `bytes`: bit `k & 7` of byte `k >> 3`
   = the day `base + k`; trailing zero bytes are left off (a mask can be empty). A trip's **service** is a mask number:
   services with the same days are one. Most used first.
4. **STRINGS**: `str` entries to the end of the section; string number n (1-based) is the nth entry, 0 means none. Most used first.
5. **STYLES**: `u(count)`, then per style four string numbers: `u(shortName)`, `u(type)`, `u(color)`, `u(textColor)`.
6. **SEQS**: the distinct stop lists. `u(count)`, then per list `u(n)` and `n` × `z(stop − previous stop)`, where the
   previous stop carries on from one list to the next and starts at 0.
7. **ROUTES**: `u(count)`, then per route row, sorted by id (plain string order): front-coded route id (against the row
   before; the first against ""), `u(line)` (0: the public line id is the route id itself; else its string number),
   `u(style)`, `u(patternCount)`, `u(profileBytes)`, `u(tripBytes)`, `u(idBytes)`. A row with `patternCount` 0 has no trips
   (the three lengths are 0): it only names a route (one the realtime feed can assign).
8. **PATTERNS**: the patterns of every route back to back, in route order; a route's pattern number = position among its own.
   Per pattern: `u(stop list number)`, `u(bits)`, `u(headsign string)` (the feed's, or the last stop's name where the feed
   has none), then if `bits & 64` one `u(pickup * 4 + dropoff)` per
   stop, then if `bits & 128` one `u(stop headsign string)` per stop. `bits`: `bits & 3` = direction + 1 (0: the feed gives
   none, as for trains), `(bits >> 2) & 3` = wheelchair, `(bits >> 4) & 3` = bikes (GTFS values 0–2). Without the 64 or 128
   bit every flag is 0 / every stop headsign is none.
9. **PROFILES**, 10. **TRIPS**, 11. **IDS**: the routes' blocks back to back in route order; a route's block starts where the
   one before ends and is `profileBytes` / `tripBytes` / `idBytes` long. A client keeps the three offsets per route and
   decodes a block the first time the route is needed.

**A route's PROFILES block**: `u(count)`; `count` × `u(n * 2 + hasDwell)` (n = number of stops); then for every profile
`n − 1` × `u(travel seconds)`; then for every profile with `hasDwell`, `n` × `u(dwell seconds)` (the others dwell 0 everywhere).

**A route's TRIPS block**: `u(runCount)`; `runCount` × [`u(pattern)`, `u(service)`, `u(tripCount)`], runs sorted by pattern,
then service; then the start times in trip order: a run's first trip `z(start − the first start of the run before)` (0
before the first run), its other trips `u(start − the trip before)`; then one `u(profile)` per trip. Trips are in the order
pattern, service, start, id; trip number = position.

**A route's IDS block**: per trip, in trip order, `u(m)`. `m = 0`: a front-coded id follows (against the trip before; the
route's first against ""). `m > 0`: the previous id with its number moved by the step `z⁻¹(m − 1)`. An id's number is its
last run of ASCII digits, at most 15 of them counted from the run's end: `id = head + digits + tail`. The new id is
`head + (digits + step, zero-padded to the same count of digits) + tail`. (The encoder only does this when head, tail and
the count of digits are the same.) Example: after `D22142373`, `u(13)` gives step 6: `D22142379`.

Times are GTFS seconds since "midnight" of the service day (noon minus 12 h; they pass 86 400, trains pass 172 800). For a
trip with start `s`, a profile with `travel[]` and `dwell[]`, and stop position `i` in its pattern:
`departure(0) = s`, `arrival(i) = departure(i-1) + travel[i-1]`, `departure(i) = arrival(i) + dwell[i]`,
and `arrival(0) = s - dwell[0]`.

## Loading several packs as one schedule
(`decodePack`, `calendarOf`, `indexSchedule` in `shared/src/schedule/`.)
- **Stops**: one table over all packs by stop id; each pack's stop numbers go through a lookup into it while its stop lists
  are read. A stop in several packs is covered only if every one says so, has realtime if any does.
- **Services**: a pack's masks are appended to one list (service number + the count before it); masks are shifted to the
  lowest `base`. Each stop also remembers where its packs' days end (a pack's `base` + its highest set bit + 1; the
  lowest of the packs that have the stop): the schedule answers for a stop only while that is past the day the request can reach (now + 36 h).
- **Routes** are appended; strings stay per pack (a route points at its pack's list).
- Departures look back `max(1, floor(maxSeconds / 86 400))` service days (the highest of the packs): 2 with trains. The
  resolver has the same as a constant (`LOOK_BACK_DAYS`), checked by the parity script.
- `/realtime` is only asked for stops of packs with flag bit 0. The Lines list only takes routes of those packs.

## Route rows
One row per route id: in `bkk` every route of the agencies (also ones without trips), in `rail` and `volan` the routes with
trips in the pack. The id is the one trips and the realtime feed use; the line id is the public id of its line, the one the API
returns as `routeId` (`lineIndex` in `src/common/routeVariants.ts`, the function the resolvers group with: BKK variants of
one line, same agency, type, short name and colour, share the lowest id; MÁV's and Volán's runs of one name, S50 or 880,
share the lowest id; it need not be a route of the pack); `shortName` as the API's (`trainLabel`); `type` the API's RouteType
name (`TRAM`, `BUS`…); colours as in the feed (hex, no `#`). Clients name departures with it and expand a requested line to
its variants. A live route the realtime feed names counts as known when it has a row.

## Stations (stops snapshot)
Built at import by `src/common/stopsSnapshot.ts`, covering every operator,
not only the schedule's. `{v: 3, routes: [[lineId, shortName, color, textColor, type]], headsigns: [text…], stations:
[[stationId, name, lat, lon, [route index…], [[stopId, code, dLat, dLon, [headsign index…], [route index…], name?]…]]]}`; stop
positions are offsets from the station in 1e-5°. A stop's own `name` is the feed's ("Fővám tér M"), present only where it is
not the station's: the name the API gives the stop on a line's or a trip's page (+5 KB). Deterministic (ordered queries, no version or time inside), so its key changes
only when its content does. Lines come from the import's `stop_routes` table, directions from `stop_headsigns`.

## Routes list
Built at import by `src/common/routesList.ts`, the code behind the API's `routes` query, so the two can't differ
(`scripts/check-routes-list.ts` compares them). `{v: 1, routes: [[lineId, shortName, color, textColor, type, longName, desc,
flags]]}`: BKK's lines in the feed's order, the Children's Railway, MÁV's named suburban lines, the Volán lines with a stop in
Budapest, then the HÉV's (the API leaves those out). `flags`: bit 0 low floor, 1 circular, 2 on demand, 3 front door, 4
replacement, as `Route.flags`; null without the import's `route_flags` table. ~9 KB, 693 lines. Clients list it instead of
asking the API, add the lines only the packs have, and use its description and marks for a line never opened online. A
manifest without `routes` (before 2026-12-18): they ask the API as before.

## Walks
Built at import by `src/common/walks.ts` from an OpenStreetMap walking graph (`src/jobs/walkGraph.ts`: BBBike's Budapest extract,
kept in S3 at `osm/walk-graph.br`, rebuilt when older than 30 days). Each stop of the packs is placed on the nearest walkable way
(within 100 m, on the largest connected part of the graph; stops outside the extract, about half of the Volán and train stops,
are not placed). Every pair of placed stops within 405 m in a straight line (the planner's 400 m footpaths, positions as the
snapshot gives them) gets the shortest walk over the graph, at least the straight line; a walk over 1500 m counts as none.
Walks are the same both ways. The file changes only when stops move, the metro's exits change or the graph is rebuilt, not
with every feed.

**A metro platform is left through its exits** (when the manifest has `exits`, below). Its walks start at an exit, not at
the platform's point: of its exits (lifts only when it has nothing else) the one where the walk at 4.5 km/h plus the exit's
seconds to the platform (the larger of the two directions) is least; between two platforms with exits, the best pair of
exits. The metres are the walk between the exits alone, at least the straight line between them: they can be less than
the straight line between the two stops' points. A platform's pairs are the stops within 405 m of its point as before, and
also those within 405 m of one of its exits (an exit against the other stop's point, or against its exit): stops over 405 m
apart can be a pair. The exits file says which exit each such walk starts at. Two platforms of one station that BKK joins
inside (two lines, or the two directions of one) are measured between their points as before.

`u(1)` version, `u(count)` stops, `count` front-coded stop ids (sorted by id, plain string order), then per stop i: `u(k)` and
k pairs `u(j − previous j − 1)` (the previous j starts at i), `u(metres)` (0: no walk), for its pairs with a later stop j.
A pair not in the file (a stop that could not be placed) is estimated as before. Nov 2026: 35 055 pairs (91 with no walk),
68 KB brotli; 2 103 have a metro platform, 2 044 of them start at an exit, 218 are pairs only because of an exit (and 53
only because of the stops' points: no exit is within 405 m of the other end). Without exits it was 34 837 pairs, the median
walk 1.28 × the straight line, p90 1.94 ×.

## Exits
Built at import by `src/common/exits.ts`; check with `node scripts/check-exits.ts`. Two sources:
- **BKK's feed** is the base: `stops` with `location_type` 2 (entrances; the letter is in the name, "Kálvin tér [A]") and
  `pathways` (a `traversal_time` each, on a 15 s grid) between entrances, nodes inside and platforms. The seconds between a
  platform and an exit, or between two platforms, are the least sum over the pathways. Nov 2026: 262 entrances at 48
  stations (every metro station), 103 platforms.
- **OpenStreetMap**'s `railway=subway_entrance` nodes, from the extract the walking graph is built from (the stored graph
  keeps them). One is BKK's entrance when its `ref:bkk` is that entrance's stop id (and it is within 100 m), or else when it
  is the nearest still unmatched one within 30 m: the walks then start at OpenStreetMap's node (when a walkable way passes
  through it; the exit's position is the node's then), its `wheelchair` is used only where BKK says nothing, and a `ref`
  letter that differs from BKK's is logged (`ExitLetterDiffers`), BKK's stays. One with no BKK entrance within 30 m and a
  metro station within 200 m is added to that station: letter from `ref`, on the platforms of the station's nearest
  BKK exit, with the median seconds of those platforms' BKK exits (lifts aside). Others (a second door of a matched
  entrance) are left out. A lift is what either source calls one (`highway=elevator` or `elevator=yes` there). BKK's entrance
  without a letter does not take OpenStreetMap's. Nov 2026: 250 nodes, 214 matched (170 by id), 11 added (Lehel tér J–M, 2 each at
  Göncz Árpád városközpont, Nyugati pályaudvar and Pöttyös utca, 1 at Rákóczi tér), 25 left out, 2 letters differ (Corvin-negyed:
  OpenStreetMap counts the lift as H); 222 of the 273 exits start their walks at an OpenStreetMap node.

A name gives a letter only when it ends in one bracket holding one letter A–Z; a bracket starting with "lift" marks a lift.
HÉV and train stations have no exits. An import without OpenStreetMap's entrances (a walking graph stored before they were
kept, or none) publishes BKK's alone; one without a walking graph has no `walks` lists.

JSON, small enough as it is (Nov 2026: 35.4 KB, 5.5 KB brotli; 273 exits, 581 platform–exit links, 20 changes, 2 117 walk ends):

```
{v: 1, stations: [[stationId, lat, lon, [exit…], [platform…], [change…]]…], doors: [perCar, [trainStop…]]}
exit:     [dLat, dLon, label, flags, name?]
platform: [stopId, [[exit, out, in?]…], [[exit, [stopId…]]…]]
change:   [platform, platform, seconds, secondsBack?]
```

- **A station** is one metro station of BKK's feed. `stationId` is the stops snapshot's station that holds its (first)
  platform, `""` if none; two entries may name the same one. `lat`, `lon` (degrees, 5 decimals) are only the origin of the
  exits' offsets.
- **An exit**: its position is `lat + dLat / 1e6`, `lon + dLon / 1e6`. `label` is one letter `A`–`Z` or `""` (several exits
  of a station can share a letter: Kőbánya-Kispest). `name` is there only without a letter, when BKK names the place
  ("Deák Ferenc tér (Sütő utca)" → "Sütő utca"). `flags`: 1 step-free, 2 a lift, 4 only OpenStreetMap has it (its seconds
  are the station's usual ones, not its own), 8 nobody says whether it is step-free (when neither 1 nor 8 is set, it is not).
  An exit's number is its place in its station's list, from 0. An exit can be on no platform's list (BKK gives no way to
  it: Örs vezér tere A–E): it is only a place on the map.
- **A platform**: `stopId` is a stop of the packs. Its first list has the exits it is joined to: `[exit, seconds]`, or
  `[exit, out, in]` when the two directions differ, `out` from the platform to the street, `in` from the street to the
  platform, −1 where BKK gives no way in that direction (Újpest-központ and Újpest-városkapu: the arrival platform only
  lets out, the departure platform only in). An exit not joined to the platform is not listed.
  Its second list is about the walks file: `[exit, [stopId…]]` says that this platform's walk to each of those stops
  starts at that exit (every such stop is listed once). When the other stop is a metro platform with exits too, its own entry
  names this platform under the exit at its end. A pair of the walks file with a metro platform that is listed at neither
  end has no walk (0 metres), or is one of two platforms of one station, measured between their points.
- **A change**: the two platforms are numbers in the station's platform list, from 0. `seconds` from the first to the
  second; `secondsBack` is given when the way back differs (−1: none). Only platforms with no line in common are listed
  (Deák Ferenc tér M1 ↔ M2 135 s, M1 ↔ M3 135 s, M2 ↔ M3 105 s; Kálvin tér 90 s; Keleti pályaudvar 135–165 s). The two
  directions of one line come out joined through the concourse in BKK's data (120–180 s at an island platform): left out.

- **Doors** (`doors`; T-93): where to stand on the train on M2, M3 and M4 (list: `common/metroDoors.ts`). `perCar` doors on a carriage's side;
  `trainStop`: `[stopId, cars, right, [[car, door, line, place?]…]]` for each platform (each serves one direction; at a terminus the doors are for the trains that end there). `cars`: the train's carriages.
  `right`: 1 when a train leaving there goes to your right as you face it. The spots are the doors to get off by *at this platform*, counted
  from the front of the train: `line` `""` is out, else the line it leads to (`"4-6"`: the trams at Nyugati pályaudvar); `place` names the way out where a station has several.
  A client takes `right` from the platform boarded at and the spots from the one got off at: those of the line changed to; none when that is a metro
  line without one; else those out (and `"4-6"`). No `doors`: nothing is shown.

What a client does with it (all seconds are BKK's figures for the way inside the station: a floor that does not shrink
with a faster walking speed):
- **No `exits` in the manifest, or the file can't be read**: as before, every stop is a point.
- **A walk between two stops** (a change on foot): the walks file's metres at the walker's speed, plus, for each end that
  the exits file lists for this pair, that platform's seconds at the listed exit: `out` at the end the walk leaves, `in`
  at the end it arrives at (when that one is −1, the other). The pairs listed here are footpaths even when the stops are
  further apart than the client's own limit for footpaths.
- **A change inside a station** (a pair with a change entry): at least the change's seconds, however short the walk
  between the two points is.
- **A walk at an end of a journey** (origin to a platform, a platform to the destination): to or from an exit of the
  platform, not its point. For each of its exits, the walk between the place and the exit's position plus `in` (boarding)
  or `out` (alighting); the least wins. Lifts (flag 2) are for whoever asks for step-free ways. A platform with an empty
  first list (none in Nov 2026), and any stop the file does not list, is a point as before.
- **What to show**: the exit's letter when it has one ("Exit C"), its position on the map.

## Not in this format (yet)
Realtime (served by `GET /realtime?stops=…`, `src/realtimeHandler.ts`: delays, cancelled trips, skipped stops, live-only trips,
the 4/6 tram reassignment; BKK's feed only), agencies metadata, and Volán runs that never come near Budapest (the whole
country was 0.9–1.1 MB and 72 MB of memory when measured).
