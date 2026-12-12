//
//  ScheduleDecode.swift
//  timetable
//
//  Decoder for the offline schedule's packs (server/docs/schedule-format.md, format 2), the same as
//  shared/src/schedule/decode.ts. A pack numbers its stops, service days and strings from zero; `decodePack` renumbers stops
//  and services into the shared `ScheduleTables` as it reads, so everything after it sees one schedule. Patterns are decoded
//  up front (they build the stop index); a route's profiles, trips and trip ids the first time a lookup needs them.
//

import Foundation

enum ScheduleFormat {
    static let version = 2
}

struct ScheduleError: Error { let message: String }

/// Varint reader over a byte range.
struct ScheduleReader {
    let bytes: [UInt8]
    var pos: Int
    let end: Int

    init(_ bytes: [UInt8], pos: Int = 0, end: Int? = nil) {
        self.bytes = bytes
        self.pos = pos
        self.end = end ?? bytes.count
    }

    var done: Bool { pos >= end }

    mutating func u() throws -> Int {
        var n = 0, shift = 0
        while true {
            guard pos < end, shift < 63 else { throw ScheduleError(message: "truncated varint") }
            let x = bytes[pos]; pos += 1
            n |= Int(x & 0x7f) << shift
            if x < 0x80 { return n }
            shift += 7
        }
    }

    /// Zigzag: 0, 1, 2, 3 … -> 0, -1, 1, -2 …
    mutating func z() throws -> Int {
        let v = try u()
        return v & 1 == 1 ? -((v + 1) / 2) : v / 2
    }

    /// Length-prefixed section as its own reader.
    mutating func section() throws -> ScheduleReader {
        let len = try u()
        guard pos + len <= end else { throw ScheduleError(message: "truncated section") }
        let r = ScheduleReader(bytes, pos: pos, end: pos + len)
        pos += len
        return r
    }

    mutating func str() throws -> String {
        let len = try u()
        guard pos + len <= end else { throw ScheduleError(message: "truncated string") }
        let s = String(decoding: bytes[pos..<(pos + len)], as: UTF8.self)
        pos += len
        return s
    }
}

struct SchedulePattern {
    /// 0 or 1; -1 when the feed gives none (trains)
    let direction: Int
    let wheelchair: Int
    let bikes: Int
    /// String number (0 = none) of the trip headsign.
    let headsign: Int
    /// Stop numbers; patterns with the same stop list share the array.
    let stops: [Int32]
    /// pickup*4 + dropoff per stop.
    let flags: [UInt8]
    let stopHeadsigns: [Int32]
}

final class ScheduleRoute {
    let routeId: String
    /// The strings of the route's pack (shared by its routes)
    let strings: [String]
    let patterns: [SchedulePattern]
    private let profiles: ScheduleReader, trips: ScheduleReader, idBlock: ScheduleReader
    /// What to add to the pack's service numbers
    private let services: Int

    /// Per profile: arrival / departure offset (s from the trip start) at each stop position.
    private(set) var arr: [[Int32]] = []
    private(set) var dep: [[Int32]] = []
    /// Per stop position: the latest any profile leaves it (a trip is there between its start and this long after).
    private(set) var maxDep: [Int32] = []
    private(set) var tripPattern: [Int32] = []
    private(set) var tripProfile: [Int32] = []
    private(set) var tripService: [Int32] = []
    private(set) var tripStart: [Int32] = []
    /// Per pattern, the trips using it (one stretch each: trips come sorted by pattern).
    private(set) var byPattern: [Range<Int32>] = []
    /// Runs: the trips of one pattern and service, sorted by start. Run r is the trips runFirst[r] ..< runFirst[r + 1].
    private(set) var runFirst: [Int32] = []
    /// Per pattern, its runs (one stretch each: runs come sorted by pattern).
    private(set) var patternRuns: [Range<Int>] = []
    private var tripsDecoded = false
    private var ids: [String]?
    private var idSet: Set<String>?

    init(routeId: String, strings: [String], patterns: [SchedulePattern], profiles: ScheduleReader, trips: ScheduleReader, ids: ScheduleReader, services: Int) {
        self.routeId = routeId
        self.strings = strings
        self.patterns = patterns
        self.profiles = profiles
        self.trips = trips
        idBlock = ids
        self.services = services
    }

    /// String number n (1-based), nil for 0.
    func string(_ n: Int) -> String? { n > 0 && n <= strings.count ? strings[n - 1] : nil }

    func ensureTrips() {
        guard !tripsDecoded else { return }
        tripsDecoded = true
        do {
            var P = profiles
            let heads = try (0..<P.u()).map { _ in try P.u() }
            for h in heads {
                // Without dwell times: departure(i) = departure(i-1) + travel[i-1], and the arrivals are the same
                var d = [Int32](repeating: 0, count: h >> 1)
                for k in d.indices.dropFirst() { d[k] = d[k - 1] + Int32(try P.u()) }
                dep.append(d)
                arr.append(d)
            }
            for (p, h) in heads.enumerated() where h & 1 == 1 {
                // departure(0) = start, arrival(0) = start - dwell[0]; arrival(i) = departure(i-1) + travel[i-1], departure(i) = arrival(i) + dwell[i]
                var waited: Int32 = 0
                for k in 0..<(h >> 1) {
                    let dwell = Int32(try P.u())
                    if k == 0 { arr[p][0] = -dwell } else {
                        arr[p][k] = dep[p][k] + waited
                        waited += dwell
                        dep[p][k] += waited
                    }
                }
            }
            maxDep = [Int32](repeating: 0, count: dep.map(\.count).max() ?? 0)
            for d in dep { for k in d.indices where d[k] > maxDep[k] { maxDep[k] = d[k] } }

            var T = trips
            let runs = try (0..<T.u()).map { _ in (pattern: try T.u(), service: try T.u() + services, count: try T.u()) }
            let count = runs.reduce(0) { $0 + $1.count }
            tripPattern.reserveCapacity(count); tripProfile.reserveCapacity(count)
            tripService.reserveCapacity(count); tripStart.reserveCapacity(count)
            var per = [Range<Int32>?](repeating: nil, count: patterns.count), perRuns = [Range<Int>?](repeating: nil, count: patterns.count)
            var runStart = 0
            for (k, run) in runs.enumerated() {
                let from = Int32(tripStart.count)
                runFirst.append(from)
                var start = 0
                for j in 0..<run.count {
                    if j == 0 { runStart += try T.z(); start = runStart } else { start += try T.u() }
                    tripPattern.append(Int32(run.pattern))
                    tripService.append(Int32(run.service))
                    tripStart.append(Int32(start))
                }
                if run.pattern < per.count {
                    per[run.pattern] = (per[run.pattern]?.lowerBound ?? from)..<Int32(tripStart.count)
                    perRuns[run.pattern] = (perRuns[run.pattern]?.lowerBound ?? k)..<(k + 1)
                }
            }
            runFirst.append(Int32(count))
            for _ in 0..<count { tripProfile.append(Int32(try T.u())) }
            byPattern = per.map { $0 ?? 0..<0 }
            patternRuns = perRuns.map { $0 ?? 0..<0 }
        } catch {
            arr = []; dep = []; maxDep = []; tripPattern = []; tripProfile = []; tripService = []; tripStart = []
            byPattern = [Range<Int32>](repeating: 0..<0, count: patterns.count)
            runFirst = []
            patternRuns = [Range<Int>](repeating: 0..<0, count: patterns.count)
        }
    }

    /// Trip ids in trip order.
    func tripIds() -> [String] {
        if let ids { return ids }
        var out: [String] = []
        var r = idBlock
        var prev: [UInt16] = []   // shared lengths are in UTF-16 code units, as the publisher counts
        while !r.done {
            guard let m = try? r.u() else { break }
            if m == 0 {
                guard let k = try? r.u(), let s = try? r.str() else { break }
                prev = Array(prev.prefix(k)) + Array(s.utf16)
            } else {
                // The previous id with its number moved by a step, in as many digits
                let step = (m - 1) & 1 == 1 ? -(m / 2) : (m - 1) / 2
                prev = Self.moved(prev, by: step)
            }
            out.append(String(decoding: prev, as: UTF16.self))
        }
        ids = out
        return out
    }

    /// An id whose number (its last run of ASCII digits, at most 15 of them) is moved by a step, zero-padded to as many digits.
    private static func moved(_ id: [UInt16], by step: Int) -> [UInt16] {
        func digit(_ c: UInt16) -> Bool { c >= 48 && c <= 57 }
        var end = id.count
        while end > 0, !digit(id[end - 1]) { end -= 1 }
        var start = end
        while start > 0, end - start < 15, digit(id[start - 1]) { start -= 1 }
        var n = id[start..<end].reduce(0) { $0 * 10 + Int($1 - 48) } + step
        var out = id
        guard n >= 0 else { return out }
        for i in stride(from: end - 1, through: start, by: -1) {
            out[i] = UInt16(n % 10) + 48
            n /= 10
        }
        return out
    }

    func hasTrip(_ id: String) -> Bool {
        if idSet == nil { idSet = Set(tripIds()) }
        return idSet!.contains(id)
    }
}

/// What the packs of a version add up to (`ScheduleDecoder.decodePack`).
struct ScheduleTables {
    var stops: [String] = []
    var stopNumber: [String: Int32] = [:]
    /// Per stop: whether every departure from it is in the packs (else the API must answer)
    var covered: [Bool] = []
    /// Per stop: whether /realtime knows it
    var realtime: [Bool] = []
    /// Per stop: the first day (days since 1970-01-01) the calendar of a pack serving it no longer reaches
    var stopEnd: [Int] = []
    var masks: [(base: Int, bits: [UInt8])] = []
    var routes: [ScheduleRoute] = []
    /// Every route row: raw id -> the public route (line id, name, colours, type)
    var meta: [String: LineRef] = [:]
    /// Raw ids of the routes /realtime can name (the rows of the packs it knows)
    var liveRoutes = Set<String>()
    /// The distinct stop lists, and for every pattern its route, its number there and which list it has
    var seqs: [[Int32]] = []
    var patterns: [(route: Int32, pattern: Int32, seq: Int32)] = []
    /// The latest scheduled time of any trip, in seconds from its service day's start
    var maxSeconds = 0
}

enum ScheduleDecoder {
    /// Which of these stops a pack has, and whether /realtime knows them, without decoding the rest of it.
    static func stops(_ ids: Set<String>, in data: Data) throws -> (found: Set<String>, realtime: Bool) {
        var r = ScheduleReader([UInt8](data))
        guard try r.u() == ScheduleFormat.version else { throw ScheduleError(message: "unsupported pack format") }
        let realtime = try r.u() & 1 == 1
        _ = try r.u()
        var STOPS = try r.section(), found = Set<String>()
        for _ in 0..<(try STOPS.u()) {
            let id = try STOPS.str()
            if ids.contains(id) { found.insert(id) }
        }
        return (found, realtime)
    }

    /// Adds a pack to the tables. With `only`, just the routes that serve these stops (the widgets' memory is tight): every
    /// other stop is then one nameless stop, and stop lists without a wanted one are empty.
    static func decodePack(_ data: Data, into t: inout ScheduleTables, only: Set<String>? = nil) throws {
        var r = ScheduleReader([UInt8](data))
        let format = try r.u()
        guard format == ScheduleFormat.version else { throw ScheduleError(message: "unsupported pack format \(format)") }
        let realtime = try r.u() & 1 == 1
        t.maxSeconds = max(t.maxSeconds, try r.u())
        var STOPS = try r.section()
        let COVERED = try r.section()
        var CAL = try r.section(), STRINGS = try r.section(), STYLES = try r.section(), SEQS = try r.section()
        var ROUTES = try r.section(), PATTERNS = try r.section()
        let PROFILES = try r.section(), TRIPS = try r.section(), IDS = try r.section()
        func bad(_ what: String) -> ScheduleError { ScheduleError(message: "bad \(what)") }

        // Service days first: a stop is only answered while its pack's calendar lasts
        let base = try CAL.u()
        let services = t.masks.count
        var days = 0
        for _ in 0..<(try CAL.u()) {
            let m = try CAL.section()
            let bits = Array(m.bytes[m.pos..<m.end])
            if let last = bits.last { days = max(days, bits.count * 8 - last.leadingZeroBitCount) }
            t.masks.append((base, bits))
        }
        let end = base + days

        let stopCount = try STOPS.u()
        guard COVERED.end - COVERED.pos >= (stopCount + 7) / 8 else { throw bad("covered") }
        var stop: [Int32] = []
        stop.reserveCapacity(stopCount)
        for i in 0..<stopCount {
            var id = try STOPS.str()
            if let only, !only.contains(id) { id = "" }
            let covered = (COVERED.bytes[COVERED.pos + (i >> 3)] >> UInt8(i & 7)) & 1 == 1
            if let n = t.stopNumber[id] {
                let k = Int(n)
                t.covered[k] = t.covered[k] && covered
                t.realtime[k] = t.realtime[k] || realtime
                t.stopEnd[k] = min(t.stopEnd[k], end)
                stop.append(n)
            } else {
                let n = Int32(t.stops.count)
                t.stopNumber[id] = n
                t.stops.append(id)
                t.covered.append(covered)
                t.realtime.append(realtime)
                t.stopEnd.append(end)
                stop.append(n)
            }
        }

        var strings: [String] = []
        while !STRINGS.done { strings.append(try STRINGS.str()) }
        func string(_ n: Int) -> String? { n > 0 && n <= strings.count ? strings[n - 1] : nil }

        let styles = try (0..<STYLES.u()).map { _ in (name: string(try STYLES.u()), type: string(try STYLES.u()), color: string(try STYLES.u()), textColor: string(try STYLES.u())) }

        let seqBase = t.seqs.count
        var prev = 0, lengths: [Int] = []
        for _ in 0..<(try SEQS.u()) {
            var list: [Int32] = []
            let n = try SEQS.u()
            list.reserveCapacity(n)
            for _ in 0..<n {
                prev += try SEQS.z()
                guard stop.indices.contains(prev) else { throw bad("stop") }
                list.append(stop[prev])
            }
            t.seqs.append(only == nil || list.contains { t.stops[Int($0)] != "" } ? list : [])
            lengths.append(n)
        }

        // Most patterns have no flags or stop headsigns: the same empty array for each length
        var noFlags: [Int: [UInt8]] = [:], noHeadsigns: [Int: [Int32]] = [:]
        var id: [UInt16] = []
        var at = (profiles: PROFILES.pos, trips: TRIPS.pos, ids: IDS.pos)
        for _ in 0..<(try ROUTES.u()) {
            let shared = try ROUTES.u()
            id = Array(id.prefix(shared)) + Array(try ROUTES.str().utf16)
            let routeId = String(decoding: id, as: UTF16.self)
            let line = try ROUTES.u(), style = try ROUTES.u()
            guard styles.indices.contains(style) else { throw bad("style") }
            let s = styles[style]
            t.meta[routeId] = LineRef(routeId: string(line) ?? routeId, shortName: s.name, color: s.color, textColor: s.textColor, type: s.type)
            if realtime { t.liveRoutes.insert(routeId) }
            let patternCount = try ROUTES.u()
            let next = (profiles: at.profiles + (try ROUTES.u()), trips: at.trips + (try ROUTES.u()), ids: at.ids + (try ROUTES.u()))
            guard next.profiles <= PROFILES.end, next.trips <= TRIPS.end, next.ids <= IDS.end else { throw bad("route \(routeId)") }
            guard patternCount > 0 else { continue }
            var patterns: [SchedulePattern] = []
            patterns.reserveCapacity(patternCount)
            for p in 0..<patternCount {
                let seq = seqBase + (try PATTERNS.u())
                guard seq < t.seqs.count else { throw bad("stop list") }
                let stops = t.seqs[seq], n = lengths[seq - seqBase]
                let bits = try PATTERNS.u(), headsign = try PATTERNS.u()
                let flags: [UInt8], stopHeadsigns: [Int32]
                if bits & 64 != 0 { flags = try (0..<n).map { _ in UInt8(truncatingIfNeeded: try PATTERNS.u()) } } else {
                    flags = noFlags[n] ?? [UInt8](repeating: 0, count: n)
                    noFlags[n] = flags
                }
                if bits & 128 != 0 { stopHeadsigns = try (0..<n).map { _ in Int32(try PATTERNS.u()) } } else {
                    stopHeadsigns = noHeadsigns[n] ?? [Int32](repeating: 0, count: n)
                    noHeadsigns[n] = stopHeadsigns
                }
                patterns.append(SchedulePattern(direction: (bits & 3) - 1, wheelchair: (bits >> 2) & 3, bikes: (bits >> 4) & 3, headsign: headsign,
                                                stops: stops, flags: flags, stopHeadsigns: stopHeadsigns))
                t.patterns.append((Int32(t.routes.count), Int32(p), Int32(seq)))
            }
            if only != nil, patterns.allSatisfy(\.stops.isEmpty) {
                t.patterns.removeLast(patternCount)
                at = next
                continue
            }
            t.routes.append(ScheduleRoute(routeId: routeId, strings: strings, patterns: patterns,
                                          profiles: ScheduleReader(r.bytes, pos: at.profiles, end: next.profiles),
                                          trips: ScheduleReader(r.bytes, pos: at.trips, end: next.trips),
                                          ids: ScheduleReader(r.bytes, pos: at.ids, end: next.ids), services: services))
            at = next
        }
    }
}

/// Service days: service number -> the days it runs on, as bits from `base` (bit k of byte k >> 3 = the day base + k).
struct ScheduleCalendar {
    let base: Int
    let masks: [[UInt8]]

    /// The service days of all packs on one base.
    init(_ packs: [(base: Int, bits: [UInt8])]) {
        let base = packs.map(\.base).min() ?? 0
        self.base = base
        masks = packs.map { m in
            let shift = m.base - base
            guard shift > 0, !m.bits.isEmpty else { return m.bits }
            var out = [UInt8](repeating: 0, count: m.bits.count + ((shift + 7) >> 3))
            for k in 0..<(m.bits.count * 8) where (m.bits[k >> 3] >> UInt8(k & 7)) & 1 == 1 { out[(k + shift) >> 3] |= 1 << UInt8((k + shift) & 7) }
            return out
        }
    }

    /// Whether service `svc` runs on `day` (days since 1970-01-01).
    func runs(_ svc: Int, on day: Int) -> Bool {
        let k = day - base
        guard k >= 0, svc >= 0, svc < masks.count, k >> 3 < masks[svc].count else { return false }
        return (masks[svc][k >> 3] >> UInt8(k & 7)) & 1 == 1
    }
}
