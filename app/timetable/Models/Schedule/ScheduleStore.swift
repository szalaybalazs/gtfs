//
//  ScheduleStore.swift
//  timetable
//
//  The offline schedule (server/docs/schedule-format.md), kept in the App Group's container (ScheduleFiles: the widgets read it too).
//  - On launch the stored copy is used at once; `schedule/manifest.json` is checked then and when the app becomes active,
//    at most every 30 min.
//  - Only files whose content key we don't hold are downloaded. New files are written first, the manifest last (the
//    switch), then files the new version doesn't use are removed, so a half-downloaded version is never used.
//  - A version that fails to decode is remembered and never downloaded again; a failed download waits for the next check.
//  Departures are computed here from the schedule plus the /realtime deltas; nil means "use the API".
//

import CoreLocation
import Foundation
import Compression
import Network

struct ScheduleVia: Sendable {
    let stopIds: [String]
    let vias: [String?]
    let departures: [Int]
}

/// BKK's via: "Alkotás utca ► Hűvösvölgy" until the vehicle has passed the via place (web/src/lib/via.ts)
func viaOf(_ stopHeadsign: String?) -> String? {
    guard let h = stopHeadsign, let r = h.range(of: "►") else { return nil }
    let v = h[..<r.lowerBound].trimmingCharacters(in: .whitespaces)
    return v.isEmpty ? nil : v
}

actor ScheduleStore {
    static let shared = ScheduleStore()

    private var data: ScheduleData?
    private var book: RouteBook?
    private var loaded = false
    private var doorsHeld: (version: String, doors: MetroDoors?)?
    private var lastCheck: Foundation.Date?
    private var checking = false
    private(set) var bytes = 0
    private(set) var builtAt: String?

    private let dir = ScheduleFiles.directory
    private let session: URLSession
    /// The stops snapshot of the stored version (StopsSnapshotStore reads it at launch, before this store has loaded).
    nonisolated static func storedStations() -> (data: Data, key: String)? {
        guard let key = ScheduleFiles.manifest()?.stations.key, let d = ScheduleFiles.data(key) else { return nil }
        return (d, key)
    }

    /// The stored line shapes (GeoJSON); nil while there is no stored schedule that has them.
    nonisolated static func storedLines() -> Data? { (ScheduleFiles.manifest()?.lines?.key).flatMap(ScheduleFiles.data) }

    /// Volán's line shapes (GeoJSON): downloaded when first drawn (~240 KB) and kept until the schedule has other ones. Offline,
    /// the copy kept from before.
    func regionalLines() async -> Data? {
        let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("regional-lines.geojson")
        let kept = try? Data(contentsOf: file)
        guard let key = ScheduleFiles.manifest()?.regionalLines?.key else { return kept }
        let keptKey = "schedule.regional"
        if let kept, UserDefaults.standard.string(forKey: keptKey) == key { return kept }
        guard let (d, r) = try? await session.data(from: ScheduleFiles.origin.appendingPathComponent(key)),
              (r as? HTTPURLResponse)?.statusCode == 200, r.mimeType != "text/html" else { return kept }
        let plain = Self.plain(d, key: key)
        if (try? plain.write(to: file, options: .atomic)) != nil { UserDefaults.standard.set(key, forKey: keptKey) }
        return plain
    }

    init() {
        // Where the schedule was kept before the widgets read it
        let old = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("schedule")
        if old.standardizedFileURL.path != ScheduleFiles.directory.standardizedFileURL.path { try? FileManager.default.removeItem(at: old) }
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 20
        // Content-addressed files never change; the manifest is small and cached for 30 s by CloudFront
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: config)
    }

    /// "version tries": a version that failed to decode is downloaded anew, and given up on after `maxTries`
    private let rejectedKey = "schedule.rejected"
    private let maxTries = 3

    // MARK: Loading

    private func build(_ m: ScheduleManifest, _ files: [String: Data]) throws -> (ScheduleData, RouteBook) {
        // Every pack into the same tables: one schedule for the departures engine, the timetable and the planner
        var tables = ScheduleTables()
        for key in m.packFiles {
            guard let d = files[key] else { throw ScheduleError(message: "missing pack") }
            try ScheduleDecoder.decodePack(d, into: &tables)
        }
        return (ScheduleData(version: m.version, builtAt: m.builtAt, tables: tables), RouteBook(meta: tables.meta, scheduleRouteIds: tables.routes.map(\.routeId)))
    }

    private func loadFromDisk() {
        guard !loaded else { return }
        loaded = true
        guard let m = ScheduleFiles.manifest() else { return }
        // Only what the engine reads: the stops snapshot and line shapes are read by their users
        var files: [String: Data] = [:]
        for key in m.packFiles {
            guard let d = try? Data(contentsOf: ScheduleFiles.url(key)) else { return }   // incomplete: the check downloads it again
            files[key] = d
        }
        let sizes = m.files.map { try? ScheduleFiles.url($0).resourceValues(forKeys: [.fileSizeKey]).fileSize }
        guard sizes.allSatisfy({ $0 != nil }) else { return }
        guard let built = try? build(m, files) else { return }
        data = built.0
        book = built.1
        bytes = sizes.reduce(0) { $0 + (($1 ?? nil) ?? 0) }
        builtAt = m.builtAt
    }

    /// Loads the stored copy (once), then checks the server when it has been 30+ min.
    func refreshIfNeeded(force: Bool = false) async {
        loadFromDisk()
        if let last = lastCheck, !force, Foundation.Date().timeIntervalSince(last) < 30 * 60 { return }
        guard !checking else { return }
        checking = true
        defer { checking = false }
        lastCheck = Foundation.Date()
        await check()
    }

    private func check() async {
        guard let (md, resp) = try? await session.data(from: ScheduleFiles.origin.appendingPathComponent("schedule/manifest.json")),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let m = try? JSONDecoder().decode(ScheduleManifest.self, from: md) else { return }   // offline: keep what we have
        if m.version == data?.version { ScheduleFiles.checked = Foundation.Date() }
        let rejected = (UserDefaults.standard.string(forKey: rejectedKey) ?? "").split(separator: " ")
        let tries = rejected.first.map(String.init) == m.version ? Int(rejected.last ?? "") ?? 0 : 0
        guard m.format == ScheduleFormat.version, m.version != data?.version, tries < maxTries else { return }
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var files: [String: Data] = [:]
            var fresh: [String] = []
            var missing: [String] = []
            for key in m.files {
                if tries == 0, let d = try? Data(contentsOf: ScheduleFiles.url(key)) { files[key] = d } else { missing.append(key) }
            }
            // Six at a time
            try await withThrowingTaskGroup(of: (String, Data).self) { group in
                var waiting = missing.makeIterator()
                func add() {
                    guard let key = waiting.next() else { return }
                    group.addTask { [session] in
                        let (d, r) = try await session.data(from: ScheduleFiles.origin.appendingPathComponent(key))
                        // (An HTML page with status 200 is the web app answering for a missing file)
                        guard (r as? HTTPURLResponse)?.statusCode == 200, r.mimeType != "text/html" else { throw URLError(.badServerResponse) }
                        return (key, Self.plain(d, key: key))
                    }
                }
                for _ in 0..<6 { add() }
                for try await (key, d) in group {
                    files[key] = d
                    fresh.append(key)
                    add()
                }
            }
            let next: (ScheduleData, RouteBook)
            do {
                next = try build(m, files)
                guard let st = files[m.stations.key], await StopsSnapshotStore.shared.install(st, key: m.stations.key) else {
                    throw ScheduleError(message: "unreadable stations")
                }
            } catch {
                UserDefaults.standard.set("\(m.version) \(tries + 1)", forKey: rejectedKey)
                return
            }
            for key in fresh { try files[key]!.write(to: ScheduleFiles.url(key), options: .atomic) }
            try md.write(to: ScheduleFiles.manifestURL, options: .atomic)   // the switch
            let keep = Set(m.files.map { ScheduleFiles.url($0).lastPathComponent } + ["manifest.json"])
            for f in (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? [] where !keep.contains(f) {
                try? FileManager.default.removeItem(at: dir.appendingPathComponent(f))
            }
            (data, book) = (next.0, next.1)
            ScheduleFiles.checked = Foundation.Date()
            bytes = files.values.reduce(0) { $0 + $1.count }
            builtAt = m.builtAt
        } catch {
            // retried at the next check
        }
    }

    /// The files are served with `Content-Encoding: br`, which URLSession undoes. Should a response come through still
    /// compressed (an intermediary dropping the header), decompress it here.
    nonisolated static func plain(_ d: Data, key: String) -> Data {
        // A pack starts with its format byte, the walks file with its own (1), the others are JSON; whether they parse is
        // checked when they are used
        let looksPlain = key.contains("/p/") ? d.first == UInt8(ScheduleFormat.version)
            : key.contains("/walks/") ? d.first == 1 : (d.first == UInt8(ascii: "{") || d.first == UInt8(ascii: "["))
        if looksPlain { return d }
        return brotliDecode(d) ?? d
    }

    nonisolated static func brotliDecode(_ d: Data) -> Data? {
        let capacity = max(d.count * 30, 1 << 20)
        var out = Data(count: capacity)
        let n = out.withUnsafeMutableBytes { dst -> Int in
            d.withUnsafeBytes { src -> Int in
                guard let to = dst.bindMemory(to: UInt8.self).baseAddress, let from = src.bindMemory(to: UInt8.self).baseAddress else { return 0 }
                return compression_decode_buffer(to, capacity, from, d.count, nil, COMPRESSION_BROTLI)
            }
        }
        guard n > 0, n < capacity else { return nil }
        return out.prefix(n)
    }

    /// The schedule's city lines (BKK's and the HÉV's, one per public line; trains and Volán runs are left to the API's list);
    /// empty while there is no stored schedule.
    func lines() -> [LineRef] {
        loadFromDisk()
        guard let data, let book else { return [] }
        var byId: [String: LineRef] = [:]
        for (raw, r) in book.meta where data.liveRoutes.contains(raw) { byId[r.routeId] = r }
        return Array(byId.values)
    }

    /// The Routes page's lines as the API lists them, with descriptions and marks (schedule/routes, built at import by the
    /// code behind the API's `routes`); nil: the stored schedule has no such file
    nonisolated static func routesList() -> [RouteInfo]? {
        guard let key = ScheduleFiles.manifest()?.routes?.key, let d = ScheduleFiles.data(key),
              let root = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], (root["v"] as? Int) == 1,
              let rows = root["routes"] as? [[Any]] else { return nil }
        let marks: [Marker] = [.lowFloor, .circular, .demand, .frontDoor, .replacement]
        return rows.compactMap { r in
            guard r.count >= 8, let id = r[0] as? String else { return nil }
            let bits = r[7] as? Int
            return RouteInfo(line: LineRef(routeId: id, shortName: r[1] as? String, color: r[2] as? String, textColor: r[3] as? String, type: r[4] as? String),
                             desc: r[6] as? String, longName: r[5] as? String,
                             marks: bits.map { b in marks.enumerated().filter { b & (1 << $0.offset) != 0 }.map(\.element) })
        }
    }

    // MARK: Departures

    /// A trip's stops, BKK vias (stop headsign before "►") and scheduled departures (s from its service day's start);
    /// nil when the schedule isn't loaded, doesn't know the trip, or it is a train or Volán bus
    func tripVia(_ tripId: String, routeId: String?) -> ScheduleVia? {
        loadFromDisk()
        guard let data else { return nil }
        // The line's own variants first: a search through every route decodes all their trip ids
        let likely = routeId.flatMap { id in book.map { $0.routeVariants(id).compactMap { data.routeById[$0] } } } ?? []
        // Only BKK's stop headsigns carry a via
        for route in [likely, data.routes].joined() where data.liveRoutes.contains(route.routeId) {
            guard let t = route.tripIds().firstIndex(of: tripId) else { continue }
            route.ensureTrips()
            guard t < route.tripPattern.count else { return nil }
            let p = route.patterns[Int(route.tripPattern[t])]
            let prof = Int(route.tripProfile[t])
            guard prof < route.dep.count else { return nil }
            return ScheduleVia(
                stopIds: p.stops.map { Int($0) < data.stops.count ? data.stops[Int($0)] : "" },
                vias: p.stopHeadsigns.map { viaOf(route.string(Int($0))) },
                departures: route.dep[prof].map { Int(route.tripStart[t] + $0) })
        }
        return nil
    }

    /// The part of a request the device answers itself: departures from the schedule + realtime deltas for the stops it
    /// covers, and the stops it doesn't (not in it, or only with some of their departures, as Volán's away from Budapest, or
    /// past its calendar: the caller asks the API for those and merges them in).
    /// Nil when the API must answer everything (no schedule yet, or no stop of the request covered).
    /// Never waits for /realtime: the deltas at hand apply, and `watch` says when there are newer ones. A failing
    /// /realtime never sends the request to the API.
    func departures(_ r: DeparturesRequest) async -> DeparturesViewModel.OfflinePart? {
        loadFromDisk()
        guard let data, let book else { return nil }
        let covered = data.covers(r.stopIds, at: r.after ?? Foundation.Date())
        guard !covered.isEmpty else { return nil }
        // Pull to refresh: wait for a fresh answer for these stops
        if FreshRequest.on { await fetchFresh(covered) }
        var req = r
        req.stopIds = covered
        // A live-only trip's destination is named from the stops snapshot
        let names = await StopsSnapshotStore.shared.stopNames()
        var local = ScheduleEngine.departures(data, book: book, rt: currentRealtime(covered), request: req) { names[$0] }
        // Nothing in the 36 hours the engine looks ahead (a line resting over a holiday): a page's list goes on to the first day
        // with departures, up to a week away, rather than say there are none. Not a favourite's row, which has no room for a date
        let start = r.after ?? Foundation.Date()
        var ahead = ScheduleEngine.lookAheadHours
        while local.isEmpty, (r.atLeast ?? 0) >= 10, ahead < 7 * 24, !Task.isCancelled {
            req.after = start.addingTimeInterval(ahead * 3600)
            local = ScheduleEngine.departures(data, book: book, rt: currentRealtime(covered), request: req) { names[$0] }
            ahead += ScheduleEngine.lookAheadHours
        }
        return DeparturesViewModel.OfflinePart(departures: local, otherStopIds: r.stopIds.filter { !covered.contains($0) }, updated: updated(covered))
    }

    /// The day's last departure of these lines (any when nil) from these stops, when it leaves within two hours; nil also when
    /// other operators' stops are among them (the schedule can't tell what comes later there).
    func lastDeparture(stopIds: [String], routeIds: [String]?) -> Foundation.Date? {
        loadFromDisk()
        guard let data, let book, !stopIds.isEmpty, data.covers(stopIds, at: Foundation.Date()).count == stopIds.count else { return nil }
        return ScheduleEngine.lastDeparture(data, book: book, rt: currentRealtime(stopIds), stopIds: stopIds, routeIds: routeIds)
    }

    /// One line's scheduled calls at a stop on these service days; nil when the schedule can't answer (the API then).
    func timetable(stopId: String, routeId: String, days: [Int]) -> [ScheduleTimetableEntry]? {
        loadFromDisk()
        // The calendar must reach the day asked for (the middle one: its neighbours are for trips around midnight)
        guard let data, let book, !days.isEmpty,
              !data.covers([stopId], at: Foundation.Date(timeIntervalSince1970: ServiceTime.base(days[days.count / 2]) + 12 * 3600)).isEmpty else { return nil }
        return ScheduleEngine.timetable(data, book: book, stopId: stopId, routeId: routeId, days: days)
    }

    // MARK: Line and trip pages

    /// A line as the schedule has it; nil when it doesn't (the API then). What only the API knows (the description, the marks)
    /// comes with its answer.
    func line(_ routeId: String) async -> (line: LineRef, directions: [RouteDirection])? {
        loadFromDisk()
        guard data != nil else { return nil }
        let places = await StopsSnapshotStore.shared.stopPlaces()
        guard let data, let book, !places.isEmpty, let ref = book.meta[routeId] ?? book.routeVariants(routeId).lazy.compactMap({ book.meta[$0] }).first else { return nil }
        let found = ScheduleEngine.directions(data, book: book, routeId: routeId) { places[$0] }
        guard !found.isEmpty else { return nil }
        return (ref, found.map { d in
            RouteDirection(directionId: d.directionId, headsign: d.headsign, headsigns: d.headsigns, stops: d.stops.map { id in
                RouteDirection.StopRef(stopId: id, name: places[id]?.name ?? id, lat: places[id]?.lat, lon: places[id]?.lon)
            })
        })
    }

    /// A trip from the schedule with the deltas at hand; nil when the schedule doesn't have it (the API then).
    func trip(_ target: TripTarget) async -> Trip? {
        loadFromDisk()
        guard data != nil else { return nil }
        let places = await StopsSnapshotStore.shared.stopPlaces()
        guard let data, let book,
              let t = ScheduleEngine.trip(data, book: book, rt: currentRealtime(Array(rtByStop.keys)), tripId: target.tripId, serviceDate: target.serviceDate,
                                          routeId: target.route?.routeId, stopId: target.from) else { return nil }
        let end = t.calls.last.flatMap { places[$0.stopId]?.name }
        return Trip(tripId: target.tripId, serviceDate: t.serviceDate, headsign: t.headsign.flatMap { $0.isEmpty ? nil : $0 } ?? end, route: t.route ?? target.route, stops: t.calls.map { c in
            let at = places[c.stopId]
            return TripStop(stopSequence: c.sequence, stopId: c.stopId, stationId: at?.stationId, name: at?.name ?? c.stopId,
                            arrival: Foundation.Date(timeIntervalSince1970: c.arrival), departure: Foundation.Date(timeIntervalSince1970: c.departure),
                            arrivalDelay: c.arrivalDelay, departureDelay: c.departureDelay, realtime: c.realtime, lat: at?.lat, lon: at?.lon)
        })
    }

    /// The trip's way along the stored line shapes; empty for Volán (its shapes are a download) and where positions are missing.
    func path(_ trip: Trip) async -> [CLLocationCoordinate2D] {
        guard let route = trip.route, !route.routeId.hasPrefix("hkir_V"), let stored = await shapes(regional: ridePaths?.regional ?? false), let book else { return [] }
        let stops = trip.stops.compactMap { s in s.lat.flatMap { la in s.lon.map { PathPoint(x: $0, y: la) } } }
        guard stops.count == trip.stops.count, stops.count > 1 else { return [] }
        return stored.path(routeIds: book.routeVariants(route.routeId), type: route.type, stops: stops).map { CLLocationCoordinate2D(latitude: $0.y, longitude: $0.x) }
    }

    // MARK: Journey planner

    private var network: PlannerNetwork?
    /// The realtime the last plan was made with, kept while no answer has come since: plans made with the same object share
    /// its timetable (the list, its "Later" searches, the plan after the walks were measured)
    private var planned: (stamp: Int, made: Foundation.Date, net: PlannerNetwork, stops: Set<String>, routes: Set<String>, delays: PlannerDelays)?
    /// Counts the /realtime answers stored
    private var rtStamp = 0

    /// For a journey that goes on after a restart: the planner may not have been opened, and the other vehicles come from its network
    func loadPlanner() async { _ = await plannerNetwork() }

    private func plannerNetwork() async -> PlannerNetwork? {
        loadFromDisk()
        guard data != nil else { return nil }
        let positions = network == nil || network!.data !== data ? await StopsSnapshotStore.shared.plannerStops() : []
        guard let data else { return nil }
        if network == nil || network!.data !== data {
            guard !positions.isEmpty else { return nil }
            let net = PlannerNetwork(data: data, stops: positions)
            // Walks between stops from OpenStreetMap and the metro's exits, when the schedule has them (an unreadable
            // exits file: every stop is a point, as without it)
            let m = ScheduleFiles.manifest()
            net.applyWalks((m?.walks?.key).flatMap(ScheduleFiles.data), exits: (m?.exits?.key).flatMap(ScheduleFiles.data).flatMap { PlannerExits($0) })
            network = net
        }
        return network
    }

    /// The real times known for the stops these journeys use, as plans take them (nil: none of them has a stop)
    /// `aboard`: the vehicle a plan starts on, and the stops it calls at
    private func delays(_ net: PlannerNetwork, _ book: RouteBook, for seen: [Journey], aboard: (routeId: String, stops: [String])? = nil) -> PlannerDelays? {
        let stops = Set(aboard?.stops ?? []).union(seen.flatMap(\.rides).flatMap { [$0.from.stopId, $0.to.stopId] }.compactMap { $0 })
        guard !stops.isEmpty else { return nil }
        let routes = Set(seen.flatMap(\.rides).flatMap { book.routeVariants($0.line.routeId) } + (aboard.map { book.routeVariants($0.routeId) } ?? []))
        // (answers age out of use without a new one coming: not kept longer than a refresh)
        if let p = planned, p.stamp == rtStamp, p.net === net, p.stops == stops, routes.isSubset(of: p.routes), p.made.timeIntervalSinceNow > -30 { return p.delays }
        let delays = PlannerDelays(currentRealtime(stops.sorted(), maxAge: Self.staleSeconds), routes: routes)
        planned = (rtStamp, Foundation.Date(), net, stops, routes, delays)
        return delays
    }

    /// Where to stand on the metro, from the exits file of the schedule held (read once for each version)
    func metroDoors() -> MetroDoors? {
        loadFromDisk()
        guard let data else { return nil }
        if let held = doorsHeld, held.version == data.version { return held.doors }
        let doors = (ScheduleFiles.manifest()?.exits?.key).flatMap(ScheduleFiles.data).flatMap { MetroDoors($0) }
        doorsHeld = (data.version, doors)
        return doors
    }

    /// The exits of the metro platforms these journeys start or end at on foot, by platform
    func exits(of journeys: [Journey]) -> [String: [PlatformExit]] {
        guard let network, let x = network.exits else { return [:] }
        var out: [String: [PlatformExit]] = [:]
        for case .walk(let w) in journeys.flatMap(\.legs) where w.role != .transfer {
            for id in [w.fromExit == nil ? nil : w.from.stopId, w.toExit == nil ? nil : w.to.stopId].compactMap({ $0 }) where out[id] == nil {
                guard let s = network.data.stopNumber[id].map(Int.init), s < network.n, x.platform[s] >= 0 else { continue }
                out[id] = x.platforms[Int(x.platform[s])].links.map { PlatformExit(exit: x.refs[$0.exit], out: $0.out, into: $0.into) }
            }
        }
        return out
    }

    private func settings(_ walkKmh: Double) -> PlannerSettings {
        var S = PlannerSettings()
        S.walkKmh = walkKmh
        return S
    }

    /// Journeys from the stored schedule, with the real times known for the stops `seen` journeys use (asked for first);
    /// nil while there is no schedule on the device. `time`: leave at, or be there by.
    /// `ask` false: with the times at hand, without a new `/realtime` request.
    /// What comes back has the feed's times laid over it, and no journey whose first vehicle can't be caught any more
    /// (`JourneyLive.listed`): a plan made before the times of its stops were known may hold one.
    func journeys(_ q: JourneyQuery, _ time: PlanTime, seen: [Journey] = [], ask: Bool = true) async -> [Journey]? {
        loadFromDisk()
        guard book != nil, data != nil else { return nil }
        var stops = Set(seen.flatMap(\.rides).flatMap { [$0.from.stopId, $0.to.stopId] }.compactMap { $0 })
        // On a vehicle its own real times come first: where it is, and when it gets to each stop ahead, decide everything
        var aboard: (routeId: String, stops: [String])?
        if let on = q.aboard, let data, let book {
            let calls = ScheduleEngine.trip(data, book: book, rt: ScheduleRealtime(), tripId: on.tripId, serviceDate: on.serviceDate, routeId: on.routeId, stopId: nil)?.calls ?? []
            // (one passed long ago says nothing; an hour late is still under way)
            aboard = (on.routeId, calls.filter { $0.departure > Foundation.Date().timeIntervalSince1970 - 3600 }.map(\.stopId))
            stops.formUnion(aboard!.stops)
        }
        if !stops.isEmpty, ask {
            let all = Array(stops), fresh = FreshRequest.on, asked = Task { await fetchFresh(all, fresh: fresh) }
            // (the first plan from a vehicle doesn't wait longer for them than this: it is made again with them)
            if aboard != nil, seen.isEmpty {
                // (not a task group: that waits for both)
                await withCheckedContinuation { (go: CheckedContinuation<Void, Never>) in
                    let once = OnceFlag()
                    Task { await asked.value; if await once.take() { go.resume() } }
                    Task { try? await Task.sleep(for: .seconds(2.5)); if await once.take() { go.resume() } }
                }
            } else { await asked.value }
        }
        guard let network = await plannerNetwork(), let book, !Task.isCancelled else { return nil }
        let now = Foundation.Date()
        switch time {
        case .now, .leave:
            var at = now
            if case .leave(let t) = time { at = t }
            var found = JourneyPlanner.plan(network, book: book, q, departAt: at, delays: delays(network, book, for: seen, aboard: aboard))
            // You are on it, whatever the feed says of the stop it left; and it starts there, with no minute to spare before
            if q.aboard != nil {
                found = found.map { j in
                    let j = j.caught(1)
                    return Journey(hurry: j.hurry, labels: j.labels, departure: j.rides.first?.departure ?? j.departure, arrival: j.arrival, walkM: j.walkM, walkS: j.walkS,
                                   effortS: j.effortS, gainS: j.gainS, legs: j.legs)
                }
            }
            return JourneyLive.listed(found, settings: q.settings, at: max(now, at), lookup())
        // (planned from the timetable alone)
        case .arrive(let t): return JourneyPlanner.plan(network, book: book, q, arriveBy: t, now: now)
        }
    }

    /// The next journeys of a list ("Later", `JourneyPlanner.later`): every search of it with the times at hand for the stops
    /// the `listed` journeys use (`live` false: from the timetable alone), and no new `/realtime` request.
    func later(_ q: JourneyQuery, last: JourneyPlanner.LaterFrom, listed: [Journey], live: Bool) async -> (journeys: [Journey], last: JourneyPlanner.LaterFrom, ended: Bool)? {
        guard let network = await plannerNetwork(), let book, !Task.isCancelled else { return nil }
        let more = JourneyPlanner.later(network, book: book, q, last: last, seen: Set(listed.map(\.id)), delays: live ? delays(network, book, for: listed) : nil)
        guard live else { return more }
        return (JourneyLive.listed(more.journeys, settings: q.settings, at: max(Foundation.Date(), last.at), lookup()), more.last, more.ended)
    }

    /// Fewer ways on than this: later departures are looked for too
    private static let restAtLeast = 3

    /// Other ways on in a started journey (T-71): from `q.from` at `departAt`, as `journeys`, then later departures until there
    /// are a few. `without`: the vehicle that was missed, treated as cancelled.
    func rest(_ q: JourneyQuery, departAt: Foundation.Date, without: Journey.Ride?, seen: [Journey], ask: Bool) async -> [Journey] {
        let stops = Set(seen.flatMap(\.rides).flatMap { [$0.from.stopId, $0.to.stopId] }.compactMap { $0 })
        if ask, !stops.isEmpty { await fetchFresh(Array(stops), fresh: false) }
        guard let network = await plannerNetwork(), let book, !Task.isCancelled else { return [] }
        var delays = delays(network, book, for: seen)
        if let gone = without {
            var rt = currentRealtime(stops.sorted(), maxAge: Self.staleSeconds)
            rt.cancelled[gone.tripId, default: []].append(gone.serviceDate)
            delays = PlannerDelays(rt, routes: (delays?.routes ?? []).union(book.routeVariants(gone.line.routeId)))
        }
        let first = JourneyPlanner.plan(network, book: book, q, departAt: departAt, delays: delays)
        var found = first, last = JourneyPlanner.LaterFrom(at: departAt, departures: first.filter { !$0.rides.isEmpty && !$0.hurry }.map(\.departure))
        for _ in 0...Self.restAtLeast where found.count <= Self.restAtLeast {
            let more = JourneyPlanner.later(network, book: book, q, last: last, seen: Set(found.map(\.id)), delays: delays)
            found += more.journeys
            last = more.last
            if more.ended { break }
        }
        return JourneyLive.listed(found, settings: q.settings, at: departAt, lookup())
    }

    /// The vehicles before the one at `at` (`JourneyEarlier`). `others`: the ways on already listed, for where else is worth going.
    /// `shown`: how many, counted back from it; `more`: there are sooner ones.
    func earlier(_ q: JourneyQuery, _ j: Journey, at: Int, others: [Journey], seen: [Journey], ask: Bool, shown: Int) async -> (list: [JourneyEarlier.Found], more: Bool) {
        let stops = Set(seen.flatMap(\.rides).flatMap { [$0.from.stopId, $0.to.stopId] }.compactMap { $0 })
        if ask, !stops.isEmpty { await fetchFresh(Array(stops), fresh: false) }
        guard let network = await plannerNetwork(), let book, !Task.isCancelled else { return ([], false) }
        let now = Foundation.Date(), delays = delays(network, book, for: seen), (look, cancelled) = lookup()
        // (what was best a while ago may go another way than what is best now)
        let then = JourneyPlanner.plan(network, book: book, q, departAt: now.addingTimeInterval(-JourneyEarlier.back), delays: delays)
        return JourneyEarlier.rides(network, book: book, j, at: at, now: now, firsts: (others + then).compactMap(\.rides.first), q, delays: delays, look, cancelled: cancelled, shown: shown)
    }

    struct JourneyNow: Sendable {
        let journey: Journey
        let options: [Int: [Journey.Ride]]
        /// When the newest real times used were sent; nil: none
        let updated: Foundation.Date?
        let stops: Set<String>
    }

    /// These journeys with the real times at hand, not searched for again, and without those whose first vehicle can't be
    /// caught any more (`JourneyLive.listed`). `at`: the earliest you leave.
    func listed(_ journeys: [Journey], walkKmh: Double, at: Foundation.Date) -> [Journey] {
        JourneyLive.listed(journeys, settings: settings(walkKmh), at: max(Foundation.Date(), at), lookup())
    }

    private func lookup(maxAge: TimeInterval = staleSeconds) -> (look: JourneyLive.Lookup, cancelled: JourneyLive.Cancelled) {
        JourneyLive.lookup(currentRealtime(Array(rtByStop.keys), maxAge: maxAge))
    }

    /// A journey as things stand, from the deltas at hand (watch `stops` to be told of newer ones). Pass the last answer's
    /// journey again: what the feed no longer mentions keeps its last known time.
    func now(_ journey: Journey, walkKmh: Double) -> JourneyNow {
        loadFromDisk()
        let now = Foundation.Date()
        let (look, cancelled) = lookup(maxAge: Self.keepSeconds)
        // (with the network: a missed change whose way on the plan didn't know takes the next vehicle's arrival)
        let world = network.flatMap { n in book.flatMap { b in n.data === data ? (net: n, book: b) : nil } }
        let j = JourneyLive.updated(journey, settings: settings(walkKmh), look, cancelled: cancelled, world: world)
        var stops = Set(j.rides.flatMap { [$0.from.stopId, $0.to.stopId] }.compactMap { $0 }), options: [Int: [Journey.Ride]] = [:]
        if let network, let book, network.data === data { (options, stops) = JourneyLive.options(network, book: book, j, now: now, look, cancelled: cancelled) }
        return JourneyNow(journey: j, options: options, updated: updated(j.rides.flatMap { [$0.from.stopId, $0.to.stopId] }.compactMap { $0 }), stops: stops)
    }

    /// When the newest real times shown for these stops were sent; nil: none
    private func updated(_ stops: [String]) -> Foundation.Date? {
        let now = Foundation.Date()
        return stops.compactMap { rtByStop[$0] }.filter { now.timeIntervalSince($0.received) <= Self.keepSeconds }.map(\.at).max()
            .map { Foundation.Date(timeIntervalSince1970: TimeInterval($0)) }
    }

    private var ridePaths: (key: String, regional: Bool, paths: RidePath)?

    private func shapes(regional: Bool) async -> RidePath? {
        let key = ScheduleFiles.manifest()?.lines?.key ?? ""
        if ridePaths?.key != key || (regional && ridePaths?.regional == false) {
            ridePaths = (key, regional, RidePath([Self.storedLines(), regional ? await regionalLines() : nil]))
        }
        return ridePaths?.paths
    }

    /// The way each ride of a journey takes on the map, by its place in the legs: along the stored line shapes.
    func paths(_ journey: Journey) async -> [Int: [CLLocationCoordinate2D]] {
        let rides = journey.legs.enumerated().compactMap { i, leg in if case .ride(let r) = leg { (i, r) } else { nil } }
        guard let stored = await shapes(regional: rides.contains { $0.1.line.routeId.hasPrefix("hkir_V") }), let book else { return [:] }
        return Dictionary(uniqueKeysWithValues: rides.map { i, r in
            let stops = ([r.from] + r.via + [r.to]).map { PathPoint(x: $0.lon, y: $0.lat) }
            return (i, stored.path(routeIds: book.routeVariants(r.line.routeId), type: r.line.type, stops: stops).map { CLLocationCoordinate2D(latitude: $0.y, longitude: $0.x) })
        })
    }

    // MARK: Realtime: a live subscription
    //
    // Lists say which stops they show (`watch`) and are told when new deltas arrive; the store alone asks /realtime, while
    // anyone is watching. A stop is asked again 10 s after an answer, after 1, 2, 4, then every 8 s while it fails. Each
    // request refreshes every watched stop older than 4 s, so lists converge on one request per cycle. Stop lists are
    // sorted and cut into chunks of 60 (the server's limit): the same set gives the same URLs. Each chunk applies as it
    // arrives. An answer without data (`at: null`), or older than the one held, changes nothing.

    private struct StopDeltas { let at: Int; let received: Foundation.Date; let updates: [ScheduleRealtime.Update] }
    private struct Watcher { let stops: [String]; let continuation: AsyncStream<Void>.Continuation }

    private var rtByStop: [String: StopDeltas] = [:]
    private var rtCancelled: [String: [String?]] = [:]
    private var rtCancelledAt = 0
    /// When they came: like the deltas they stop applying after a while (offline for a day, yesterday's cancelled trip
    /// isn't hidden today)
    private var rtCancelledReceived = Foundation.Date.distantPast
    private var watchers: [UUID: Watcher] = [:]
    private var rtDue: [String: Foundation.Date] = [:]
    private var rtFailures: [String: Int] = [:]
    private var rtInFlight = Set<String>()
    private var rtRequests: [UUID: (stops: [String], task: Task<Void, Never>)] = [:]
    private var rtTimer: Task<Void, Never>?
    private var pathMonitor: NWPathMonitor?
    private var lastPath: String?

    /// Pages go on showing the last known deltas this long while newer ones are asked for (back in the app, opened again, no
    /// signal): the last known delay is nearer the truth than the timetable. After that, the schedule only.
    static let keepSeconds = LastAnswers.keepSeconds
    /// Plans are not made with deltas older than this (nor does an older answer keep a newer one out).
    static let staleSeconds: TimeInterval = 90
    private static let refreshSeconds: TimeInterval = 10
    /// With the app behind and a journey keeping it awake: every 10 s was excessive (owner, 2026-12-18)
    private static let slowSeconds: TimeInterval = 120
    private var slow = false
    /// The app went behind or came back. Back in front, `refreshRealtimeNow` asks for everything again.
    func setSlow(_ on: Bool) { slow = on }

    /// Yields whenever there are newer deltas for any of these stops, until the consumer stops listening.
    func watch(_ stops: [String]) -> AsyncStream<Void> {
        let id = UUID()
        let (stream, continuation) = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
        continuation.onTermination = { _ in Task { await self.unwatch(id) } }
        watchers[id] = Watcher(stops: stops, continuation: continuation)
        startPathMonitor()
        let now = Foundation.Date()
        for s in stops where rtByStop[s].map({ now.timeIntervalSince($0.received) > 8 }) ?? true {
            rtDue[s] = nil
            rtFailures[s] = nil
        }
        // Anything that arrived between the list's last look and now
        continuation.yield()
        // A moment for the other lists appearing now, so they share the request
        schedule(after: 0.04)
        return stream
    }

    private func unwatch(_ id: UUID) {
        watchers[id] = nil
        if watchers.isEmpty { rtTimer?.cancel(); rtTimer = nil }
    }

    /// Back in the app, or the network changed: requests on the old connection are dropped and everything is asked again.
    func refreshRealtimeNow() {
        for r in rtRequests.values { r.task.cancel() }
        rtRequests = [:]
        rtInFlight = []
        rtDue = [:]
        rtFailures = [:]
        schedule(after: 0.04)
    }

    private func startPathMonitor() {
        guard pathMonitor == nil else { return }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { path in
            let state = "\(path.status == .satisfied) \(path.availableInterfaces.first?.name ?? "")"
            Task { await self.pathChanged(state) }
        }
        monitor.start(queue: .global(qos: .utility))
        pathMonitor = monitor
    }

    private func pathChanged(_ state: String) {
        defer { lastPath = state }
        if let lastPath, lastPath != state, state.hasPrefix("true") { refreshRealtimeNow() }
    }

    private var watchedStops: Set<String> {
        loadFromDisk()
        let all = Set(watchers.values.flatMap(\.stops))
        guard let data else { return all }
        return Set(data.realtimeStops(all))
    }

    private func schedule(after seconds: TimeInterval) {
        rtTimer?.cancel()
        rtTimer = Task {
            try? await Task.sleep(for: .seconds(max(0, seconds)))
            guard !Task.isCancelled else { return }
            self.pump()
        }
    }

    /// Sends what is due, then sleeps until the next stop is.
    private func pump() {
        guard !watchers.isEmpty else { return }
        let now = Foundation.Date()
        let idle = watchedStops.subtracting(rtInFlight)
        if idle.contains(where: { (rtDue[$0] ?? .distantPast) <= now }) {
            let batch = idle.filter { s in
                if (rtDue[s] ?? .distantPast) <= now { return true }
                // Not due, but old enough to come along (a failing stop waits out its delay)
                return rtFailures[s] == nil && now.timeIntervalSince(rtByStop[s]?.received ?? .distantPast) > (slow ? Self.slowSeconds / 2 : 4)
            }.sorted()
            for start in stride(from: 0, to: batch.count, by: 60) {
                let chunk = Array(batch[start..<min(start + 60, batch.count)])
                let id = UUID()
                rtInFlight.formUnion(chunk)
                rtRequests[id] = (chunk, Task {
                    let rt = await ScheduleFiles.fetchRealtime(chunk)
                    self.finished(id, rt)
                })
            }
        }
        let next = watchedStops.subtracting(rtInFlight).map { rtDue[$0] ?? .distantPast }.min()
        if let next { schedule(after: max(0.04, next.timeIntervalSinceNow)) }
    }

    private func finished(_ id: UUID, _ rt: ScheduleRealtime?) {
        // Dropped by refreshRealtimeNow: its stops have been asked again
        guard let request = rtRequests.removeValue(forKey: id) else { return }
        rtInFlight.subtract(request.stops)
        apply(rt, to: request.stops)
        pump()
    }

    /// Stores an answer (nil: it failed), sets when its stops are asked next, and tells the lists showing them.
    private func apply(_ rt: ScheduleRealtime?, to stops: [String]) {
        let now = Foundation.Date()
        guard let rt else {
            for s in stops {
                let n = rtFailures[s] ?? 0
                rtFailures[s] = n + 1
                rtDue[s] = now.addingTimeInterval(TimeInterval(1 << min(n, 3)))
            }
            return
        }
        rtStamp += 1
        var per: [String: [ScheduleRealtime.Update]] = Dictionary(uniqueKeysWithValues: stops.map { ($0, []) })
        for u in rt.updates { per[u.stopId]?.append(u) }
        for (s, list) in per {
            rtFailures[s] = nil
            rtDue[s] = now.addingTimeInterval(slow ? Self.slowSeconds : Self.refreshSeconds)
            if let held = rtByStop[s], held.at > rt.at, now.timeIntervalSince(held.received) <= Self.staleSeconds { continue }
            rtByStop[s] = StopDeltas(at: rt.at, received: now, updates: list)
        }
        // Cancellations come whole with every response: the newest wins
        if rt.at >= rtCancelledAt { rtCancelled = rt.cancelled; rtCancelledAt = rt.at; rtCancelledReceived = now }
        let changed = Set(stops)
        for w in watchers.values where w.stops.contains(where: changed.contains) { w.continuation.yield() }
    }

    private func currentRealtime(_ stops: [String], maxAge: TimeInterval = keepSeconds) -> ScheduleRealtime {
        let now = Foundation.Date()
        var rt = ScheduleRealtime()
        if now.timeIntervalSince(rtCancelledReceived) <= maxAge { rt.cancelled = rtCancelled }
        for s in stops {
            guard let e = rtByStop[s], now.timeIntervalSince(e.received) <= maxAge else { continue }
            for u in e.updates {
                rt.updates.append(u)
                rt.byTripStop["\(u.trip.tripId)|\(u.stopId)", default: []].append(u)
            }
        }
        return rt
    }

    /// Pull to refresh: asks for the newest data for these stops now, and waits for it.
    func fetchFresh(_ stops: [String], fresh: Bool = true) async {
        let all = (data?.realtimeStops(stops) ?? stops).sorted()
        await withTaskGroup(of: ([String], ScheduleRealtime?).self) { group in
            for start in stride(from: 0, to: all.count, by: 60) {
                let chunk = Array(all[start..<min(start + 60, all.count)])
                group.addTask { (chunk, await ScheduleFiles.fetchRealtime(chunk, fresh: fresh)) }
            }
            for await (chunk, rt) in group { apply(rt, to: chunk) }
        }
    }

    // MARK: Settings

    func storageInfo() -> (bytes: Int, builtAt: Foundation.Date?) {
        loadFromDisk()
        return (bytes, builtAt.flatMap { APIDate.parse($0) })
    }

    /// Deletes everything stored and downloads the current version again.
    func reset() async {
        // A check that is running would write into the folder being deleted and leave nothing behind: let it end first
        while checking { try? await Task.sleep(for: .milliseconds(200)) }
        try? FileManager.default.removeItem(at: dir)
        UserDefaults.standard.removeObject(forKey: rejectedKey)
        data = nil; book = nil; bytes = 0; builtAt = nil
        loaded = true
        lastCheck = nil
        await refreshIfNeeded(force: true)
    }
}

/// The first to come goes on
private actor OnceFlag {
    private var taken = false
    func take() -> Bool { defer { taken = true }; return !taken }
}
