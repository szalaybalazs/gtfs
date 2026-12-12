#!/bin/sh
# The iOS schedule decoder and engine against the shared (TypeScript) ones, on macOS, without Xcode's build.
# Usage: app/parity/engine/run.sh [cases folder]
# Without a folder the cases are dumped first from server/timetable.sqlite (server/scripts/dump-engine-cases.ts, ~15 s).
set -e
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/engine-parity.XXXXXX")
trap 'rm -rf "$work"' EXIT

cases=$1
if [ -z "$cases" ]; then
  cases=$work/cases
  (cd "$repo/server" && npx tsx scripts/dump-engine-cases.ts "$cases")
fi

schedule=$repo/app/timetable/Models/Schedule
swiftc -O -swift-version 5 -o "$work/engine-parity" "$here/Stubs.swift" "$here/main.swift" "$schedule/ScheduleDecode.swift" "$schedule/ScheduleEngine.swift"
"$work/engine-parity" "$cases" > "$work/swift.txt"

lines=$(wc -l < "$cases/expected.txt" | tr -d ' ')
if cmp -s "$cases/expected.txt" "$work/swift.txt"; then
  echo "engine parity: $lines/$lines lines identical (routes and cases; Swift against TypeScript)"
else
  different=$(diff "$cases/expected.txt" "$work/swift.txt" | grep -c '^<' || true)
  echo "engine parity: $different of $lines lines differ (< TypeScript, > Swift); the first:"
  diff "$cases/expected.txt" "$work/swift.txt" | grep '^[<>]' | head -6 | cut -c 1-400
  exit 1
fi
