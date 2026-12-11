//
//  ScheduleStore.swift
//  timetable
//
//  The offline schedule (server/docs/schedule-format.md), kept in Application Support/schedule.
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
import OSLog

private struct ScheduleManifest: Codable {
    struct Ref: Codable { let key: String }
    struct Shard: Codable { let key: String; let bytes: Int }
    let format: Int
    let version: String
    let builtAt: String
    let stops: Ref
    let calendar: Ref
    let stations: Ref
    let routes: Ref
    /// Line shapes for the map (absent in manifests published before it)
    let lines: Ref?
    /// The same for Volán buses: big, so loaded only when the map draws them
    let regionalLines: Ref?
    let shards: [String: Shard]

    var files: [String] { [stops.key, calendar.key, routes.key, stations.key] + (lines.map { [$0.key] } ?? []) + shards.keys.sorted().map { shards[$0]!.key } }
}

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
    private var lastCheck: Foundation.Date?
    private var checking = false
    private(set) var bytes = 0
    private(set) var builtAt: String?

    private let dir = ScheduleStore.directory
    private let session: URLSession
    /// Short limits: a stalled /realtime request is dropped and retried
    private let realtimeSession = ScheduleStore.shortSession(5)
    private let freshSession = ScheduleStore.shortSession(8)
    private static let log = Logger(subsystem: "BudapestGONE", category: "realtime")

    private nonisolated static func shortSession(_ seconds: TimeInterval) -> URLSession {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = seconds
        config.timeoutIntervalForResource = seconds
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }

    private nonisolated static var directory: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("schedule", isDirectory: true)
    }

    /// The stops snapshot of the stored version (StopsSnapshotStore reads it at launch, before this store has loaded).
    nonisolated static func storedStations() -> (data: Data, key: String)? {
        guard let md = try? Data(contentsOf: directory.appendingPathComponent("manifest.json")),
              let m = try? JSONDecoder().decode(ScheduleManifest.self, from: md),
              let d = try? Data(contentsOf: directory.appendingPathComponent(m.stations.key.replacingOccurrences(of: "/", with: "_"))) else { return nil }
        return (d, m.stations.key)
    }

    /// The stored line shapes (GeoJSON); nil while there is no stored schedule that has them.
    nonisolated static func storedLines() -> Data? {
        guard let md = try? Data(contentsOf: directory.appendingPathComponent("manifest.json")),
              let key = (try? JSONDecoder().decode(ScheduleManifest.self, from: md))?.lines?.key else { return nil }
        return try? Data(contentsOf: directory.appendingPathComponent(key.replacingOccurrences(of: "/", with: "_")))
    }

    /// Volán's line shapes (GeoJSON): downloaded when first drawn (~240 KB) and kept until the schedule has other ones. Offline,
    /// the copy kept from before.
    func regionalLines() async -> Data? {
        let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("regional-lines.geojson")
        let kept = try? Data(contentsOf: file)
        guard let md = try? Data(contentsOf: manifestURL),
              let key = (try? JSONDecoder().decode(ScheduleManifest.self, from: md))?.regionalLines?.key else { return kept }
        let keptKey = "schedule.regional"
        if let kept, UserDefaults.standard.string(forKey: keptKey) == key { return kept }
        guard let (d, r) = try? await session.data(from: Self.origin.appendingPathComponent(key)),
              (r as? HTTPURLResponse)?.statusCode == 200, r.mimeType != "text/html" else { return kept }
        let plain = Self.plain(d, isShard: false)
        if (try? plain.write(to: file, options: .atomic)) != nil { UserDefaults.standard.set(key, forKey: keptKey) }
        return plain
    }

    init() {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 20
        // Content-addressed files never change; the manifest is small and cached for 30 s by CloudFront
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: config)
    }

    /// Where /schedule and /realtime live: the API's origin. A `scheduleURL` user default overrides it (development).
    nonisolated static var origin: URL {
        if let s = UserDefaults.standard.string(forKey: "scheduleURL"), let u = URL(string: s) { return u }
        var c = URLComponents(url: Network.apiURL, resolvingAgainstBaseURL: false)!
        c.path = ""; c.query = nil
        return c.url!
    }

    private func fileURL(_ key: String) -> URL { dir.appendingPathComponent(key.replacingOccurrences(of: "/", with: "_")) }
    private var manifestURL: URL { dir.appendingPathComponent("manifest.json") }
    /// "version tries": a version that failed to decode is downloaded anew, and given up on after `maxTries`
    private let rejectedKey = "schedule.rejected"
    private let maxTries = 3

    // MARK: Loading

    private func build(_ m: ScheduleManifest, _ files: [String: Data]) throws -> (ScheduleData, RouteBook) {
        guard let stopsData = files[m.stops.key], let calData = files[m.calendar.key], let routesData = files[m.routes.key] else {
            throw ScheduleError(message: "missing file")
        }
        let stops = try JSONDecoder().decode([String].self, from: stopsData)
        let calendar = try JSONDecoder().decode(ScheduleCalendar.self, from: calData)
        let meta = try RouteBook.meta(routeTable: routesData)
        var routes: [ScheduleRoute] = []
        // In a fixed order: the planner's ties depend on it
        for (_, s) in m.shards.sorted(by: { $0.key.compare($1.key, options: .numeric) == .orderedAscending }) {
            guard let d = files[s.key] else { throw ScheduleError(message: "missing shard") }
            routes += try ScheduleDecoder.decodeShard(d)
        }
        let data = ScheduleData(version: m.version, builtAt: m.builtAt, stops: stops, calendar: calendar, routes: routes)
        return (data, RouteBook(meta: meta, scheduleRouteIds: routes.map(\.routeId)))
    }

    private func loadFromDisk() {
        guard !loaded else { return }
        loaded = true
        guard let md = try? Data(contentsOf: manifestURL),
              let m = try? JSONDecoder().decode(ScheduleManifest.self, from: md), m.format == ScheduleFormat.version else { return }
        // Only what the engine reads: the stops snapshot and line shapes are read by their users
        var files: [String: Data] = [:]
        for key in [m.stops.key, m.calendar.key, m.routes.key] + m.shards.values.map(\.key) {
            guard let d = try? Data(contentsOf: fileURL(key)) else { return }   // incomplete: the check downloads it again
            files[key] = d
        }
        let sizes = m.files.map { try? fileURL($0).resourceValues(forKeys: [.fileSizeKey]).fileSize }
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
        guard let (md, resp) = try? await session.data(from: Self.origin.appendingPathComponent("schedule/manifest.json")),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let m = try? JSONDecoder().decode(ScheduleManifest.self, from: md) else { return }   // offline: keep what we have
        let rejected = (UserDefaults.standard.string(forKey: rejectedKey) ?? "").split(separator: " ")
        let tries = rejected.first.map(String.init) == m.version ? Int(rejected.last ?? "") ?? 0 : 0
        guard m.format == ScheduleFormat.version, m.version != data?.version, tries < maxTries else { return }
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var files: [String: Data] = [:]
            var fresh: [String] = []
            var missing: [String] = []
            for key in m.files {
                if tries == 0, let d = try? Data(contentsOf: fileURL(key)) { files[key] = d } else { missing.append(key) }
            }
            // Six at a time
            try await withThrowingTaskGroup(of: (String, Data).self) { group in
                var waiting = missing.makeIterator()
                func add() {
                    guard let key = waiting.next() else { return }
                    group.addTask { [session] in
                        let (d, r) = try await session.data(from: Self.origin.appendingPathComponent(key))
                        // (An HTML page with status 200 is the web app answering for a missing file)
                        guard (r as? HTTPURLResponse)?.statusCode == 200, r.mimeType != "text/html" else { throw URLError(.badServerResponse) }
                        return (key, Self.plain(d, isShard: key.contains("/s/")))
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
            for key in fresh { try files[key]!.write(to: fileURL(key), options: .atomic) }
            try md.write(to: manifestURL, options: .atomic)   // the switch
            let keep = Set(m.files.map { fileURL($0).lastPathComponent } + ["manifest.json"])
            for f in (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? [] where !keep.contains(f) {
                try? FileManager.default.removeItem(at: dir.appendingPathComponent(f))
            }
            (data, book) = (next.0, next.1)
            bytes = files.values.reduce(0) { $0 + $1.count }
            builtAt = m.builtAt
        } catch {
            // retried at the next check
        }
    }

    /// The files are served with `Content-Encoding: br`, which URLSession undoes. Should a response come through still
    /// compressed (an intermediary dropping the header), decompress it here.
    nonisolated static func plain(_ d: Data, isShard: Bool) -> Data {
        // A shard starts with its format byte, the others are JSON; whether they parse is checked when they are built
        let looksPlain = isShard ? d.first == UInt8(ScheduleFormat.version) : (d.first == UInt8(ascii: "{") || d.first == UInt8(ascii: "["))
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

    /// The schedule's lines (BKK and HÉV, one per public line); empty while there is no stored schedule.
    func lines() -> [LineRef] {
        loadFromDisk()
        guard let book else { return [] }
        var byId: [String: LineRef] = [:]
        for r in book.meta.values { byId[r.routeId] = r }
        return Array(byId.values)
    }

    // MARK: Departures

    /// A trip's stops, BKK vias (stop headsign before "►") and scheduled departures (s from its service day's start);
    /// nil when the schedule isn't loaded or doesn't know the trip
    func tripVia(_ tripId: String, routeId: String?) -> ScheduleVia? {
        loadFromDisk()
        guard let data else { return nil }
        // The line's own variants first: a search through every route decodes all their trip ids
        let likely = routeId.flatMap { id in book.map { $0.routeVariants(id).compactMap { data.routeById[$0] } } } ?? []
        for route in [likely, data.routes].joined() {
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
    /// has, and the stops it doesn't have (other operators: the caller asks the API for those and merges them in).
    /// Nil when the API must answer everything (no schedule yet, or no stop of the request in it).
    /// Never waits for /realtime: the deltas at hand apply, and `watch` says when there are newer ones. A failing
    /// /realtime never sends the request to the API.
    func departures(_ r: DeparturesRequest) async -> DeparturesViewModel.OfflinePart? {
        loadFromDisk()
        // A calendar that has run out would answer "no departures": the API answers instead (small hours: the day before)
        guard let data, let book,
              data.calendar.covers(day: ServiceTime.localDay((r.after ?? Foundation.Date()).addingTimeInterval(-4 * 3600))) else { return nil }
        let covered = data.covers(r.stopIds)
        guard !covered.isEmpty else { return nil }
        // Pull to refresh: wait for a fresh answer for these stops
        if FreshRequest.on { await fetchFresh(covered) }
        var req = r
        req.stopIds = covered
        // A live-only trip's destination is named from the stops snapshot
        let names = await StopsSnapshotStore.shared.stopNames()
        let local = ScheduleEngine.departures(data, book: book, rt: currentRealtime(covered), request: req) { names[$0] }
        return DeparturesViewModel.OfflinePart(departures: local, otherStopIds: r.stopIds.filter { !covered.contains($0) })
    }

    /// The day's last departure of these lines (any when nil) from these stops, when it leaves within two hours; nil also when
    /// other operators' stops are among them (the schedule can't tell what comes later there).
    func lastDeparture(stopIds: [String], routeIds: [String]?) -> Foundation.Date? {
        loadFromDisk()
        guard let data, let book, !stopIds.isEmpty, data.covers(stopIds).count == stopIds.count,
              data.calendar.covers(day: ServiceTime.localDay(Foundation.Date().addingTimeInterval(20 * 3600))) else { return nil }
        return ScheduleEngine.lastDeparture(data, book: book, rt: currentRealtime(stopIds), stopIds: stopIds, routeIds: routeIds)
    }

    /// One line's scheduled calls at a stop on these service days; nil when the schedule can't answer (the API then).
    func timetable(stopId: String, routeId: String, days: [Int]) -> [ScheduleTimetableEntry]? {
        loadFromDisk()
        // The calendar must reach the day asked for (the middle one: its neighbours are for trips around midnight)
        guard let data, let book, !days.isEmpty, data.calendar.covers(day: days[days.count / 2]),
              data.stopNumber[stopId] != nil else { return nil }
        return ScheduleEngine.timetable(data, book: book, stopId: stopId, routeId: routeId, days: days)
    }

    // MARK: Journey planner

    private var network: PlannerNetwork?

    /// Journeys from the stored schedule, with the delays known for the stops `seen` journeys use (asked for first);
    /// nil while there is no schedule on the device. `time`: leave at, or be there by.
    func journeys(_ q: JourneyQuery, _ time: PlanTime, seen: [Journey] = []) async -> [Journey]? {
        loadFromDisk()
        guard let book, data != nil else { return nil }
        let stops = Set(seen.flatMap(\.rides).flatMap { [$0.from.stopId, $0.to.stopId] }.compactMap { $0 })
        if !stops.isEmpty { await fetchFresh(Array(stops), fresh: FreshRequest.on) }
        let positions = network == nil || network!.data !== data ? await StopsSnapshotStore.shared.plannerStops() : []
        guard let data else { return nil }
        if network == nil || network!.data !== data {
            guard !positions.isEmpty else { return nil }
            network = PlannerNetwork(data: data, stops: positions)
        }
        guard let network, !Task.isCancelled else { return nil }
        let delays = stops.isEmpty ? nil : PlannerDelays(currentRealtime(stops.sorted()), routes: Set(seen.flatMap(\.rides).flatMap { book.routeVariants($0.line.routeId) }))
        switch time {
        case .now: return JourneyPlanner.plan(network, book: book, q, departAt: Foundation.Date(), delays: delays)
        case .leave(let t): return JourneyPlanner.plan(network, book: book, q, departAt: t, delays: delays)
        case .arrive(let t): return JourneyPlanner.plan(network, book: book, q, arriveBy: t)
        }
    }

    struct JourneyNow: Sendable {
        let journey: Journey
        let options: [Int: [Journey.Ride]]
        /// When the newest real times used were sent; nil: none
        let updated: Foundation.Date?
        let stops: Set<String>
    }

    /// These journeys' real times as they are at hand, not searched for again
    func live(_ journeys: [Journey], walkKmh: Double) -> [Journey] {
        let (look, cancelled) = lookup()
        var S = PlannerSettings()
        S.walkKmh = walkKmh
        return journeys.map { JourneyLive.updated($0, settings: S, look, cancelled: cancelled) }
    }

    private func lookup() -> (look: JourneyLive.Lookup, cancelled: (String, String) -> Bool) {
        let now = Foundation.Date(), all = rtCancelled
        let fresh = rtByStop.filter { now.timeIntervalSince($0.value.received) <= Self.staleSeconds }
        return ({ trip, date, stop in fresh[stop]?.updates.first { $0.trip.tripId == trip && ($0.trip.startDate == nil || $0.trip.startDate == date) && !$0.skipped } },
                { trip, date in all[trip]?.contains { $0 == nil || $0 == date } ?? false })
    }

    /// A journey as things stand, from the deltas at hand (watch `stops` to be told of newer ones). Pass the last answer's
    /// journey again: what the feed no longer mentions keeps its last known time.
    func now(_ journey: Journey, walkKmh: Double) -> JourneyNow {
        loadFromDisk()
        let now = Foundation.Date()
        let (look, cancelled) = lookup()
        var S = PlannerSettings()
        S.walkKmh = walkKmh
        let j = JourneyLive.updated(journey, settings: S, look, cancelled: cancelled)
        var stops = Set(j.rides.flatMap { [$0.from.stopId, $0.to.stopId] }.compactMap { $0 }), options: [Int: [Journey.Ride]] = [:]
        if let network, let book, network.data === data { (options, stops) = JourneyLive.options(network, book: book, j, now: now, look, cancelled: cancelled) }
        let at = j.rides.flatMap { [$0.from.stopId, $0.to.stopId] }.compactMap { $0.flatMap { rtByStop[$0] } }.filter { now.timeIntervalSince($0.received) <= Self.staleSeconds }.map(\.at).max()
        return JourneyNow(journey: j, options: options, updated: at.map { Foundation.Date(timeIntervalSince1970: TimeInterval($0)) }, stops: stops)
    }

    private var ridePaths: (key: String, regional: Bool, paths: RidePath)?

    /// The way each ride of a journey takes on the map, by its place in the legs: along the stored line shapes.
    func paths(_ journey: Journey) async -> [Int: [CLLocationCoordinate2D]] {
        let rides = journey.legs.enumerated().compactMap { i, leg in if case .ride(let r) = leg { (i, r) } else { nil } }
        let regional = rides.contains { $0.1.line.routeId.hasPrefix("hkir_V") }
        let key = (try? Data(contentsOf: manifestURL)).flatMap { try? JSONDecoder().decode(ScheduleManifest.self, from: $0) }?.lines?.key ?? ""
        if ridePaths?.key != key || (regional && ridePaths?.regional == false) {
            ridePaths = (key, regional, RidePath([Self.storedLines(), regional ? await regionalLines() : nil]))
        }
        guard let book, let stored = ridePaths?.paths else { return [:] }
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
    private var watchers: [UUID: Watcher] = [:]
    private var rtDue: [String: Foundation.Date] = [:]
    private var rtFailures: [String: Int] = [:]
    private var rtInFlight = Set<String>()
    private var rtRequests: [UUID: (stops: [String], task: Task<Void, Never>)] = [:]
    private var rtTimer: Task<Void, Never>?
    private var pathMonitor: NWPathMonitor?
    private var lastPath: String?

    /// Deltas older than this are dropped (schedule only); younger ones apply while /realtime fails.
    static let staleSeconds: TimeInterval = 90
    private static let refreshSeconds: TimeInterval = 10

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
        return all.filter { data.stopNumber[$0] != nil }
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
                return rtFailures[s] == nil && now.timeIntervalSince(rtByStop[s]?.received ?? .distantPast) > 4
            }.sorted()
            for start in stride(from: 0, to: batch.count, by: 60) {
                let chunk = Array(batch[start..<min(start + 60, batch.count)])
                let id = UUID()
                rtInFlight.formUnion(chunk)
                rtRequests[id] = (chunk, Task {
                    let rt = await self.fetchRealtime(chunk)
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
        var per: [String: [ScheduleRealtime.Update]] = Dictionary(uniqueKeysWithValues: stops.map { ($0, []) })
        for u in rt.updates { per[u.stopId]?.append(u) }
        for (s, list) in per {
            rtFailures[s] = nil
            rtDue[s] = now.addingTimeInterval(Self.refreshSeconds)
            if let held = rtByStop[s], held.at > rt.at, now.timeIntervalSince(held.received) <= Self.staleSeconds { continue }
            rtByStop[s] = StopDeltas(at: rt.at, received: now, updates: list)
        }
        // Cancellations come whole with every response: the newest wins
        if rt.at >= rtCancelledAt { rtCancelled = rt.cancelled; rtCancelledAt = rt.at }
        let changed = Set(stops)
        for w in watchers.values where w.stops.contains(where: changed.contains) { w.continuation.yield() }
    }

    private func currentRealtime(_ stops: [String]) -> ScheduleRealtime {
        let now = Foundation.Date()
        var rt = ScheduleRealtime()
        rt.cancelled = rtCancelled
        for s in stops {
            guard let e = rtByStop[s], now.timeIntervalSince(e.received) <= Self.staleSeconds else { continue }
            for u in e.updates {
                rt.updates.append(u)
                rt.byTripStop["\(u.trip.tripId)|\(u.stopId)", default: []].append(u)
            }
        }
        return rt
    }

    /// Pull to refresh: asks for the newest data for these stops now, and waits for it.
    func fetchFresh(_ stops: [String], fresh: Bool = true) async {
        let all = stops.sorted()
        await withTaskGroup(of: ([String], ScheduleRealtime?).self) { group in
            for start in stride(from: 0, to: all.count, by: 60) {
                let chunk = Array(all[start..<min(start + 60, all.count)])
                group.addTask { (chunk, await self.fetchRealtime(chunk, fresh: fresh)) }
            }
            for await (chunk, rt) in group { apply(rt, to: chunk) }
        }
    }

    /// One /realtime request, logged. Nil when it failed or had no data.
    private nonisolated func fetchRealtime(_ stopIds: [String], fresh: Bool = false) async -> ScheduleRealtime? {
        var c = URLComponents(url: Self.origin.appendingPathComponent("realtime"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "stops", value: stopIds.joined(separator: ","))] + (fresh ? [URLQueryItem(name: "fresh", value: "1")] : [])
        guard let url = c.url else { return nil }
        let start = Foundation.Date()
        var status = 0, failure = ""
        var result: ScheduleRealtime?
        do {
            // A forced answer may wait 5 s for BKK on the server
            let (d, resp) = try await (fresh ? freshSession : realtimeSession).data(from: url)
            status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if status == 200 {
                result = ScheduleRealtime(json: d)
                if result == nil { failure = "no data" }
            }
        } catch {
            failure = "error \((error as NSError).code)"
        }
        let ms = Int(Foundation.Date().timeIntervalSince(start) * 1000)
        let age = result.map { Int(Foundation.Date().timeIntervalSince1970) - $0.at } ?? -1
        Self.log.notice("realtime stops=\(stopIds.count, privacy: .public) ms=\(ms, privacy: .public) status=\(status, privacy: .public) rows=\(result?.updates.count ?? -1, privacy: .public) age=\(age, privacy: .public) fresh=\(fresh, privacy: .public) \(failure, privacy: .public)")
        return result
    }

    // MARK: Settings

    func storageInfo() -> (bytes: Int, builtAt: Foundation.Date?) {
        loadFromDisk()
        return (bytes, builtAt.flatMap { APIDate.parse($0) })
    }

    /// Deletes everything stored and downloads the current version again.
    func reset() async {
        try? FileManager.default.removeItem(at: dir)
        UserDefaults.standard.removeObject(forKey: rejectedKey)
        data = nil; book = nil; bytes = 0; builtAt = nil
        loaded = true
        lastCheck = nil
        await refreshIfNeeded(force: true)
    }
}
