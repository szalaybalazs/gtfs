# Planner parity (iOS against shared)

The iOS journey planner (`app/timetable/Models/Planner/{PlannerNetwork,PlannerSearch,JourneyPlanner,JourneyLive,PlannerExits,JourneyMode,JourneyEarlier}.swift`) must
answer exactly as its TypeScript twin (`shared/src/planner/{network,bounds,raptor,plan,live,exits,walks,journeyMode,earlier}.ts`). There is no test target;
this runs both on the same questions on macOS:

```sh
WALK_GRAPH=<stored walk graph or .osm.pbf> app/parity/planner/run.sh --time
```

It dumps the cases from `server/timetable.sqlite` (`server/scripts/dump-planner-cases.ts`: the three packs, the stops, the
walks file when `WALK_GRAPH` is set, the metro exits file, the questions and the shared planner's answers as text lines), compiles the seven Swift
files with the schedule decoder and engine, `Stubs.swift` and `main.swift` (`swiftc`, no Xcode build), and compares line by
line. About a minute, nothing downloaded, the folder is removed afterwards. It must end with `N/N cases identical`;
`--time` adds the Swift planner's ms per plan. Without `WALK_GRAPH` every walk is estimated, which is a different run of the
same code (and the "arrival at the destination" check of the options is not required).

The walks and the exits are built as the publisher builds them (a metro platform's walks measured from its best exit, the
exits file saying which): with an `.osm.pbf` the exits include OpenStreetMap's, with a graph stored before the entrances
were kept BKK's alone, without a graph the exits file has no walk lists (exits at the journey's ends and the changes inside
a station still apply). `NO_EXITS=1` leaves the exits file out: every stop a point, the answers as before it existed.
Run all four after a change to how exits are used.

What a case holds (376 on 2026-12-16; `CASES=n` changes the 320 random ones):
- leave at, with walks a router measured at the ends, arrive by, "Later" three times, around stops a trip calls at twice,
  and eight on the night the clocks go back (the calendar moved by four weeks, the local file having no such night);
- with made-up `/realtime`: late, early, cancelled, skipped, delays only, times only, and as BKK sends them (delays 0, the
  truth in the times); the two stops of a ride moved differently; the other call of a twice-called stop;
- for those: the plan with that realtime, the list as it would be shown of the plan made before it came (`listed`), the
  journeys as their page shows them (`updatedJourney`), and the other vehicles of the first two journeys' rides with their
  arrival at the destination;
- 12 where every first vehicle leaves before it can be reached (the dump stops if any list offers one), 12 where the fastest
  journey's first vehicle is a minute early but in reach (it must stay), and the owner's Múzeum körút evening (the 9 is
  boarded at Astoria, not at Kálvin tér);
- 4 for the owner's morning on the 64 (T-70): nobody changes from it at Bátori László utca, a stop before the trams;
- 8 with a stop picked as an end: no walk between it and its own platforms;
- 16 through the metro, each way: beside Kálvin tér's and Nyugati's exits, changes inside Deák Ferenc tér, Kálvin tér and
  Keleti pályaudvar, Újpest-központ (exits one way only), Bajza utca (side platforms), Lehel tér (OpenStreetMap's exits),
  half of them with a router's metres to stops and exits. The dump stops when a walk through an exit is shorter than the
  exit's seconds, when a change inside a station takes less than its published seconds, or when none of either was found.

- every third case as a started journey (T-71; 1,228 swaps): at each vehicle the earlier departures and the plans from there, each
  put in the place of the rest, with the step and the trouble it is then in. The dump stops if a vehicle chosen counts as missed.

- A line is `J|…` (a journey), `W|…` (a walk and its connection, then its seconds inside stations, a change's own
  seconds and its two exits as `station.index.letter`, `*` for a lift), `R|…` (a ride); the two sides print them in
  `dump-planner-cases.ts` (`lines`, `rideLine`) and `main.swift` (`lines`, `line`): a new field goes into both.
- `Stubs.swift` stands in for the app's `LineRef`, `Departure`, `DeparturesRequest`, `RealtimeStatus` and `TimeFormat`.
- The view model and the store around the planner (`PlannerViewModel`, `ScheduleStore`) are not covered: read them against
  `shared/src/planner/usePlanner.ts`.
