# Route parity (iOS line and trip pages against the API)

`app/timetable/Models/Schedule/ScheduleRoutes.swift` works out a line's directions and a trip's stops from the offline schedule,
by the rules of the server's resolvers. `run.sh` compares them on `server/timetable.sqlite`, without realtime: every line the packs
have whole, and every 400th trip. About a minute; it must end with `… identical`. `run.sh <folder>` reuses cases dumped earlier
(`cd server && npx tsx scripts/dump-route-cases.ts <folder>`). It uses the engine parity's `Stubs.swift`.
