#!/bin/sh
# The iOS app's Hungarian endings against the shared ones, on every stop name and line of server/timetable.sqlite. Copies the list
# (shared/src/hungarian.json) into the app first. Must end "identical" (~15 s).
# Usage: app/parity/hungarian/run.sh [folder to keep the cases in]
set -e
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/hungarian-parity.XXXXXX")
trap 'rm -rf "$work"' EXIT
cases=${1:-$work}
mkdir -p "$cases"
cp "$repo/shared/src/hungarian.json" "$repo/app/timetable/hungarian.json"
(cd "$repo/server" && npx tsx scripts/dump-hungarian-cases.ts "$cases")
swiftc -O -swift-version 5 -o "$work/hungarian-parity" "$here/main.swift" "$repo/app/timetable/Models/Hungarian.swift"
"$work/hungarian-parity" "$cases" "$repo/app/timetable/hungarian.json" > "$work/swift.txt"
lines=$(wc -l < "$cases/expected.txt" | tr -d ' ')
if diff "$cases/expected.txt" "$work/swift.txt" > "$work/diff.txt"; then
  echo "hungarian parity: $lines/$lines names and lines identical"
else
  echo "hungarian parity: they differ (< shared, > Swift); the first:"
  grep '^[<>]' "$work/diff.txt" | head -12
  exit 1
fi
