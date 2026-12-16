#!/bin/sh
# The iOS app's line directions and trips from the offline schedule against the API's resolvers, on macOS, without Xcode's build.
# Usage: app/parity/routes/run.sh [cases folder]   (without one the cases are dumped from server/timetable.sqlite first)
set -e
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/route-parity.XXXXXX")
trap 'rm -rf "$work"' EXIT
cases=$1
if [ -z "$cases" ]; then
  cases=$work/cases
  (cd "$repo/server" && npx tsx scripts/dump-route-cases.ts "$cases")
fi
schedule=$repo/app/timetable/Models/Schedule
swiftc -O -swift-version 5 -o "$work/route-parity" "$here/../engine/Stubs.swift" "$here/main.swift" "$schedule/ScheduleDecode.swift" "$schedule/ScheduleEngine.swift" "$schedule/ScheduleRoutes.swift"
"$work/route-parity" "$cases" > "$work/swift.txt"
lines=$(wc -l < "$cases/expected.txt" | tr -d ' ')
different=$(diff "$cases/expected.txt" "$work/swift.txt" | grep -c '^<' || true)
if [ "$different" = 0 ]; then
  echo "route parity: $lines/$lines lines and trips identical (Swift against the resolvers)"
else
  echo "route parity: $different of $lines differ (< resolvers, > Swift); the first:"
  diff "$cases/expected.txt" "$work/swift.txt" | grep '^[<>]' | head -8 | cut -c 1-500
  exit 1
fi
