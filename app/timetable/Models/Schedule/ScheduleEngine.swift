//
//  ScheduleEngine.swift
//  timetable
//
//  Departures from the offline schedule with the same semantics as the server's `departures` resolver
//  (server/src/resolvers.ts) and the shared engine (shared/src/schedule/engine.ts), then the /realtime deltas on top.
//

import Foundation

// MARK: - Time: GTFS times count from "noon minus 12 h" of the service day, in Budapest time

enum ServiceTime {
    private static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeFormat.budapest
        return c
    }()
    private static let utc: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }()

    /// Budapest calendar date of an instant, as a day number (days since 1970-01-01).
    static func localDay(_ date: Date) -> Int {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return dayNumber(c.year!, c.month!, c.day!)
    }

    static func dayNumber(_ y: Int, _ m: Int, _ d: Int) -> Int {
        let date = utc.date(from: DateComponents(year: y, month: m, day: d))!
        return Int((date.timeIntervalSince1970 / 86_400).rounded())
    }

    /// "YYYYMMDD" or "YYYY-MM-DD" -> day number.
    static func dayNumber(_ s: String) -> Int? {
        let digits = s.filter(\.isNumber)
        guard digits.count == 8, let v = Int(digits) else { return nil }
        return dayNumber(v / 10000, v / 100 % 100, v % 100)
    }

    static func ymd(_ day: Int) -> (Int, Int, Int) {
        let c = utc.dateComponents([.year, .month, .day], from: Date(timeIntervalSince1970: Double(day) * 86_400))
        return (c.year!, c.month!, c.day!)
    }

    /// "YYYY-MM-DD"
    static func isoDate(_ day: Int) -> String {
        let (y, m, d) = ymd(day)
        return String(format: "%04d-%02d-%02d", y, m, d)
    }

    /// The instant GTFS time 00:00:00 of a service day refers to.
    static func base(_ day: Int) -> TimeInterval {
        let (y, m, d) = ymd(day)
        let noon = calendar.date(from: DateComponents(year: y, month: m, day: d, hour: 12))!
        return noon.timeIntervalSince1970 - 12 * 3600
    }
}

// MARK: - Schedule data

struct ScheduleOccurrence { let route: ScheduleRoute; let pattern: Int; let pos: Int }

/// Stop number -> every (route, pattern, position) it appears at. Kept as flat arrays over the distinct stop lists (a train a
/// route makes many patterns with the same stops); a stop's list is made when it is first asked for.
final class ScheduleStopIndex {
    private var made: [Int32: [ScheduleOccurrence]] = [:]
    private let routes: [ScheduleRoute]
    /// Per stop: where its (stop list, position) pairs are
    private let stopOff: [Int]
    private let calls: [(seq: Int32, pos: Int32)]
    /// Per stop list: where its (route, pattern) pairs are
    private let seqOff: [Int]
    private let users: [(route: Int32, pattern: Int32)]

    init(_ t: ScheduleTables) {
        routes = t.routes
        func offsets(_ counts: [Int]) -> [Int] { counts.reduce(into: [0]) { $0.append($0.last! + $1) } }
        var perStop = [Int](repeating: 0, count: t.stops.count), perSeq = [Int](repeating: 0, count: t.seqs.count)
        for list in t.seqs { for s in list { perStop[Int(s)] += 1 } }
        for p in t.patterns { perSeq[Int(p.seq)] += 1 }
        stopOff = offsets(perStop)
        seqOff = offsets(perSeq)
        var calls = [(seq: Int32, pos: Int32)](repeating: (0, 0), count: stopOff.last!)
        var fill = stopOff
        for (q, list) in t.seqs.enumerated() {
            for (k, s) in list.enumerated() {
                calls[fill[Int(s)]] = (Int32(q), Int32(k))
                fill[Int(s)] += 1
            }
        }
        var users = [(route: Int32, pattern: Int32)](repeating: (0, 0), count: seqOff.last!)
        fill = seqOff
        for p in t.patterns {
            users[fill[Int(p.seq)]] = (p.route, p.pattern)
            fill[Int(p.seq)] += 1
        }
        self.calls = calls
        self.users = users
    }

    subscript(stop: Int32) -> [ScheduleOccurrence] {
        if let list = made[stop] { return list }
        let s = Int(stop)
        guard s >= 0, s + 1 < stopOff.count else { return [] }
        var list: [ScheduleOccurrence] = []
        for c in calls[stopOff[s]..<stopOff[s + 1]] {
            for u in users[seqOff[Int(c.seq)]..<seqOff[Int(c.seq) + 1]] {
                list.append(ScheduleOccurrence(route: routes[Int(u.route)], pattern: Int(u.pattern), pos: Int(c.pos)))
            }
        }
        made[stop] = list
        return list
    }
}

final class ScheduleData {
    let version: String
    let builtAt: String?
    let stops: [String]
    let stopNumber: [String: Int32]
    /// Per stop number: whether every departure from it is in the schedule (not so for Volán stops away from Budapest)
    let covered: [Bool]
    /// Per stop number: whether /realtime knows the stop (BKK's and the HÉV's)
    let realtime: [Bool]
    /// Per stop number: the first day (days since 1970-01-01) its schedule no longer reaches
    let stopEnd: [Int]
    let calendar: ScheduleCalendar
    let routes: [ScheduleRoute]
    let routeById: [String: ScheduleRoute]
    /// Raw ids of the routes /realtime can name
    let liveRoutes: Set<String>
    let atStop: ScheduleStopIndex
    /// How many service days back a trip can still be on its way (1: yesterday's trips after midnight; trains go further)
    let lookBackDays: Int

    /// One schedule from the tables the packs of a version were decoded into.
    init(version: String, builtAt: String?, tables t: ScheduleTables) {
        self.version = version
        self.builtAt = builtAt
        stops = t.stops
        stopNumber = t.stopNumber
        covered = t.covered
        realtime = t.realtime
        stopEnd = t.stopEnd
        calendar = ScheduleCalendar(t.masks)
        routes = t.routes
        routeById = Dictionary(t.routes.map { ($0.routeId, $0) }, uniquingKeysWith: { $1 })
        liveRoutes = t.liveRoutes
        atStop = ScheduleStopIndex(t)
        lookBackDays = max(1, t.maxSeconds / 86_400)
    }

    /// The requested stops the schedule answers by itself for a request at this moment: it has every departure from them (see
    /// `covered`), and its calendar reaches as far as the request can look (the trains' calendar is cut where BKK's feed ends,
    /// while the API knows further). The others need the API.
    func covers(_ stopIds: [String], at: Date) -> [String] {
        let day = ServiceTime.localDay(at.addingTimeInterval(ScheduleEngine.lookAheadHours * 3600))
        return stopIds.filter { s in stopNumber[s].map { covered[Int($0)] && day < stopEnd[Int($0)] } ?? false }
    }

    /// Of these stops, the ones /realtime has anything for (it only knows BKK's feed).
    func realtimeStops(_ stopIds: some Sequence<String>) -> [String] {
        stopIds.filter { s in stopNumber[s].map { realtime[Int($0)] } ?? false }
    }
}

// MARK: - Routes: canonical ids and variants (the resolver's variantIndex)

struct RouteBook {
    /// Raw route id -> public route (canonical id, name, colour, type), from the packs' route rows.
    let meta: [String: LineRef]
    private var variants: [String: [String]] = [:]

    init(meta: [String: LineRef], scheduleRouteIds: [String]) {
        self.meta = meta
        for id in scheduleRouteIds { variants[meta[id]?.routeId ?? id, default: []].append(id) }
        for k in variants.keys {
            variants[k]!.sort { $0.compare($1, options: .numeric) == .orderedAscending }
        }
    }

    func canonical(_ id: String) -> String { meta[id]?.routeId ?? id }
    func routeVariants(_ id: String) -> [String] { variants[canonical(id)] ?? [id] }

    /// Every variant of these lines.
    func expand(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.flatMap(routeVariants).filter { seen.insert($0).inserted }
    }

    func known(_ id: String) -> Bool { meta[id] != nil }
}

// MARK: - Realtime deltas (GET /realtime, server/src/realtimeHandler.ts)

struct ScheduleRealtime {
    struct TripInfo: Codable { let tripId: String; let startDate: String?; let routeId: String?; let lastSeq: Int?; let lastStopId: String? }
    struct Update: Codable {
        let trip: TripInfo
        let stopId: String
        let seq: Int?
        let arrivalDelay: Int?
        let departureDelay: Int?
        let arrivalTime: Int?
        let departureTime: Int?
        let skipped: Bool
    }
    var updates: [Update] = []
    var byTripStop: [String: [Update]] = [:]
    var cancelled: [String: [String?]] = [:]
    /// When the server fetched the feed (unix s)
    var at = 0

    static let empty = ScheduleRealtime()

    init() {}

    /// Parses the compact JSON response; nil when it is not a v1 document or has no data
    /// (`at: null`: the server has no fresh feed, which says nothing about delays).
    init?(json data: Data) {
        guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], (root["v"] as? Int) == 1,
              let at = (root["at"] as? NSNumber)?.intValue else { return nil }
        self.at = at
        func str(_ x: Any?) -> String? { x as? String }
        func int(_ x: Any?) -> Int? { (x as? NSNumber)?.intValue }
        let trips: [TripInfo] = (root["trips"] as? [[Any]] ?? []).map { t in
            TripInfo(tripId: str(t.first) ?? "", startDate: t.count > 1 ? str(t[1]) : nil, routeId: t.count > 2 ? str(t[2]) : nil,
                     lastSeq: t.count > 3 ? int(t[3]) : nil, lastStopId: t.count > 4 ? str(t[4]) : nil)
        }
        for u in root["u"] as? [[Any]] ?? [] {
            guard u.count >= 8, let ti = int(u[0]), ti >= 0, ti < trips.count, let stop = str(u[1]) else { continue }
            let up = Update(trip: trips[ti], stopId: stop, seq: int(u[2]), arrivalDelay: int(u[3]), departureDelay: int(u[4]),
                            arrivalTime: int(u[5]), departureTime: int(u[6]), skipped: int(u[7]) == 1)
            updates.append(up)
            byTripStop["\(up.trip.tripId)|\(stop)", default: []].append(up)
        }
        for c in root["c"] as? [[Any]] ?? [] {
            guard let id = str(c.first) else { continue }
            cancelled[id, default: []].append(c.count > 1 ? str(c[1]) : nil)
        }
    }
}

// MARK: - Departures

enum ScheduleEngine {
    private static let frontDoor = try! NSRegularExpression(pattern: "\\s*\\[Elsőajtós\\]", options: [.caseInsensitive])

    static func hasFrontDoor(_ s: String?) -> Bool {
        guard let s else { return false }
        return frontDoor.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    static func cleanHeadsign(_ h: String?) -> String? {
        guard let h, !h.isEmpty else { return h }
        return frontDoor.stringByReplacingMatches(in: h, range: NSRange(h.startIndex..., in: h), withTemplate: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private struct Row {
        let tripId: String
        let date: String
        let stopId: String
        let routeId: String
        let tripHeadsign: String?
        let stopHeadsign: String?
        let pickup: Int
        let terminates: Bool
        let wheelchair: Int
        let bikes: Int
        let arrival: (at: TimeInterval, delay: Int?)
        let departure: (at: TimeInterval, delay: Int?)
        let realtime: Bool
        /// Which call (1-based stop position) when the trip calls here twice, else 0
        var call = 0
    }

    static func withRealtime(_ scheduled: TimeInterval, _ delay: Int?, _ time: Int?) -> (at: TimeInterval, delay: Int?) {
        if let time { return (Double(time), Int((Double(time) - scheduled).rounded())) }
        return (scheduled + Double(delay ?? 0), delay)
    }

    /// How far `atLeast` looks for departures (as in the resolver and the shared engine)
    static let lookAheadHours = 36.0

    /// A service day as a request sees it: the trips of the day that can be in the request's window leave between `lo` and `hi` (s)
    private typealias Window = (day: Int, date: String, compact: String, base: TimeInterval, lo: Int, hi: Int)

    /// The first of a[from ..< to] (sorted) that is at least `value`; `to` when none is
    private static func lowerBound(_ a: [Int32], _ from: Int, _ to: Int, _ value: Int) -> Int {
        var from = from, to = to
        while from < to {
            let mid = (from + to) >> 1
            if Int(a[mid]) < value { from = mid + 1 } else { to = mid }
        }
        return from
    }

    /// Departures from the stops the schedule has (see `ScheduleData.covers`). When fewer than `atLeast` are within `hours`,
    /// the next ones further ahead.
    static func departures(_ data: ScheduleData, book: RouteBook, rt: ScheduleRealtime, request r: DeparturesRequest,
                           now: Date = Date(), stopName: (String) -> String?) -> [Departure] {
        let limit = min(max(1, r.limit), r.perLine != nil ? 400 : 200)
        let hours = min(max(1, r.hours ?? 3), 6)
        let fill = min(r.atLeast ?? 0, limit, 20)
        let rows = within(data, book: book, rt: rt, request: r, now: now, limit: limit, hours: Double(hours), stopName: stopName)
        return rows.count < fill
            ? within(data, book: book, rt: rt, request: r, now: now, limit: fill, hours: lookAheadHours, stopName: stopName) : rows
    }

    /// "Last departure" shows when it is at most this far away
    private static let lastSoon: TimeInterval = 2 * 3600

    /// When the last departure of the day leaves (of these lines, or of any at these stops), if that is soon; nil otherwise. The
    /// day ends at 3:00; service that goes on through the night within 90 minutes has no last one.
    static func lastDeparture(_ data: ScheduleData, book: RouteBook, rt: ScheduleRealtime, stopIds: [String], routeIds: [String]?,
                              now: Date = Date()) -> Date? {
        func look(from: Date?, hours: Double, firstOnly: Bool = false) -> [Row] {
            rowsWithin(data, book: book, rt: rt, request: DeparturesRequest(stopIds: stopIds, routeIds: routeIds, limit: 1, after: from),
                       now: now, hours: hours, stopName: { _ in nil }, firstOnly: firstOnly)
        }
        // Only the times are needed: nothing to name or format. With more than 1000 the 1000th counts as the last
        let soon = look(from: nil, hours: lastSoon / 3600).map(\.departure.at).sorted()
        guard let last = soon.prefix(1000).last.map(Date.init(timeIntervalSince1970:)), last > now else { return nil }
        let dayEnd = ServiceTime.base(ServiceTime.localDay(now.addingTimeInterval(-3 * 3600)) + 1) + 3 * 3600
        let until = max(dayEnd, last.timeIntervalSince1970 + 90 * 60)
        // From a minute after the last one (the window starts a minute before `after`)
        let from = last.timeIntervalSince1970 + 120
        guard until > from else { return last }
        // Anything later at all: the first one found settles it
        return look(from: Date(timeIntervalSince1970: from), hours: (until - from) / 3600, firstOnly: true).isEmpty ? last : nil
    }

    /// Every call in the window, in no order; with `firstOnly` just the first one found (is there any?)
    private static func rowsWithin(_ data: ScheduleData, book: RouteBook, rt: ScheduleRealtime, request r: DeparturesRequest,
                                   now: Date, hours: Double, stopName: (String) -> String?, firstOnly: Bool = false) -> [Row] {
        let stopIds = Array(r.stopIds.prefix(60))
        let routeSet: Set<String>? = (r.routeIds?.isEmpty ?? true) ? nil : Set(book.expand(Array(r.routeIds!.prefix(60))))
        guard !stopIds.isEmpty else { return [] }
        let start = (r.after ?? now).timeIntervalSince1970
        let from = start - 60, to = start + hours * 3600
        let fromDay = ServiceTime.localDay(Date(timeIntervalSince1970: from))
        // Service days that can have departures in the window: from as far back as the longest trip runs, to the day of `to`
        let windows = (fromDay - data.lookBackDays ... ServiceTime.localDay(Date(timeIntervalSince1970: to))).map { day -> Window in
            let base = ServiceTime.base(day)
            let date = ServiceTime.isoDate(day)
            return (day, date, date.replacingOccurrences(of: "-", with: ""), base,
                    // From 90 min before: a vehicle running that late is still to come (rows that have left are cut below)
                    Int((from - 5400 - base).rounded(.down)), Int((to + 300 - base).rounded(.up)))
        }

        var rows: [Row] = []
        var scheduledTrips = Set<String>()
        // The windows a run of trips can have departures in (filled again for each run)
        var on: [Window] = []
        for stopId in stopIds {
            guard let n = data.stopNumber[stopId] else { continue }
            for o in data.atStop[n] {
                let route = o.route, p = route.patterns[o.pattern], pos = o.pos
                let last = pos == p.stops.count - 1
                if last && !r.arrivals { continue }
                route.ensureTrips()
                guard o.pattern < route.patternRuns.count, pos < route.maxDep.count else { continue }
                let ids = route.tripIds()
                // A trip leaves here between its start and this long after it
                let slack = Int(route.maxDep[pos])
                var twiceKnown: Bool?
                for run in route.patternRuns[o.pattern] {
                    let first = Int(route.runFirst[run]), end = Int(route.runFirst[run + 1])
                    if first == end { continue }
                    // The days some trip of the run can be here in (its trips are sorted by start) and its service runs on: mostly none,
                    // so nothing is cleared or pushed for most runs
                    let service = Int(route.tripService[first]), earliest = Int(route.tripStart[first]), latest = Int(route.tripStart[end - 1]) + slack
                    if !on.isEmpty { on.removeAll(keepingCapacity: true) }
                    for w in windows where latest >= w.lo && earliest <= w.hi && data.calendar.runs(service, on: w.day) { on.append(w) }
                    if on.isEmpty { continue }
                    // Only the trips that start in time for one of them: a later day looks at earlier times
                    for t in lowerBound(route.tripStart, first, end, on[on.count - 1].lo - slack)..<end {
                        if Int(route.tripStart[t]) > on[0].hi { break }
                        let prof = Int(route.tripProfile[t])
                        guard prof < route.dep.count, pos < route.dep[prof].count, t < ids.count else { continue }
                        let depSec = Int(route.tripStart[t] + route.dep[prof][pos])
                        for w in on {
                            if depSec < w.lo || depSec > w.hi { continue }
                            let tripId = ids[t]
                            if let c = rt.cancelled[tripId], c.contains(where: { $0 == nil || $0 == w.compact }) { continue }
                            // A trip that calls at the stop twice: the update's stop sequence (1-based, consecutive in BKK's feed) says which call
                            let twice = twiceKnown ?? (p.stops.firstIndex(of: n) != p.stops.lastIndex(of: n))
                            twiceKnown = twice
                            let u = rt.byTripStop.isEmpty ? nil : rt.byTripStop["\(tripId)|\(stopId)"]?.first {
                                ($0.trip.startDate == nil || $0.trip.startDate == w.compact) && (!twice || $0.seq == nil || $0.seq == pos + 1)
                            }
                            if u?.skipped == true { continue }
                            scheduledTrips.insert(tripId)
                            let arrSec = Int(route.tripStart[t] + route.arr[prof][pos])
                            let arrival = withRealtime(w.base + Double(arrSec), u?.arrivalDelay, u?.arrivalTime)
                            let departure = withRealtime(w.base + Double(depSec), u?.departureDelay, u?.departureTime)
                            if departure.at < from || departure.at > to { continue }
                            // The line the feed says the vehicle runs as replaces the scheduled one
                            var routeId = route.routeId
                            if let live = u?.trip.routeId, live != routeId, book.known(live) { routeId = live }
                            if let routeSet, !routeSet.contains(routeId) { continue }
                            let rtFlag = u.map { $0.arrivalTime != nil || $0.departureTime != nil || $0.arrivalDelay != nil || $0.departureDelay != nil } ?? false
                            rows.append(Row(tripId: tripId, date: w.date, stopId: stopId, routeId: routeId,
                                            tripHeadsign: route.string(p.headsign), stopHeadsign: route.string(Int(p.stopHeadsigns[pos])),
                                            pickup: Int(p.flags[pos] >> 2), terminates: last, wheelchair: p.wheelchair, bikes: p.bikes,
                                            arrival: arrival, departure: departure, realtime: rtFlag, call: twice ? pos + 1 : 0))
                            if firstOnly { return rows }
                        }
                    }
                }
            }
        }

        // Trips only the realtime feed knows
        for u in rt.updates where stopIds.contains(u.stopId) && !u.skipped && (u.departureTime != nil || u.arrivalTime != nil) {
            guard let routeId = u.trip.routeId, book.known(routeId) else { continue }
            if let routeSet, !routeSet.contains(routeId) { continue }
            let tripId = u.trip.tripId
            if scheduledTrips.contains(tripId) || isScheduled(data, book: book, tripId: tripId, routeId: routeId, stopId: u.stopId) { continue }
            let terminates = u.seq != nil && u.seq == u.trip.lastSeq
            if terminates && !r.arrivals { continue }
            let dep = Double(u.departureTime ?? u.arrivalTime!), arr = Double(u.arrivalTime ?? u.departureTime!)
            if dep < from || dep > to { continue }
            let date = u.trip.startDate.flatMap(ServiceTime.dayNumber).map(ServiceTime.isoDate)
                ?? ServiceTime.isoDate(ServiceTime.localDay(Date(timeIntervalSince1970: dep)))
            rows.append(Row(tripId: tripId, date: date, stopId: u.stopId, routeId: routeId,
                            tripHeadsign: u.trip.lastStopId.flatMap(stopName), stopHeadsign: nil, pickup: 0, terminates: terminates,
                            wheelchair: 0, bikes: 0, arrival: (arr, u.arrivalDelay), departure: (dep, u.departureDelay), realtime: true))
            if firstOnly { return rows }
        }
        return rows
    }

    private static func within(_ data: ScheduleData, book: RouteBook, rt: ScheduleRealtime, request r: DeparturesRequest,
                               now: Date, limit: Int, hours: Double, stopName: (String) -> String?) -> [Departure] {
        let perLine = r.perLine.map { min(max(1, $0), 10) }
        var rows = rowsWithin(data, book: book, rt: rt, request: r, now: now, hours: hours, stopName: stopName)
        rows.sort { $0.departure.at != $1.departure.at ? $0.departure.at < $1.departure.at : $0.tripId < $1.tripId }
        var seen: [String: Int] = [:]
        var out: [Departure] = []
        for row in rows {
            if out.count >= limit { break }
            if let perLine {
                let key = "\(book.canonical(row.routeId))|\(cleanHeadsign(row.tripHeadsign) ?? "")"
                let n = (seen[key] ?? 0) + 1
                seen[key] = n
                if n > perLine { continue }
            }
            out.append(Departure(
                tripId: row.tripId, serviceDate: row.date, stopId: row.stopId, headsign: cleanHeadsign(row.tripHeadsign),
                arrival: Date(timeIntervalSince1970: row.arrival.at), departure: Date(timeIntervalSince1970: row.departure.at),
                arrivalDelay: row.arrival.delay, departureDelay: row.departure.delay, realtime: row.realtime,
                wheelchairAccessible: row.wheelchair == 1, bikesAllowed: row.bikes == 1,
                frontDoor: hasFrontDoor(row.stopHeadsign) || hasFrontDoor(row.tripHeadsign),
                onRequest: row.pickup == 2 || row.pickup == 3, terminates: row.terminates,
                route: book.meta[row.routeId], call: row.call
            ))
        }
        return out
    }

    /// Whether the schedule has this trip at all (then a realtime row for it is not a live-only trip).
    private static func isScheduled(_ data: ScheduleData, book: RouteBook, tripId: String, routeId: String, stopId: String) -> Bool {
        var candidates: [ScheduleRoute] = ([routeId] + book.routeVariants(routeId)).compactMap { data.routeById[$0] }
        if let n = data.stopNumber[stopId] { candidates += data.atStop[n].map(\.route) }
        return candidates.contains { $0.hasTrip(tripId) }
    }
}

// MARK: - Timetable

struct ScheduleTimetableEntry {
    let tripId: String
    let serviceDate: String
    let departure: Date
    let headsign: String?
    let accessible: Bool
}

extension ScheduleEngine {
    /// Scheduled calls of a line (all its variants) at a stop on these service days, by time: what the resolver's
    /// `timetable` lists, without realtime.
    static func timetable(_ data: ScheduleData, book: RouteBook, stopId: String, routeId: String, days: [Int]) -> [ScheduleTimetableEntry] {
        guard let n = data.stopNumber[stopId] else { return [] }
        let ids = Set(book.routeVariants(routeId))
        var out: [ScheduleTimetableEntry] = []
        let calls = data.atStop[n].filter { ids.contains($0.route.routeId) }
        // Trips that end here don't depart: left out, unless nothing else comes
        let leaving = calls.filter { $0.pos < $0.route.patterns[$0.pattern].stops.count - 1 }
        for o in leaving.isEmpty ? calls : leaving {
            let route = o.route, p = route.patterns[o.pattern], pos = o.pos
            route.ensureTrips()
            guard o.pattern < route.byPattern.count else { continue }
            let tripIds = route.tripIds()
            let headsign = cleanHeadsign(route.string(Int(p.stopHeadsigns[pos])) ?? route.string(p.headsign))
            for t32 in route.byPattern[o.pattern] {
                let t = Int(t32)
                let prof = Int(route.tripProfile[t])
                guard prof < route.dep.count, pos < route.dep[prof].count, t < tripIds.count else { continue }
                let seconds = Int(route.tripStart[t] + route.dep[prof][pos])
                for day in days where data.calendar.runs(Int(route.tripService[t]), on: day) {
                    out.append(ScheduleTimetableEntry(
                        tripId: tripIds[t], serviceDate: ServiceTime.isoDate(day),
                        departure: Date(timeIntervalSince1970: ServiceTime.base(day) + Double(seconds)),
                        headsign: headsign, accessible: p.wheelchair == 1))
                }
            }
        }
        return out.sorted { $0.departure != $1.departure ? $0.departure < $1.departure : $0.tripId < $1.tripId }
    }
}
