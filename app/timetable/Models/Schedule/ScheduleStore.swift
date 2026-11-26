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

import Foundation
import Compression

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
        for s in m.shards.values {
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
        var files: [String: Data] = [:]
        for key in m.files {
            guard let d = try? Data(contentsOf: fileURL(key)) else { return }   // incomplete: the check downloads it again
            files[key] = d
        }
        guard let built = try? build(m, files) else { return }
        data = built.0
        book = built.1
        bytes = files.values.reduce(0) { $0 + $1.count }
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
            for key in m.files {
                if tries == 0, let d = try? Data(contentsOf: fileURL(key)) { files[key] = d; continue }
                let (d, r) = try await session.data(from: Self.origin.appendingPathComponent(key))
                // (An HTML page with status 200 is the web app answering for a missing file)
                guard (r as? HTTPURLResponse)?.statusCode == 200, r.mimeType != "text/html" else { throw URLError(.badServerResponse) }
                files[key] = Self.plain(d, isShard: key.contains("/s/"))
                fresh.append(key)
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
        let looksPlain = isShard ? d.first == UInt8(ScheduleFormat.version) && (try? ScheduleDecoder.decodeShard(d)) != nil
                                 : (try? JSONSerialization.jsonObject(with: d)) != nil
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

    /// The part of a request the device answers itself: departures from the schedule + realtime deltas for the stops it
    /// has, and the stops it doesn't have (other operators: the caller asks the API for those and merges them in).
    /// Nil when the API must answer everything (no schedule yet, or no stop of the request in it).
    /// Never waits for /realtime: the deltas at hand apply (the last ones while a newer answer is out or /realtime fails,
    /// none once older than 90 s); `pending` finishes when newer ones were asked for, and the caller then asks again with
    /// `ask` false (no new request). A failing /realtime never sends the request to the API.
    /// A trip's stops, BKK vias (stop headsign before "►") and scheduled departures (s from its service day's start);
    /// nil when the schedule isn't loaded or doesn't know the trip
    func tripVia(_ tripId: String, routeId: String?) -> ScheduleVia? {
        loadFromDisk()
        guard let data else { return nil }
        let first = routeId.flatMap { data.routeById[$0] }
        for route in (first.map { [$0] } ?? []) + data.routes {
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

    func departures(_ r: DeparturesRequest, ask: Bool = true) async -> DeparturesViewModel.OfflinePart? {
        loadFromDisk()
        // A calendar that has run out would answer "no departures": the API answers instead (small hours: the day before)
        guard let data, let book,
              data.calendar.covers(day: ServiceTime.localDay((r.after ?? Foundation.Date()).addingTimeInterval(-4 * 3600))) else { return nil }
        let covered = data.covers(r.stopIds)
        guard !covered.isEmpty else { return nil }
        // Pull to refresh: wait for a fresh answer for these stops instead of reusing or joining
        if FreshRequest.on { await fetchFresh(covered) }
        let (rt, pending) = realtimeNow(covered, ask: ask && !FreshRequest.on)
        var req = r
        req.stopIds = covered
        // A live-only trip's destination is named from the stops snapshot
        let names = await StopsSnapshotStore.shared.stopNames()
        let local = ScheduleEngine.departures(data, book: book, rt: rt, request: req) { names[$0] }
        return DeparturesViewModel.OfflinePart(departures: local, otherStopIds: r.stopIds.filter { !covered.contains($0) }, pending: pending)
    }

    // MARK: Realtime: one /realtime request shared by every list that needs it

    // A caller within 40 ms of another joins its request, which also refreshes every stop asked for in the last 30 s that is
    // older than 4 s, so lists on their own timers converge on one request per cycle. Deltas younger than 8 s come from
    // memory. Stop lists are sorted and cut into chunks of 60 (the server's limit): the same set gives the same URLs.
    private var rtByStop: [String: (at: Foundation.Date, updates: [ScheduleRealtime.Update])] = [:]
    private var rtCancelled: [String: [String?]] = [:]
    private var rtAsked: [String: Foundation.Date] = [:]
    private var rtPending = Set<String>()
    private var rtBatch: Task<Void, Never>?

    private func rtFresh(_ s: String) -> Bool { rtByStop[s].map { Foundation.Date().timeIntervalSince($0.at) <= 8 } ?? false }

    /// Deltas older than this are dropped (schedule only); younger ones apply while a newer answer is out or /realtime fails.
    static let staleSeconds: TimeInterval = 90
    /// Stops whose request is out (a cold /realtime can take seconds): asking again joins it instead of sending another.
    private var rtInFlight: [String: Task<Void, Never>] = [:]

    /// The deltas at hand for these stops, without waiting, and (when some are older than 8 s and `ask`) the request that
    /// fetches newer ones: shared and batched, joined when already out.
    private func realtimeNow(_ stops: [String], ask: Bool) -> (ScheduleRealtime, Task<Void, Never>?) {
        let now = Foundation.Date()
        var pending: Task<Void, Never>?
        if ask {
            for s in stops { rtAsked[s] = now }
            let stale = stops.filter { !rtFresh($0) }
            if !stale.isEmpty {
                var waits = Set(stale.compactMap { rtInFlight[$0] })
                let out = stale.filter { rtInFlight[$0] == nil }
                if !out.isEmpty {
                    rtPending.formUnion(out)
                    if rtBatch == nil {
                        rtBatch = Task {
                            try? await Task.sleep(nanoseconds: 40_000_000)
                            await self.runRealtimeBatch()
                        }
                    }
                    let batch = rtBatch!
                    waits.insert(batch)
                    for s in out { rtInFlight[s] = batch }
                }
                let all = Array(waits)
                pending = Task { for t in all { await t.value } }
            }
        }
        var rt = ScheduleRealtime()
        rt.cancelled = rtCancelled
        for s in stops {
            guard let e = rtByStop[s], now.timeIntervalSince(e.at) <= Self.staleSeconds else { continue }
            for u in e.updates {
                rt.updates.append(u)
                rt.byTripStop["\(u.trip.tripId)|\(u.stopId)", default: []].append(u)
            }
        }
        return (rt, pending)
    }

    private func runRealtimeBatch() async {
        var stops = rtPending
        rtPending = []
        let me = rtBatch
        rtBatch = nil
        let now = Foundation.Date()
        for (s, t) in rtAsked {
            if now.timeIntervalSince(t) > 30 { rtAsked[s] = nil }
            else if now.timeIntervalSince(rtByStop[s]?.at ?? .distantPast) > 4 { stops.insert(s) }
        }
        let all = stops.sorted()
        if let me { for s in all where rtInFlight[s] == nil { rtInFlight[s] = me } }
        defer { for s in all where rtInFlight[s] == me { rtInFlight[s] = nil } }
        let chunks = stride(from: 0, to: all.count, by: 60).map { Array(all[$0..<min($0 + 60, all.count)]) }
        let results = await withTaskGroup(of: ([String], ScheduleRealtime?).self) { group in
            for chunk in chunks { group.addTask { (chunk, await self.fetchRealtime(chunk)) } }
            var out: [([String], ScheduleRealtime?)] = []
            for await r in group { out.append(r) }
            return out
        }
        let at = Foundation.Date()
        for (chunk, rt) in results {
            guard let rt else { continue }   // a failed chunk keeps its stops' last deltas (used while younger than staleSeconds)
            var per: [String: [ScheduleRealtime.Update]] = Dictionary(uniqueKeysWithValues: chunk.map { ($0, []) })
            for u in rt.updates { per[u.stopId]?.append(u) }
            for (s, list) in per { rtByStop[s] = (at, list) }
            rtCancelled = rt.cancelled   // cancellations come whole with every response
        }
    }

    private func fetchFresh(_ stops: [String]) async {
        let all = stops.sorted()
        let chunks = stride(from: 0, to: all.count, by: 60).map { Array(all[$0..<min($0 + 60, all.count)]) }
        let results = await withTaskGroup(of: ([String], ScheduleRealtime?).self) { group in
            for chunk in chunks { group.addTask { (chunk, await self.fetchRealtime(chunk, fresh: true)) } }
            var out: [([String], ScheduleRealtime?)] = []
            for await r in group { out.append(r) }
            return out
        }
        let at = Foundation.Date()
        for (chunk, rt) in results {
            guard let rt else { continue }
            var per: [String: [ScheduleRealtime.Update]] = Dictionary(uniqueKeysWithValues: chunk.map { ($0, []) })
            for u in rt.updates { per[u.stopId]?.append(u) }
            for (s, list) in per { rtByStop[s] = (at, list) }
            rtCancelled = rt.cancelled
        }
    }

    private nonisolated func fetchRealtime(_ stopIds: [String], fresh: Bool = false) async -> ScheduleRealtime? {
        var c = URLComponents(url: Self.origin.appendingPathComponent("realtime"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "stops", value: stopIds.joined(separator: ","))] + (fresh ? [URLQueryItem(name: "fresh", value: "1")] : [])
        guard let url = c.url, let (d, resp) = try? await session.data(from: url),
              (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return ScheduleRealtime(json: d)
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
