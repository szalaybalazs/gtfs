# Planner parity (iOS against shared)

The iOS journey planner (`app/timetable/Models/Planner/{PlannerNetwork,PlannerSearch,JourneyPlanner,JourneyLive}.swift`) must
answer exactly as its TypeScript twin (`shared/src/planner/{network,bounds,raptor,plan,live}.ts`). There is no test target;
this runs both on the same questions on macOS:

```sh
WALK_GRAPH=<stored walk graph or .osm.pbf> app/parity/planner/run.sh --time
```

It dumps the cases from `server/timetable.sqlite` (`server/scripts/dump-planner-cases.ts`: the three packs, the stops, the
walks file when `WALK_GRAPH` is set, the questions and the shared planner's answers as text lines), compiles the four Swift
files with the schedule decoder and engine, `Stubs.swift` and `main.swift` (`swiftc`, no Xcode build), and compares line by
line. About a minute, nothing downloaded, the folder is removed afterwards. It must end with `N/N cases identical`;
`--time` adds the Swift planner's ms per plan. Without `WALK_GRAPH` every walk is estimated, which is a different run of the
same code (and the "arrival at the destination" check of the options is not required).

What a case holds (348 on 2026-12-12; `CASES=n` changes the 320 random ones):
- leave at, with walks a router measured at the ends, arrive by, "Later" three times, around stops a trip calls at twice,
  and eight on the night the clocks go back (the calendar moved by four weeks, the local file having no such night);
- with made-up `/realtime`: late, early, cancelled, skipped, delays only, times only, and as BKK sends them (delays 0, the
  truth in the times); the two stops of a ride moved differently; the other call of a twice-called stop;
- for those: the plan with that realtime, the list as it would be shown of the plan made before it came (`listed`), the
  journeys as their page shows them (`updatedJourney`), and the other vehicles of the first two journeys' rides with their
  arrival at the destination;
- 12 where every first vehicle leaves before it can be reached (the dump stops if any list offers one), 12 where the fastest
  journey's first vehicle is a minute early but in reach (it must stay), and the owner's Múzeum körút evening (the 9 is
  boarded at Astoria, not at Kálvin tér).

- A line is `J|…` (a journey), `W|…` (a walk and its connection), `R|…` (a ride); the two sides print them in
  `dump-planner-cases.ts` (`lines`, `rideLine`) and `main.swift` (`lines`, `line`): a new field goes into both.
- `Stubs.swift` stands in for the app's `LineRef`, `Departure`, `DeparturesRequest`, `RealtimeStatus` and `TimeFormat`.
- The view model and the store around the planner (`PlannerViewModel`, `ScheduleStore`) are not covered: read them against
  `shared/src/planner/usePlanner.ts`.
