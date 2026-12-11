# Offline schedule format (v1)

Built by `src/common/schedule.ts`, published by `src/jobs/publishSchedule.ts`, served by CloudFront at `/schedule/…`.
Reproduce the sizes locally: `node scripts/build-schedule.ts` (no uploads).

## Files

| Path | Cache | What |
|---|---|---|
| `schedule/manifest.json` | 30 s | The current version: `{format, version, builtAt, feed, buckets, stops:{key,count}, calendar:{key}, routes:{key,count}, stations:{key,bytes}, lines:{key,bytes}, regionalLines:{key,bytes}, shards:{"0":{key,bytes}…}}` |
| `schedule/s/<hash>.br` | immutable | One route shard (64 buckets). Brotli, served with `Content-Encoding: br` |
| `schedule/stops/<hash>.br` | immutable | JSON array of stop ids. Index = the stop number used in shards. Append-only |
| `schedule/calendar/<hash>.br` | immutable | `{base, masks[], services[]}`, see below |
| `schedule/routes/<hash>.br` | immutable | Route table, JSON: `[[rawId, lineId, shortName, type, color, textColor]…]`, see below |
| `schedule/stations/<hash>.br` | immutable | Stops snapshot (every operator's stop groups, stops, directions, lines), JSON v3, see below |
| `schedule/lines/<hash>.br` | immutable | Line shapes for the map: a GeoJSON FeatureCollection, simplified paths of BKK and HÉV lines per direction and of every train line in the country (track that only fast trains skip straight across is left out), properties `{routeId, name, type, color}` (`src/common/routeLines.ts`). ~100 KB |
| `schedule/regional/<hash>.br` | immutable | The same for Volán (`regionalLines` in the manifest), ~236 KB. Not part of an update: an app downloads it when the map shows Volán lines |
| `schedule/manifests/<time>-<version>.json` | | Every manifest, kept to diff versions |
| `history/<time>.json`, `history/latest.json` | | Per-import summary of what changed (analysis data) |

Update: fetch `manifest.json`; if `version` is unchanged, stop. Otherwise download the stops, calendar, routes, stations, lines and every shard whose
`key` differs from the one you hold (keys are content hashes), then swap them in together. Shards of any older version stay
valid with a newer stops dictionary, because stop and service numbers never change meaning.

## Number encoding
Unsigned LEB128 varint (7 bits per byte, low bits first, high bit = more). `str` = varint byte length + UTF-8.
`bytes` = varint length + raw bytes.

## Shard
`u(format=1)`, `u(routeCount)`, then per route (sorted by route id):
`str(routeId)` then seven `bytes` sections, in this order:

1. **S** strings: `str` entries; string number n (1-based) is the nth entry; 0 means "none"
2. **P** patterns: `u(count)`, then per pattern `u(direction*4 + wheelchair)`, `u(bikes)`, `u(headsignString)`, `u(stopCount)`, then per stop `u(stopNumber)`, `u(pickup*4 + dropoff)`, `u(stopHeadsignString)`
3. **TR** travel seconds: all profiles back to back, n-1 `u` each
4. **DW** dwell seconds: all profiles back to back, n `u` each
5. **PR** profiles: `u(count)`, then per profile `u(n)`, the number of stops (reads n-1 values from TR and n from DW)
6. **T** trips: `u(count)`, then per trip `u(pattern)`, `u(profile)`, `u(service)`, `u(startSeconds)`. Sorted by trip id
7. **ID** trip ids, same order as T: per trip `u(sharedPrefixLength with the previous id, in UTF-16 code units)`, `str(suffix)`

Times are GTFS seconds since midnight of the service day (can pass 86 400). For trip with start `s`, profile with `travel[]`
and `dwell[]`, and stop position `i` in its pattern:
`departure(0) = s`, `arrival(i) = departure(i-1) + travel[i-1]`, `departure(i) = arrival(i) + dwell[i]`,
and `arrival(0) = s - dwell[0]`.

Route to bucket: `fnv1a32(utf8(routeId)) % 64`. No client needs the mapping (they load every shard); the import's history
(`history/latest.json`) keeps per-route hashes for diffing.

## Calendar
`{base, masks, services}`: `base` is a day number (days since 1970-01-01). `masks[]` are hex bit masks, bit k = the date
`base + k`. `services[n]` is the mask index for service number n, or -1 when the service has no dates in this feed. A trip runs
on date D when `bit(D - base)` of its service's mask is set. Dates are kept out of the shards on purpose so a shard only changes
when its route's timetable does.

## Routes
One row per route id of the agencies in scope (sorted by id): `rawId` is the id the shards and the realtime feed use;
`lineId` is the public id of its line, the one the API returns as `routeId` (BKK variants of one line, same agency, type, short
name and colour, share the lowest id: `routeVariantIndex` in `src/common/routeVariants.ts`, the same function the resolvers
use); `shortName` as the API's (`trainLabel`); `type` the API's RouteType name (`TRAM`, `BUS`…); colours as in the feed (hex, no
`#`). Clients name departures with it, expand a requested line to its variants. A live route the realtime feed names counts as known when it is in this table.

## Stations (stops snapshot)
Built at import by `src/common/stopsSnapshot.ts`, covering every operator,
not only the schedule's. `{v: 3, routes: [[lineId, shortName, color, textColor, type]], headsigns: [text…], stations:
[[stationId, name, lat, lon, [route index…], [[stopId, code, dLat, dLon, [headsign index…], [route index…]]…]]]}`; stop
positions are offsets from the station in 1e-5°. Deterministic (ordered queries, no version or time inside), so its key changes
only when its content does. Lines come from the import's `stop_routes` table, directions from `stop_headsigns`.

## Stable numbering
Stops and services are numbered through append-only dictionaries kept between imports (stops: the file named in the manifest;
services: `history/latest.json`). A removed stop keeps its number; new ones are appended.

## Not in this format (yet)
Realtime (served by `GET /realtime?stops=…`, `src/realtimeHandler.ts`: delays, cancelled trips, skipped stops, live-only trips,
the 4/6 tram reassignment), agencies metadata, and agencies other than BKK/HÉV (`SCHEDULE_AGENCIES`).
