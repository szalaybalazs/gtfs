# Engine parity (iOS against shared)

The iOS schedule decoder and engine (`app/timetable/Models/Schedule/ScheduleDecode.swift`, `ScheduleEngine.swift`) must answer
exactly as their TypeScript twins (`shared/src/schedule/{decode,engine,timetable}.ts`). There is no test target; this runs them
on macOS instead:

```sh
app/parity/engine/run.sh
```

It dumps the cases from `server/timetable.sqlite` (`server/scripts/dump-engine-cases.ts`: the packs, every route's decoded
tables as a hash, ~3 500 departure questions with and without realtime, ~2 600 last departures, ~400 timetables, and the
shared engine's answers), compiles the two Swift files with `Stubs.swift` and `main.swift` (`swiftc`, no Xcode build), runs
them on the same cases and compares line by line. About half a minute. It must end with `… lines identical`.

- `run.sh <folder>` reuses cases dumped earlier (`cd server && npx tsx scripts/dump-engine-cases.ts <folder>`).
- Changing only one engine's speed: dump before and after into two folders; `expected.txt` and `full.txt` must not change
  (`full.txt` hashes the shared engine's whole answers, `expected.txt` is the form both engines print).
- `Stubs.swift` stands in for the app's `LineRef`, `Departure`, `DeparturesRequest` and `TimeFormat`: when the engine starts
  using another type or field, add it there.
- The time each side took is printed too (ms per question).
