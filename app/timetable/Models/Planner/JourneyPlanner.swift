//
//  JourneyPlanner.swift
//  timetable
//
//  A -> B on the device: safe journeys at your own walking pace, "hurry" ones worth walking faster for, and what a missed
//  connection costs. Mirrors shared/src/planner/plan.ts step by step (keep them in step; design: shared/docs/planner.md).
//

import Foundation

struct PlannerSettings: Sendable {
    var walkKmh = 5.0
    var hurryFactor = 1.3
    /// A walk with no known distance (OpenStreetMap's between stops, `JourneyQuery.walks` at the ends) = straight line x this
    var detour = 1.3
    var slackS = 60
    var hurrySlackS = 15
    var maxAccessM = 1500.0
    var maxTransferM = 400.0
    var maxRides = 5
    var fragileMarginS = 180
    var robustMarginS = 300
    var hurryMinGainS = 300
    var hurryGainRatio = 3
    var hurryMaxNeedS = 300
    var maxOptions = 6
    var lessWalkTransferM = 150.0
    var maxDirectWalkS = 2700
    var altLaterS = 900
    var altLaterShare = 0.5
    var alternatives = true
}

/// A journey's end: a stop of the timetable (`stopId`) or any point.
struct JourneyPoint: Hashable, Sendable {
    var stopId: String?
    var name: String?
    var lat: Double
    var lon: Double
}

struct Journey: Hashable, Sendable, Identifiable {
    enum Label: String, Sendable { case fastest, hurry, fewestTransfers = "fewest-transfers", leastWalking = "least-walking", robust, walk }

    /// How a boarding is reached: the time you have against the time your walk takes
    struct Connection: Hashable, Sendable {
        let availableS: Int
        /// `availableS` minus the walk at your pace
        let marginS: Int
        /// Set when it fails at your pace: be at the stop this much sooner, by walking at `hurryKmh`
        let needS: Int
        let hurryKmh: Double
        /// A change with little to spare
        let fragile: Bool
        /// When you arrive if you miss it (nil: not computed, or no way found)
        var ifMissed: Date?
    }

    struct Walk: Hashable, Sendable {
        enum Role: String, Sendable { case access, transfer, egress, direct }
        let role: Role
        let from: JourneyPoint
        let to: JourneyPoint
        let metres: Int
        let seconds: Int
        let start: Date
        let connection: Connection?
    }

    struct Ride: Hashable, Sendable {
        let line: LineRef
        let headsign: String?
        let tripId: String
        let serviceDate: String
        let from: JourneyPoint
        let to: JourneyPoint
        /// Stops passed between boarding and alighting
        let via: [JourneyPoint]
        /// Including the delay
        var departure: Date
        var arrival: Date
        var delay: Int
        var arrivalDelay: Int
        /// The vehicle reports where it is (its delay is known, 0 included)
        var live: Bool
        var cancelled = false
        var scheduledDeparture: Date { departure.addingTimeInterval(-Double(delay)) }
        var scheduledArrival: Date { arrival.addingTimeInterval(-Double(arrivalDelay)) }
        var status: RealtimeStatus { RealtimeStatus(realtime: live, delay: delay) }
        var arrivalStatus: RealtimeStatus { RealtimeStatus(realtime: live, delay: arrivalDelay) }
    }

    enum Leg: Hashable, Sendable { case walk(Walk), ride(Ride) }

    let hurry: Bool
    /// Against the others of its search (none for those found with "Later")
    var labels: [Label]
    /// When to leave the origin, as late as the first vehicle allows
    let departure: Date
    let arrival: Date
    let walkM: Int
    let walkS: Int
    /// Seconds to make up by hurrying
    let effortS: Int
    /// Hurry journeys: seconds gained on the best safe journey
    let gainS: Int?
    let legs: [Leg]

    var rides: [Ride] { legs.compactMap { if case .ride(let r) = $0 { r } else { nil } } }
    /// The vehicles it takes: stays the same while their times change
    var id: String { rides.isEmpty ? "walk" : rides.map { "\($0.tripId)|\($0.serviceDate)|\($0.from.stopId ?? "")" }.joined(separator: ">") }
    var lineKey: String { rides.map(\.line.routeId).joined(separator: ">") }
}

struct JourneyQuery: Sendable {
    var from: JourneyPoint
    var to: JourneyPoint
    var settings = PlannerSettings()
    /// Real walking metres at the ends, where Apple Maps gave them (`WalkRouter`); the others are estimated
    var walks = KnownWalks()
}

/// Walking metres known for a query's ends, by stop id: from `from` to the stop, from the stop to `to`
struct KnownWalks: Sendable {
    var access: [String: Double] = [:]
    var egress: [String: Double] = [:]
    var direct: Double?
}

enum JourneyPlanner {
    private typealias Near = [(stop: Int, metres: Double)]
    private struct Tier { let spm: Double; let walk: Int; let same: Int }
    private struct Conn { let metres: Double; let walkS: Int; let availableS: Int; let marginS: Int; let needS: Int; var ifMissed: Int? }
    private final class Found {
        let rides: [PlannerRide]
        let accStop, egrStop, leave, arr, walkS, walkM, effort, risk: Int
        let egrM: Double
        var conns: [Conn]
        let sigLines, sigStops: String
        var labels: [Journey.Label] = []
        var hurry: Bool { effort > 0 }
        init(rides: [PlannerRide], accStop: Int, egrStop: Int, egrM: Double, leave: Int, arr: Int, conns: [Conn], walkS: Int, walkM: Int,
             effort: Int, risk: Int, sigLines: String, sigStops: String) {
            self.rides = rides; self.accStop = accStop; self.egrStop = egrStop; self.egrM = egrM; self.leave = leave; self.arr = arr
            self.conns = conns; self.walkS = walkS; self.walkM = walkM; self.effort = effort; self.risk = risk
            self.sigLines = sigLines; self.sigStops = sigStops
        }
    }
    /// Searches spent per query on "what if this connection is missed"
    private static let maxMissRuns = 8

    private static func around(_ net: PlannerNetwork, _ p: JourneyPoint, _ radius: Double) -> Near {
        let r = net.near(p.lat, p.lon, radius: radius)
        if !r.isEmpty { return r }
        // Nothing that close: the nearest stop within 6 km and those within 300 m more
        let far = net.near(p.lat, p.lon, radius: 6000)
        let nearest = far.map(\.metres).min() ?? 0
        return far.filter { $0.metres <= nearest + 300 }
    }

    private static func better(_ a: Found, _ b: Found) -> Bool {
        (a.arr, a.effort, a.risk, -a.leave, a.walkS) < (b.arr, b.effort, b.risk, -b.leave, b.walkS)
    }
    private static func dominates(_ a: Found, _ b: Found) -> Bool {
        a.arr <= b.arr && a.rides.count <= b.rides.count && a.walkS <= b.walkS && a.effort <= b.effort && a.risk <= b.risk
            && (a.arr < b.arr || a.rides.count < b.rides.count || a.walkS < b.walkS || a.effort < b.effort || a.risk < b.risk)
    }
    private static func sorted(_ list: [Found]) -> [Found] {
        list.enumerated().sorted { better($0.element, $1.element) || (!better($1.element, $0.element) && $0.offset < $1.offset) }.map(\.element)
    }

    /// Leave at or after `departAt`.
    static func plan(_ net: PlannerNetwork, book: RouteBook, _ q: JourneyQuery, departAt: Date, delays: PlannerDelays? = nil) -> [Journey] {
        let S = q.settings
        let day = ServiceTime.localDay(departAt), base = ServiceTime.base(day)
        let T = Int((departAt.timeIntervalSince1970 - base).rounded(.up))
        let tt = delays == nil ? net.timetable(day: day) : net.buildTimetable(day: day, delays: delays)
        let ws = net.workspace ?? PlannerWorkspace(net.n)
        net.workspace = ws
        let lines = tt.lines, inf = Int(PlannerNetwork.unreachable)
        let spm = S.detour * 3.6 / S.walkKmh, spmH = spm / S.hurryFactor
        func walk(_ d: Double, _ pace: Double) -> Int { Int((d * pace).rounded(.up)) }
        func walk(_ d: Double) -> Int { walk(d, spm) }

        // Distances are "estimate metres" (straight line, or a known walk / detour: PlannerNetwork.fpMetres); x detour = the walk
        func known(_ r: Near, _ w: [String: Double]) -> Near {
            w.isEmpty ? r : r.map { e in
                if let m = w[net.data.stops[e.stop]], m > 0 { (e.stop, m / S.detour) } else { e }
            }
        }
        let acc = known(around(net, q.from, S.maxAccessM), q.walks.access), egr = known(around(net, q.to, S.maxAccessM), q.walks.egress)
        let direct = q.walks.direct.flatMap { $0 > 0 ? $0 / S.detour : nil } ?? PlannerNetwork.metres(q.from.lat, q.from.lon, q.to.lat, q.to.lon)
        var pool: [Found] = []
        if walk(direct) <= S.maxDirectWalkS {
            pool.append(Found(rides: [], accStop: -1, egrStop: -1, egrM: 0, leave: T, arr: T + walk(direct), conns: [], walkS: walk(direct),
                              walkM: Int((direct * S.detour).rounded()), effort: 0, risk: 0, sigLines: "", sigStops: ""))
        }

        func depOf(_ r: PlannerRide) -> Int { lines[r.line].start[r.trip] + Int(lines[r.line].dep[r.trip][r.board]) }
        func arrOf(_ r: PlannerRide) -> Int { lines[r.line].start[r.trip] + Int(lines[r.line].arr[r.trip][r.alight]) }
        func boardStop(_ r: PlannerRide) -> Int { Int(lines[r.line].stops[r.board]) }
        func alightStop(_ r: PlannerRide) -> Int { Int(lines[r.line].stops[r.alight]) }

        func publish(_ j: Found, _ safeBest: Found?) -> Journey {
            func at(_ s: Int) -> Date { Date(timeIntervalSince1970: base + Double(s)) }
            func point(_ s: Int) -> JourneyPoint { JourneyPoint(stopId: net.data.stops[s], name: net.name[s], lat: net.lat[s], lon: net.lon[s]) }
            func connection(_ i: Int) -> Journey.Connection {
                let c = j.conns[i]
                // (when giving up some of the slack is enough, the pace stays your own)
                let pace = c.needS > 0 && c.availableS > S.hurrySlackS
                    ? max(S.walkKmh, c.metres * S.detour * 3.6 / Double(c.availableS - S.hurrySlackS)) : S.walkKmh
                return Journey.Connection(availableS: c.availableS, marginS: c.marginS, needS: c.needS, hurryKmh: (pace * 10).rounded() / 10,
                                          fragile: i > 0 && c.needS == 0 && c.marginS < S.fragileMarginS, ifMissed: c.ifMissed.map(at))
            }
            func metres(_ d: Double) -> Int { Int((d * S.detour).rounded()) }
            var legs: [Journey.Leg] = []
            if j.rides.isEmpty {
                legs.append(.walk(.init(role: .direct, from: q.from, to: q.to, metres: j.walkM, seconds: j.walkS, start: at(j.leave), connection: nil)))
            }
            for (i, r) in j.rides.enumerated() {
                let c = j.conns[i], line = lines[r.line], route = line.route, pattern = route.patterns[line.pattern]
                legs.append(.walk(.init(role: i == 0 ? .access : .transfer, from: i == 0 ? q.from : point(alightStop(j.rides[i - 1])),
                                        to: point(i == 0 ? j.accStop : boardStop(r)), metres: metres(c.metres), seconds: c.walkS,
                                        start: at(i == 0 ? j.leave : arrOf(j.rides[i - 1])), connection: connection(i))))
                let t = line.trip[r.trip], ids = route.tripIds(), date = ServiceTime.isoDate(day + line.day[r.trip])
                let delay = line.start[r.trip] - (Int(route.tripStart[t]) + tt.starts[line.day[r.trip] + 1])
                legs.append(.ride(.init(
                    line: book.meta[route.routeId] ?? LineRef(routeId: book.canonical(route.routeId), shortName: route.routeId, color: nil, textColor: nil, type: nil),
                    headsign: ScheduleEngine.cleanHeadsign(route.string(Int(pattern.stopHeadsigns[r.board])) ?? route.string(pattern.headsign)),
                    tripId: t < ids.count ? ids[t] : "", serviceDate: date,
                    from: point(boardStop(r)), to: point(alightStop(r)), via: pattern.stops[(r.board + 1)..<r.alight].map { point(Int($0)) },
                    departure: at(depOf(r)), arrival: at(arrOf(r)),
                    delay: delay, arrivalDelay: delay, live: t < ids.count && delays?.knows(ids[t], date.replacingOccurrences(of: "-", with: "")) == true)))
            }
            if let last = j.rides.last {
                legs.append(.walk(.init(role: .egress, from: point(j.egrStop), to: q.to, metres: metres(j.egrM), seconds: j.arr - arrOf(last),
                                        start: at(arrOf(last)), connection: nil)))
            }
            return Journey(hurry: j.hurry, labels: j.labels, departure: at(j.leave), arrival: at(j.arr), walkM: j.walkM, walkS: j.walkS, effortS: j.effort,
                           gainS: j.hurry ? safeBest.map { $0.arr - j.arr } : nil, legs: legs)
        }
        if acc.isEmpty || egr.isEmpty { return pool.map { publish($0, nil) } }

        func egressTimes(_ near: Near) -> [Int32] {
            var out = [Int32](repeating: PlannerNetwork.unreachable, count: net.n)
            for e in near { out[e.stop] = Int32(walk(e.metres)) }
            return out
        }
        let egress = egressTimes(egr)
        let query = PlannerWorkspace.Query(
            t0: T, accessStops: acc.map(\.stop), accessSec: acc.map { walk($0.metres) }, egress: egress, secPerM: spm, detour: S.detour, slackWalk: S.slackS,
            slackSame: S.slackS, maxTransferM: S.maxTransferM, maxRides: S.maxRides, lb: net.bounds(egress: egr, secPerM: spmH))
        let comfort = Tier(spm: spm, walk: max(S.fragileMarginS, S.slackS), same: max(S.fragileMarginS, S.slackS))
        let plain = Tier(spm: spm, walk: S.slackS, same: S.slackS)
        let rush = Tier(spm: spmH, walk: S.hurrySlackS, same: S.slackS)

        /// A found journey, made presentable: earlier rides move to the latest trip that still connects, so the waiting happens at
        /// the origin; then every connection is measured at your pace.
        func finish(_ raw: PlannerRaw, _ from: Near, _ tiers: [Tier], _ egressOf: [Int32]) -> Found {
            var rides = raw.rides
            func gap(_ i: Int) -> Double { max(0, net.footpath(alightStop(rides[i]), boardStop(rides[i + 1]), detour: S.detour)) }
            for i in stride(from: rides.count - 2, through: 0, by: -1) {
                let d = gap(i), nextDep = depOf(rides[i + 1])
                for tier in tiers {
                    let t = lines[rides[i].line].latest(rides[i].alight, nextDep - (d == 0 ? tier.same : walk(d, tier.spm) + tier.walk))
                    if t >= rides[i].trip { rides[i].trip = t; break }
                }
            }
            let access = from[raw.accessIdx]
            let dep0 = depOf(rides[0]), accS = walk(access.metres)
            let leave = max(T, dep0 - accS - S.slackS)
            var conns = [Conn(metres: access.metres, walkS: accS, availableS: dep0 - leave, marginS: dep0 - leave - accS, needS: max(0, accS + S.slackS - (dep0 - leave)))]
            var dist = access.metres, risk = 0
            for i in rides.indices.dropFirst() {
                let d = gap(i - 1), w = walk(d), available = depOf(rides[i]) - arrOf(rides[i - 1])
                let need = d == 0 ? 0 : max(0, w + S.slackS - available)
                conns.append(Conn(metres: d, walkS: w, availableS: available, marginS: available - w, needS: need))
                if need == 0 && available - w < S.fragileMarginS { risk += 1 }
                dist += d
            }
            let last = rides[rides.count - 1], egrStop = alightStop(last), egrS = Int(egressOf[egrStop])
            let egrM = egr.first { $0.stop == egrStop }?.metres ?? 0
            dist += egrM
            return Found(
                rides: rides, accStop: access.stop, egrStop: egrStop, egrM: egrM, leave: leave, arr: arrOf(last) + egrS, conns: conns,
                walkS: conns.reduce(0) { $0 + $1.walkS } + egrS, walkM: Int((dist * S.detour).rounded()), effort: conns.reduce(0) { $0 + $1.needS }, risk: risk,
                sigLines: rides.map { book.canonical(lines[$0.line].route.routeId) }.joined(separator: ">"),
                sigStops: rides.map { "\(net.station[boardStop($0)])-\(net.station[alightStop($0)])" }.joined(separator: ">"))
        }
        /// Keeps one journey per route: the same lines in the same order, or the same boarding and alighting stations
        func add(_ j: Found) {
            if let i = pool.firstIndex(where: { $0.hurry == j.hurry && !$0.rides.isEmpty && ($0.sigLines == j.sigLines || $0.sigStops == j.sigStops) }) {
                if better(j, pool[i]) { pool[i] = j }
            } else { pool.append(j) }
        }
        func bestSafe() -> Found? { pool.reduce(nil) { b, j in !j.hurry && (b == nil || better(j, b!)) ? j : b } }

        // 1. The plain search at your pace
        for raw in ws.search(net, tt, query) { add(finish(raw, acc, [comfort, plain], egress)) }
        let first = bestSafe()
        // (a Double, as in plan.ts: the share need not be whole seconds)
        let window = first.map { Double($0.arr) + max(Double(S.altLaterS), S.altLaterShare * Double($0.arr - T)) } ?? Double(inf)
        if S.alternatives {
            // 2. Hurrying: walks at the faster pace with less to spare, arriving enough earlier
            var h = query
            h.accessSec = acc.map { walk($0.metres, spmH) }; h.secPerM = spmH; h.slackWalk = S.hurrySlackS
            h.bound = first.map { $0.arr - S.hurryMinGainS + 1 }
            for raw in ws.search(net, tt, h) { add(finish(raw, acc, [comfort, plain, rush], egress)) }
            if let first, !first.rides.isEmpty {
                // (a < window + 1 for whole seconds)
                let bound = Int((window + 1).rounded(.up))
                // 3. Robust: plenty of spare time at every change
                if first.risk > 0 {
                    var r = query
                    r.slackWalk = S.robustMarginS; r.slackSame = S.robustMarginS; r.bound = bound
                    let robust = Tier(spm: spm, walk: S.robustMarginS, same: S.robustMarginS)
                    for raw in ws.search(net, tt, r) { add(finish(raw, acc, [robust], egress)) }
                }
                // 4. Less walking: the closest stops at both ends, short changes
                func closest(_ r: Near) -> Near {
                    let limit = max(300, (r.map(\.metres).min() ?? 0) + 150)
                    return r.filter { $0.metres <= limit }
                }
                let accNear = closest(acc), egressNear = egressTimes(closest(egr))
                var l = query
                l.accessStops = accNear.map(\.stop); l.accessSec = accNear.map { walk($0.metres) }; l.egress = egressNear
                l.maxTransferM = min(S.maxTransferM, S.lessWalkTransferM); l.bound = bound
                for raw in ws.search(net, tt, l) { add(finish(raw, accNear, [comfort, plain], egressNear)) }
                // 5. Different routes: the fastest journey again, each time without every line that runs one of its rides' corridor
                for ride in first.rides.prefix(3) {
                    let a = net.station[boardStop(ride)], b = net.station[alightStop(ride)]
                    var d = query
                    d.banned = lines.map { line in
                        var seen = false
                        for s in line.stops {
                            let g = net.station[Int(s)]
                            if g == a { seen = true } else if seen && g == b { return true }
                        }
                        return false
                    }
                    d.bound = bound
                    for raw in ws.search(net, tt, d) { add(finish(raw, acc, [comfort, plain], egress)) }
                }
            }
        }

        // Selection: relevant, worthwhile, not dominated
        let top = bestSafe()
        var list = pool.filter { j in
            if !j.hurry { return j === top || Double(j.arr) <= window }
            guard let top else { return true }
            let gain = top.arr - j.arr
            return gain >= S.hurryMinGainS && gain >= S.hurryGainRatio * j.effort && j.conns.allSatisfy { $0.needS <= S.hurryMaxNeedS }
        }
        list = sorted(list.filter { j in !list.contains { $0 !== j && dominates($0, j) } })
        let safe = list.filter { !$0.hurry }
        let fastest = safe.first
        fastest?.labels.append(.fastest)
        for j in list {
            if j.hurry { j.labels.append(.hurry) }
            if j.rides.isEmpty { j.labels.append(.walk) }
        }
        func pick(_ label: Journey.Label, _ score: (Found) -> Int, _ enough: (Int, Int) -> Bool) {
            guard let fastest else { return }
            let best = safe.filter { !$0.rides.isEmpty }.reduce(nil as Found?) { b, j in b == nil || score(j) < score(b!) ? j : b }
            if let best, best !== fastest, enough(score(best), score(fastest)) { best.labels.append(label) }
        }
        pick(.fewestTransfers, { $0.rides.count }, <)
        pick(.leastWalking, { $0.walkS }, { $0 <= $1 - 120 })
        if let fastest, fastest.risk > 0 {
            safe.first { j in !j.rides.isEmpty && j.risk == 0 && j.conns.dropFirst().allSatisfy { $0.marginS >= S.robustMarginS } }?.labels.append(.robust)
        }
        if list.count > S.maxOptions {
            var keep = list.filter { !$0.labels.isEmpty }
            for j in list where keep.count < S.maxOptions && !keep.contains(where: { $0 === j }) { keep.append(j) }
            list = sorted(Array(keep.prefix(max(S.maxOptions, 1))))
        }

        // What a missed connection costs: the best safe journey onward from where you would be standing, once it has left
        var missRuns = 0
        for j in list {
            for i in j.conns.indices {
                let c = j.conns[i]
                if c.needS == 0 && (i == 0 || c.marginS >= S.fragileMarginS) { continue }
                if i == 0 { j.conns[0].ifMissed = top?.arr; continue }
                if missRuns >= maxMissRuns { continue }
                missRuns += 1
                let prev = j.rides[i - 1], stop = alightStop(prev)
                var m = query
                m.t0 = max(arrOf(prev), depOf(j.rides[i]) + 1 - c.walkS - S.slackS)
                m.accessStops = [stop]; m.accessSec = [0]
                for k in Int(net.fpOff[stop])..<Int(net.fpOff[stop + 1]) where Double(net.fpDist[k]) <= S.maxTransferM && net.fpMetres(k, detour: S.detour) >= 0 {
                    m.accessStops.append(Int(net.fpTo[k]))
                    m.accessSec.append(walk(net.fpMetres(k, detour: S.detour)))
                }
                var best = Int(egress[stop]) < inf ? m.t0 + Int(egress[stop]) : inf
                m.bound = best
                for raw in ws.search(net, tt, m) { best = min(best, raw.arr) }
                j.conns[i].ifMissed = best < inf ? max(best, j.arr) : nil
            }
        }
        return list.map { publish($0, top) }
    }

    /// Be there by `arriveBy`: the latest departure that still arrives in time (a bisection, to the minute), planned in full there
    /// and a little earlier; one journey per route, latest departure first. Those that have left by `now` are dropped, unless the
    /// wanted arrival itself has passed.
    static func plan(_ net: PlannerNetwork, book: RouteBook, _ q: JourneyQuery, arriveBy: Date, now: Date? = nil) -> [Journey] {
        var quick = q
        quick.settings.alternatives = false
        var lo = 0, hi = 5 * 60 // minutes before arriveBy: hi is assumed to work
        while lo < hi {
            let mid = (lo + hi) >> 1
            if plan(net, book: book, quick, departAt: arriveBy.addingTimeInterval(Double(-mid * 60))).contains(where: { $0.arrival <= arriveBy }) { hi = mid }
            else { lo = mid + 1 }
        }
        let latest = arriveBy.addingTimeInterval(Double(-hi * 60))
        var found: [(key: String, journey: Journey)] = []   // in the order found, which decides ties
        for earlier in [0.0, 600, 1500] {
            for j in plan(net, book: book, q, departAt: latest.addingTimeInterval(-earlier)) where j.arrival <= arriveBy {
                if let now, arriveBy > now, j.departure < now { continue }
                let key = j.legs.map { if case .ride(let r) = $0 { r.line.routeId } else { "" } }.joined(separator: ">")
                if let i = found.firstIndex(where: { $0.key == key }) {
                    if j.departure > found[i].journey.departure { found[i].journey = j }
                } else { found.append((key, j)) }
            }
        }
        let order = found.enumerated().sorted { a, b in
            let x = a.element.journey, y = b.element.journey
            return (-x.departure.timeIntervalSince1970, x.arrival.timeIntervalSince1970, a.offset) < (-y.departure.timeIntervalSince1970, y.arrival.timeIntervalSince1970, b.offset)
        }
        return relabelled(Array(order.map(\.element.journey).prefix(q.settings.maxOptions)))
    }

    /// Each search named its own fastest and so on: of them all only one is. Here the fastest is the shortest trip.
    private static func relabelled(_ journeys: [Journey]) -> [Journey] {
        func least(_ list: [Int], _ score: (Journey) -> Int) -> Int? { list.reduce(nil as Int?) { b, i in b == nil || score(journeys[i]) < score(journeys[b!]) ? i : b } }
        guard let fastest = least(Array(journeys.indices), { Int($0.arrival.timeIntervalSince($0.departure)) }) else { return journeys }
        let riding = journeys.indices.filter { !journeys[$0].rides.isEmpty }
        let few = least(riding, { $0.rides.count }), near = least(riding, { $0.walkS })
        return journeys.enumerated().map { i, old in
            var j = old
            j.labels.removeAll { $0 == .fastest || $0 == .fewestTransfers || $0 == .leastWalking }
            if i == fastest { j.labels.insert(.fastest, at: 0) }
            if i == few, i != fastest, j.rides.count < journeys[fastest].rides.count { j.labels.append(.fewestTransfers) }
            if i == near, i != fastest, j.walkS <= journeys[fastest].walkS - 120 { j.labels.append(.leastWalking) }
            return j
        }
    }
}
