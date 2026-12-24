#!/bin/sh
# The iOS journey planner against the shared one (web, Android): the same questions, the same answers, line for line.
#   app/parity/planner/run.sh [--time]        (from anywhere; ~1 min, no Xcode build, nothing downloaded)
# WALK_GRAPH=<stored graph or .osm.pbf> adds the walks between stops, as a device has them; CASES=n changes how many;
# NO_EXITS=1 leaves the metro exits file out (every stop a point).
set -e
here="$(cd "$(dirname "$0")" && pwd)"
app="$here/../../timetable/Models"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
(cd "$here/../../../server" && npx tsx scripts/dump-planner-cases.ts "$out" ${CASES:+--cases=$CASES})
swiftc -O -swift-version 5 -o "$out/parity" "$here/main.swift" "$here/Stubs.swift" \
  "$app/Planner/JourneyPlanner.swift" "$app/Planner/PlannerNetwork.swift" "$app/Planner/PlannerSearch.swift" "$app/Planner/JourneyLive.swift" "$app/Planner/PlannerExits.swift" "$app/Planner/MetroDoors.swift" "$app/Planner/JourneyMode.swift" "$app/Planner/JourneyEarlier.swift" \
  "$app/Schedule/ScheduleDecode.swift" "$app/Schedule/ScheduleEngine.swift"
"$out/parity" "$out" "$@"
