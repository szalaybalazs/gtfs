//
//  ScheduleRoutes.swift
//  timetable
//
//  A line's directions and one trip's calls from the offline schedule, with the rules of the server's `route.directions` and
//  `trip` resolvers (server/src/resolvers.ts, common/directions.ts). Names and positions come from the caller (the stops
//  snapshot has them). Nothing of the app's views here: app/parity/routes compares it with the resolvers on macOS.
//

import Foundation

struct StopPlace { let name: String; let stationId: String?; let lat: Double; let lon: Double }

struct ScheduleDirection {
    let directionId: Int
    let headsign: String
    /// Every destination in this direction, the main ones first
    let headsigns: [String]
    let stops: [String]
}

struct ScheduleCall {
    let stopId: String
    /// 1-based, as in BKK's feed (trains and Volán may number theirs otherwise)
    let sequence: Int
    var arrival: TimeInterval
    var departure: TimeInterval
    var arrivalDelay: Int?
    var departureDelay: Int?
    var realtime = false
}

struct ScheduleTrip {
    let serviceDate: String
    let headsign: String?
    let route: LineRef?
    var calls: [ScheduleCall]
}

extension ScheduleEngine {
    // MARK: A line

    /// The directions of a line (at most two); empty when the schedule doesn't have it.
    static func directions(_ data: ScheduleData, book: RouteBook, routeId: String, now: Date = Date(), place: (String) -> StopPlace?) -> [ScheduleDirection] {
        let routes = book.routeVariants(routeId).compactMap { data.routeById[$0] }
        guard !routes.isEmpty else { return [] }
        routes.forEach { $0.ensureTrips() }
        return routes.contains { data.liveRoutes.contains($0.routeId) } ? cityDirections(data, routes, now: now) : runDirections(data, routes, place: place)
    }

    /// One way a direction's trips go (a headsign and its stops): how many do on each of the coming days and in all, the first trip's id
    private struct Way { let headsign: String?; let stops: [String]; var days: [Int]; var trips: Int; var first: String }
    /// The days looked at, from the service day under way
    private static let wayDays = 7

    private static func before(_ a: String, _ b: String) -> Bool { a.utf8.lexicographicallyPrecedes(b.utf8) }

    /// The way a direction is shown: to where most trips go, the way most of those go, on this service day (the next one that has any, when it has none), so a
    /// diversion takes over on the day it does and goes with it. Or a longer one to the same place that calls at all of its stops,
    /// when it runs on two of the coming days at least: rush-hour extensions count, one night's doesn't. As shared's `usualWay`.
    private static func usualWay(_ ways: [Way]) -> Way {
        let day = (0..<wayDays).first { k in ways.contains { $0.days[k] > 0 } }
        func count(_ w: Way) -> Int { day.map { w.days[$0] } ?? w.trips }
        // First where most of them go, then how (H5 to Szentendre is split over nine lists of platforms)
        var to: [String?: Int] = [:]
        for w in ways { to[w.headsign, default: 0] += count(w) }
        let most = to.values.max() ?? 0, there = ways.filter { to[$0.headsign] == most }
        let main = there.dropFirst().reduce(there[0]) { a, b in
            count(a) != count(b) ? (count(b) > count(a) ? b : a)
                : a.stops.count != b.stops.count ? (b.stops.count > a.stops.count ? b : a) : before(b.first, a.first) ? b : a
        }
        func covers(_ w: Way) -> Bool {
            var k = 0
            for s in w.stops where k < main.stops.count && s == main.stops[k] { k += 1 }
            return k == main.stops.count
        }
        return ways.filter { w in
            w.headsign == main.headsign && w.stops.count > main.stops.count && (day == nil || w.days.filter { $0 > 0 }.count > 1) && covers(w)
        }.reduce(main) { a, b in
            a.stops.count != b.stops.count ? (b.stops.count > a.stops.count ? b : a) : before(b.first, a.first) ? b : a
        }
    }

    /// BKK and the HÉV: the variant that runs today (no service today: the one with the most trips), each direction with the
    /// headsign and the stops of its usual way (`usualWay`).
    private static func cityDirections(_ data: ScheduleData, _ routes: [ScheduleRoute], now: Date) -> [ScheduleDirection] {
        let today = ServiceTime.localDay(now)
        func most(_ count: (ScheduleRoute) -> Int) -> ScheduleRoute? {
            var best: (route: ScheduleRoute, n: Int)?
            for r in routes { let n = count(r); if n > best?.n ?? 0 { best = (r, n) } }
            return best?.route
        }
        guard let route = most({ r in r.tripService.reduce(0) { $0 + (data.calendar.runs(Int($1), on: today) ? 1 : 0) } }) ?? most({ $0.tripService.count }) else { return [] }
        let ids = route.tripIds()
        // Trips after midnight still belong to the day before
        let from = ServiceTime.localDay(now.addingTimeInterval(-3 * 3600))
        struct Group { let key: String; let direction: Int; let headsign: String?; var trips = 0 }
        struct WayKey: Hashable { let headsign: String?; let stops: [String] }
        var groups: [Group] = []
        var ways: [String: [WayKey: Way]] = [:]
        for (i, p) in route.patterns.enumerated() {
            let trips = route.byPattern[i]
            guard !trips.isEmpty else { continue }
            let headsign = route.string(p.headsign)
            // Trips without a direction are told apart by headsign
            let key = p.direction >= 0 ? "\(p.direction)" : "h:\(headsign ?? "")"
            let k = groups.firstIndex { $0.key == key && $0.headsign == headsign } ?? {
                groups.append(Group(key: key, direction: p.direction, headsign: headsign))
                return groups.count - 1
            }()
            groups[k].trips += trips.count
            let stops = p.stops.map { data.stops[Int($0)] }
            let first = trips.lazy.map { ids[Int($0)] }.min(by: before) ?? ""
            let id = WayKey(headsign: headsign, stops: stops)
            var w = ways[key]?[id] ?? Way(headsign: headsign, stops: stops, days: Array(repeating: 0, count: wayDays), trips: 0, first: first)
            if before(first, w.first) { w.first = first }
            w.trips += trips.count
            for t in trips { for d in 0..<wayDays where data.calendar.runs(Int(route.tripService[Int(t)]), on: from + d) { w.days[d] += 1 } }
            ways[key, default: [:]][id] = w
        }
        // Equals in the order the server's queries give them (direction, headsign), or the page would change when its answer comes
        let order = groups.sorted { a, b in
            if a.trips != b.trips { return a.trips > b.trips }
            if a.direction != b.direction { return a.direction < b.direction }
            return before(a.headsign ?? "", b.headsign ?? "")
        }
        var seen = Set<String>()
        let picked = order.filter { seen.insert($0.key).inserted }.prefix(2)
        return picked.enumerated().map { i, g in
            var named = Set<String>()
            let headsigns = order.filter { $0.key == g.key }.compactMap { cleanHeadsign($0.headsign) }.filter { !$0.isEmpty && named.insert($0).inserted }
            let way = usualWay(Array(ways[g.key]!.values))
            return ScheduleDirection(directionId: g.direction >= 0 ? g.direction : i, headsign: cleanHeadsign(way.headsign) ?? "", headsigns: headsigns, stops: way.stops)
        }
    }

    private struct Run { let key: String; let headsign: String?; let trips: Int; let stops: [(id: String, name: String, lat: Double, lon: Double)] }

    /// Trains and Volán: the runs have no direction, so each is placed by the order of the stops it shares with the others
    /// (common/directions.ts), and a direction is headed by the farthest ends its runs have.
    private static func runDirections(_ data: ScheduleData, _ routes: [ScheduleRoute], place: (String) -> StopPlace?) -> [ScheduleDirection] {
        var runs: [(first: String, run: Run)] = []
        for route in routes {
            let ids = route.tripIds()
            for (i, p) in route.patterns.enumerated() where !route.byPattern[i].isEmpty && p.stops.count > 1 {
                let stops = p.stops.map { n -> (id: String, name: String, lat: Double, lon: Double) in
                    let id = data.stops[Int(n)], at = place(id)
                    return (id, at?.name ?? id, at?.lat ?? 0, at?.lon ?? 0)
                }
                // In the order the server meets them: by trip id
                let first = route.byPattern[i].lazy.map { ids[Int($0)] }.min { $0.utf8.lexicographicallyPrecedes($1.utf8) } ?? ""
                runs.append((first, Run(key: stops.map(\.id).joined(separator: "|"), headsign: cleanHeadsign(route.string(p.headsign)), trips: route.byPattern[i].count, stops: stops)))
            }
        }
        let all = runs.sorted { $0.first.utf8.lexicographicallyPrecedes($1.first.utf8) }.map(\.run)
        guard var longest = all.first else { return [] }
        for r in all where r.stops.count > longest.stops.count { longest = r }
        let way = placed(all, reference: longest)

        func along(_ s: (id: String, name: String, lat: Double, lon: Double)) -> Int {
            var at = 0, least = Double.infinity
            for (i, q) in longest.stops.enumerated() {
                let x = (q.lon - s.lon) * 0.68, y = q.lat - s.lat, d = x * x + y * y
                if d < least { least = d; at = i }
            }
            return at
        }
        return [0, 1].compactMap { direction in
            let mine = all.filter { way[$0.key] == direction }
            guard var trip = mine.first else { return nil }
            for r in mine where r.stops.count > trip.stops.count { trip = r }
            var heads: [(name: String, n: Int, reach: Int)] = []
            for r in mine {
                guard let h = r.headsign, !h.isEmpty else { continue }
                if let k = heads.firstIndex(where: { $0.name == h }) { heads[k].n += r.trips }
                else { heads.append((h, r.trips, along(r.stops[r.stops.count - 1]) * (direction == 0 ? 1 : -1))) }
            }
            let sorted = heads.enumerated().sorted { a, b in
                if a.element.reach != b.element.reach { return a.element.reach > b.element.reach }
                return a.element.n != b.element.n ? a.element.n > b.element.n : a.offset < b.offset
            }.map(\.element.name)
            return ScheduleDirection(directionId: direction, headsign: sorted.prefix(3).joined(separator: " / "), headsigns: sorted, stops: trip.stops.map(\.id))
        }
    }

    /// Stop list -> 0 (the reference's way) or 1
    private static func placed(_ runs: [Run], reference: Run) -> [String: Int] {
        var patterns: [(run: Run, names: [String], order: [String: Int])] = [], seen = Set<String>()
        for r in runs where seen.insert(r.key).inserted {
            var names: [String] = [], order: [String: Int] = [:]
            for (i, s) in r.stops.enumerated() where order[s.name] == nil { order[s.name] = i; names.append(s.name) }
            patterns.append((r, names, order))
        }
        var dir = [Int?](repeating: nil, count: patterns.count), best: [(at: Int, sure: Int)] = []
        let start = patterns.firstIndex { $0.run.key == reference.key }!
        dir[start] = 0
        var queue = [start]
        while true {
            while !queue.isEmpty {
                let q = queue.removeFirst()
                for p in patterns.indices where dir[p] == nil {
                    // > 0: the shared stops come in the same order, < 0: the other way round
                    var sign = 0, before: Int?
                    for name in patterns[p].names {
                        guard let at = patterns[q].order[name] else { continue }
                        if let before { sign += (at - before).signum() }
                        before = at
                    }
                    let s = sign * (dir[q] == 0 ? 1 : -1)
                    if let k = best.firstIndex(where: { $0.at == p }) { if abs(s) > abs(best[k].sure) { best[k].sure = s } }
                    else if s != 0 { best.append((p, s)) }
                }
            }
            var next: (at: Int, sure: Int)?
            for b in best where dir[b.at] == nil && (next == nil || abs(b.sure) > abs(next!.sure)) { next = b }
            guard let next else { break }
            dir[next.at] = next.sure > 0 ? 0 : 1
            queue.append(next.at)
        }
        func heading(_ r: Run) -> (Double, Double) { ((r.stops.last!.lon - r.stops[0].lon) * 0.68, r.stops.last!.lat - r.stops[0].lat) }
        let (rx, ry) = heading(reference)
        var out: [String: Int] = [:]
        for (p, pattern) in patterns.enumerated() {
            let (x, y) = heading(pattern.run)
            out[pattern.run.key] = dir[p] ?? (x * rx + y * ry >= 0 ? 0 : 1)
        }
        return out
    }

    // MARK: A trip

    /// A trip on a service day, with the real times known for its stops; nil when the schedule doesn't have it or it doesn't run
    /// that day. `routeId`, `stopId`: the line it was listed under and a stop it calls at, to find it without reading every line.
    static func trip(_ data: ScheduleData, book: RouteBook, rt: ScheduleRealtime, tripId: String, serviceDate: String, routeId: String?, stopId: String?) -> ScheduleTrip? {
        guard let day = ServiceTime.dayNumber(serviceDate) else { return nil }
        var candidates = routeId.map { book.routeVariants($0).compactMap { data.routeById[$0] } } ?? []
        // (the feed may say a vehicle runs as another line than the one it is scheduled on)
        if let n = stopId.flatMap({ data.stopNumber[$0] }) { candidates += data.atStop[n].map(\.route) }
        if candidates.isEmpty { candidates = data.routes }
        var tried = Set<String>()
        for route in candidates where tried.insert(route.routeId).inserted && route.hasTrip(tripId) {
            route.ensureTrips()
            guard let t = route.tripIds().firstIndex(of: tripId), t < route.tripPattern.count, data.calendar.runs(Int(route.tripService[t]), on: day) else { return nil }
            let p = route.patterns[Int(route.tripPattern[t])], prof = Int(route.tripProfile[t])
            guard prof < route.dep.count, route.dep[prof].count == p.stops.count else { return nil }
            let base = ServiceTime.base(day) + Double(route.tripStart[t])
            let calls = p.stops.enumerated().map { i, n in
                ScheduleCall(stopId: data.stops[Int(n)], sequence: i + 1, arrival: base + Double(route.arr[prof][i]), departure: base + Double(route.dep[prof][i]))
            }
            return ScheduleTrip(serviceDate: serviceDate, headsign: cleanHeadsign(route.string(p.headsign)), route: book.meta[route.routeId],
                                calls: live(calls, rt, tripId: tripId, date: serviceDate.replacingOccurrences(of: "-", with: "")))
        }
        return nil
    }

    /// The real times of a trip's stops. A delay known at one stop carries on to the next ones until the feed says otherwise (what
    /// GTFS realtime means by it); the stops before the first known one keep the timetable's times.
    private static func live(_ calls: [ScheduleCall], _ rt: ScheduleRealtime, tripId: String, date: String) -> [ScheduleCall] {
        guard !rt.byTripStop.isEmpty else { return calls }
        var out = calls, carried: Int?
        let twice = Dictionary(grouping: calls, by: \.stopId).filter { $0.value.count > 1 }
        for i in out.indices {
            let stop = out[i].stopId
            let u = rt.byTripStop["\(tripId)|\(stop)"]?.first {
                ($0.trip.startDate == nil || $0.trip.startDate == date) && (twice[stop] == nil || $0.seq == nil || $0.seq == i + 1)
            }
            if let u, u.arrivalTime != nil || u.departureTime != nil || u.arrivalDelay != nil || u.departureDelay != nil {
                let arrival = withRealtime(out[i].arrival, u.arrivalDelay, u.arrivalTime), departure = withRealtime(out[i].departure, u.departureDelay, u.departureTime)
                out[i].arrival = arrival.at; out[i].arrivalDelay = arrival.delay
                out[i].departure = departure.at; out[i].departureDelay = departure.delay
                out[i].realtime = true
                carried = departure.delay ?? arrival.delay
            } else if let carried {
                out[i].arrival += Double(carried); out[i].arrivalDelay = carried
                out[i].departure += Double(carried); out[i].departureDelay = carried
                out[i].realtime = true
            }
        }
        return out
    }
}
