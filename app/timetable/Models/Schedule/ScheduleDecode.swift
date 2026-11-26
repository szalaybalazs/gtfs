//
//  ScheduleDecode.swift
//  timetable
//
//  Decoder for the offline schedule shards (server/docs/schedule-format.md, format 1). Same structure as the web's
//  web/src/lib/schedule/decode.ts: patterns are decoded up front (they build the stop index), a route's profiles,
//  trips and trip ids the first time a lookup needs them.
//

import Foundation

enum ScheduleFormat {
    static let version = 1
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
    let direction: Int
    let wheelchair: Int
    let bikes: Int
    /// String number (0 = none) of the trip headsign.
    let headsign: Int
    let stops: [Int32]
    /// pickup*4 + dropoff per stop.
    let flags: [UInt8]
    let stopHeadsigns: [Int32]
}

final class ScheduleRoute {
    let routeId: String
    let strings: [String]
    let patterns: [SchedulePattern]
    private var raw: (tr: ScheduleReader, dw: ScheduleReader, pr: ScheduleReader, t: ScheduleReader, id: ScheduleReader)?

    /// Per profile: arrival / departure offset (s from the trip start) at each stop position.
    private(set) var arr: [[Int32]] = []
    private(set) var dep: [[Int32]] = []
    private(set) var tripPattern: [Int32] = []
    private(set) var tripProfile: [Int32] = []
    private(set) var tripService: [Int32] = []
    private(set) var tripStart: [Int32] = []
    /// Per pattern, the trips using it.
    private(set) var byPattern: [[Int32]] = []
    private var tripsDecoded = false
    private var ids: [String]?
    private var idSet: Set<String>?

    init(routeId: String, strings: [String], patterns: [SchedulePattern],
         raw: (ScheduleReader, ScheduleReader, ScheduleReader, ScheduleReader, ScheduleReader)) {
        self.routeId = routeId
        self.strings = strings
        self.patterns = patterns
        self.raw = raw
    }

    /// String number n (1-based), nil for 0.
    func string(_ n: Int) -> String? { n > 0 && n <= strings.count ? strings[n - 1] : nil }

    func ensureTrips() {
        guard !tripsDecoded, var r = raw else { return }
        tripsDecoded = true
        do {
            let nProfiles = try r.pr.u()
            for _ in 0..<nProfiles {
                let n = try r.pr.u()
                var travel: [Int] = []
                for _ in 0..<max(0, n - 1) { travel.append(try r.tr.u()) }
                var a = [Int32](repeating: 0, count: n), d = [Int32](repeating: 0, count: n)
                for k in 0..<n {
                    let dwell = Int32(try r.dw.u())
                    // departure(0) = start, arrival(0) = start - dwell[0]; arrival(i) = departure(i-1) + travel[i-1]
                    if k == 0 { d[0] = 0; a[0] = -dwell } else {
                        a[k] = d[k - 1] + Int32(travel[k - 1])
                        d[k] = a[k] + dwell
                    }
                }
                arr.append(a); dep.append(d)
            }
            let count = try r.t.u()
            var per = [[Int32]](repeating: [], count: patterns.count)
            tripPattern.reserveCapacity(count); tripProfile.reserveCapacity(count)
            tripService.reserveCapacity(count); tripStart.reserveCapacity(count)
            for i in 0..<count {
                let p = try r.t.u()
                tripPattern.append(Int32(p))
                tripProfile.append(Int32(try r.t.u()))
                tripService.append(Int32(try r.t.u()))
                tripStart.append(Int32(try r.t.u()))
                if p < per.count { per[p].append(Int32(i)) }
            }
            byPattern = per
        } catch {
            arr = []; dep = []; tripPattern = []; tripProfile = []; tripService = []; tripStart = []
            byPattern = [[Int32]](repeating: [], count: patterns.count)
        }
        raw = (r.tr, r.dw, r.pr, r.t, r.id)
    }

    /// Trip ids in trip order (front-coded in the shard).
    func tripIds() -> [String] {
        if let ids { return ids }
        var out: [String] = []
        if var r = raw?.id {
            var prev: [UInt16] = []   // the shared length is in UTF-16 code units, as the publisher counts
            while !r.done {
                guard let k = try? r.u(), let s = try? r.str() else { break }
                prev = Array(prev.prefix(k)) + Array(s.utf16)
                out.append(String(decoding: prev, as: UTF16.self))
            }
        }
        ids = out
        return out
    }

    func hasTrip(_ id: String) -> Bool {
        if idSet == nil { idSet = Set(tripIds()) }
        return idSet!.contains(id)
    }
}

enum ScheduleDecoder {
    static func decodeShard(_ data: Data) throws -> [ScheduleRoute] {
        var r = ScheduleReader([UInt8](data))
        let format = try r.u()
        guard format == ScheduleFormat.version else { throw ScheduleError(message: "unsupported shard format \(format)") }
        let count = try r.u()
        var routes: [ScheduleRoute] = []
        for _ in 0..<count {
            let routeId = try r.str()
            var s = try r.section(); var p = try r.section()
            let tr = try r.section(), dw = try r.section(), pr = try r.section(), t = try r.section(), id = try r.section()
            var strings: [String] = []
            while !s.done { strings.append(try s.str()) }
            var patterns: [SchedulePattern] = []
            let np = try p.u()
            for _ in 0..<np {
                let dwc = try p.u(), bikes = try p.u(), head = try p.u(), n = try p.u()
                var stops = [Int32](), flags = [UInt8](), hs = [Int32]()
                stops.reserveCapacity(n); flags.reserveCapacity(n); hs.reserveCapacity(n)
                for _ in 0..<n {
                    stops.append(Int32(try p.u()))
                    flags.append(UInt8(truncatingIfNeeded: try p.u()))
                    hs.append(Int32(try p.u()))
                }
                patterns.append(SchedulePattern(direction: dwc / 4, wheelchair: dwc % 4, bikes: bikes, headsign: head,
                                                stops: stops, flags: flags, stopHeadsigns: hs))
            }
            routes.append(ScheduleRoute(routeId: routeId, strings: strings, patterns: patterns, raw: (tr, dw, pr, t, id)))
        }
        return routes
    }
}

/// Calendar file: service number -> mask of service days.
struct ScheduleCalendar: Decodable {
    let base: Int
    let masks: [String]
    let services: [Int]

    /// Whether there are still dates for a request from this day on (days since 1970-01-01).
    func covers(day: Int) -> Bool {
        // Bits of a hex mask: 4 per digit after the first, plus those of the first
        let days = masks.reduce(0) { n, m in
            max(n, (m.count - 1) * 4 + (m.first?.hexDigitValue.map { Int.bitWidth - $0.leadingZeroBitCount } ?? 0))
        }
        return day < base + days
    }

    /// Whether service `svc` runs on `day` (days since 1970-01-01).
    func runs(_ svc: Int, on day: Int) -> Bool {
        guard svc >= 0, svc < services.count else { return false }
        let m = services[svc]
        guard m >= 0, m < masks.count else { return false }
        let hex = masks[m].utf8
        let k = day - base
        guard k >= 0 else { return false }
        let nibbleFromEnd = k >> 2
        guard nibbleFromEnd < hex.count else { return false }
        let c = hex[hex.index(hex.endIndex, offsetBy: -1 - nibbleFromEnd)]
        let v: UInt8 = c >= 97 ? c - 87 : c >= 65 ? c - 55 : c - 48
        return (v >> UInt8(k & 3)) & 1 == 1
    }
}
