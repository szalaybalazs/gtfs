#!/bin/sh
# "Which vehicle am I on?" (T-82) on real vehicles: records their positions from the live API for a minute (about 1.5 MB), then puts phones
# on them. usage: app/parity/vehicle/run.sh [folder with a recording]      Fails when the right one is first or second for under 90 %.
set -e
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
from="$1"
if [ -z "$from" ]; then
  from="$work/polls"; mkdir -p "$from"
  for i in $(seq 0 12); do
    curl -s -m 12 https://gtfs.szalay.me/graphql -H 'content-type: application/json' --compressed -o "$from/p$i.json" -d '{"query":"{ vehiclePositions(bbox:{minLat:47.38,minLon:18.93,maxLat:47.62,maxLon:19.3}){ id latitude longitude bearing timestamp trip{ tripId headsign route{ shortName } } } }"}'
    sleep 5
  done
fi
swiftc -O -swift-version 5 -o "$work/vehicle" "$here/main.swift" "$here/../../timetable/Models/Planner/VehicleMatch.swift"
"$work/vehicle" "$from"
