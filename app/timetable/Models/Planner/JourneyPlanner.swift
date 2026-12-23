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
    var detour = PlannerNetwork.detour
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
struct JourneyPoint: Codable, Hashable, Sendable {
    var stopId: String?
    var name: String?
    var lat: Double
    var lon: Double
}

struct Journey: Codable, Hashable, Sendable, Identifiable {
    enum Label: String, Codable, Sendable { case fastest, hurry, fewestTransfers = "fewest-transfers", leastWalking = "least-walking", robust, walk }

    /// How a boarding is reached: the time you have against the time your walk takes
    struct Connection: Codable, Hashable, Sendable {
        let availableS: Int
        /// `availableS` minus the walk at your pace
        let marginS: Int
        /// Set when it fails at your pace: be at the stop this much sooner, by walking at `hurryKmh`
        let needS: Int
        let hurryKmh: Double
        /// A change with little to spare
        let fragile: Bool
        /// The vehicle leaves before you can be at its stop even hurrying, or has left: `availableS` is under the walk at the
        /// hurried pace. Never so in a fresh plan: the feed's newer times make it so (`JourneyLive`), and such a journey
        /// isn't offered (`JourneyLive.listed`)
        var missed = false
        /// When you arrive if you miss it (nil: not computed, or no way found)
        var ifMissed: Date?
    }

    struct Walk: Codable, Hashable, Sendable {
        enum Role: String, Codable, Sendable { case access, transfer, egress, direct }
        let role: Role
        let from: JourneyPoint
        let to: JourneyPoint
        let metres: Int
        /// At your pace, the seconds inside stations included
        let seconds: Int
        var start: Date
        var connection: Connection?
        /// Of `seconds`, those between a metro platform and its exit, at each end that has one: hurrying doesn't shorten them
        var stationS = 0
        /// A change inside a station: its published seconds, the least it takes at any pace (0: none)
        var minS = 0
        /// The exit a metro platform is left by (`from` is the platform) and the one the next is entered by (`to` is)
        var fromExit: JourneyExit? = nil
        var toExit: JourneyExit? = nil

        /// The least it takes, hurrying: the seconds inside stations stay, a change inside a station keeps its own
        func leastS(_ factor: Double) -> Double { JourneyPlanner.hurriedS(seconds, stationS, minS, factor) }
    }

    struct Ride: Codable, Hashable, Sendable {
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
        /// Which call of the trip (1-based: the feed's stop sequence) when it calls at that stop twice, else 0
        var fromSeq = 0
        var toSeq = 0
        /// You get off at the trip's last stop. nil: not known (a journey stored before this was)
        var terminus: Bool? = nil
        /// In a started journey: you said you are on it although the times had it missed (`Journey.caught`). nil: no
        var caught: Bool? = nil
        /// Only on the other vehicles of a ride (`JourneyLive.options`): when you are at the destination taking this one, the
        /// journey's walks as they are, then the first vehicle you can catch between each later ride's own two stops. nil: not known
        var destinationArrival: Date?
        var scheduledDeparture: Date { departure.addingTimeInterval(-Double(delay)) }
        var scheduledArrival: Date { arrival.addingTimeInterval(-Double(arrivalDelay)) }
        var status: RealtimeStatus { RealtimeStatus(realtime: live, delay: delay) }
        var arrivalStatus: RealtimeStatus { RealtimeStatus(realtime: live, delay: arrivalDelay) }
    }

    enum Leg: Codable, Hashable, Sendable { case walk(Walk), ride(Ride) }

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

/// A vehicle you are on: its route (any id of the line), trip and service date
struct Aboard: Codable, Hashable, Sendable { let routeId: String; let tripId: String; let serviceDate: String }

struct JourneyQuery: Sendable {
    var from: JourneyPoint
    /// On this vehicle already (T-81): every journey begins with it, boarded at the last stop it left, and `from`, `fromStops` and
    /// `walks.access` / `walks.direct` are not used. `departAt` is now. None found when it isn't under way then, is cancelled, or isn't in
    /// the timetable. Only for leaving now: no "Later", no arrive-by
    var aboard: Aboard?
    var to: JourneyPoint
    var settings = PlannerSettings()
    /// Real walking metres at the ends, where Apple Maps gave them (`WalkRouter`); the others are estimated
    var walks = KnownWalks()
    /// The platforms of a stop picked as an end: being at one is being there, with no walk to the middle of the stop
    var fromStops: Set<String> = []
    var toStops: Set<String> = []
}

/// Walking metres known for a query's ends, by stop id: from `from` to the stop, from the stop to `to`; to and from a metro
/// platform's exits by the exit's key (`JourneyExit.key`)
struct KnownWalks: Sendable {
    var access: [String: Double] = [:]
    var egress: [String: Double] = [:]
    var direct: Double?
}

enum JourneyPlanner {
    /// For a metro platform with exits the walk is to its best exit, `add` the seconds between that exit and the platform,
    /// `exit` the exit (0 and nil for any other stop)
    private typealias Near = [(stop: Int, metres: Double, add: Int, exit: JourneyExit?)]
    /// The least a walk takes, hurrying
    static func hurriedS(_ walkS: Int, _ fixS: Int, _ minS: Int, _ factor: Double) -> Double { max(Double(minS), Double(fixS) + Double(walkS - fixS) / factor) }
    /// Stops to walk to or from, with the walks in estimate metres; `idx`: a stop's place among them (-1: not one)
    private struct Ends {
        let list: Near
        let idx: [Int32]
        init(_ list: Near, _ n: Int) {
            self.list = list
            var idx = [Int32](repeating: -1, count: n)
            for (i, e) in list.enumerated() { idx[e.stop] = Int32(i) }
            self.idx = idx
        }
    }
    private struct Tier { let spm: Double; let walk: Int; let same: Int }
    /// `fixS`, `minS`: the walk's seconds that no pace shortens (a metro exit's), and the least it takes (a change inside a station)
    private struct Conn { let metres: Double; let walkS: Int; var fixS = 0; var minS = 0; var fromExit: JourneyExit? = nil; var toExit: JourneyExit? = nil; let availableS: Int; let marginS: Int; let needS: Int; var ifMissed: Int? }
    private final class Found {
        let rides: [PlannerRide]
        let accStop, egrStop, leave, arr, walkS, walkM, effort, risk: Int
        let egrM: Double
        var egrAdd = 0
        var egrExit: JourneyExit?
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

    /// The stops around a place. A metro platform with exits is as near as its nearest exit, and is walked to through the
    /// exit where the walk (`w`: a router's metres where known, else the straight line) plus the exit's seconds (`into`
    /// when `boarding`, else `out`) is least at the pace of `walk`.
    private static func around(_ net: PlannerNetwork, _ p: JourneyPoint, _ radius: Double, _ w: [String: Double], own: Set<String>, boarding: Bool, detour: Double, walk: (Double) -> Int) -> Near {
        let x = net.exits
        func gather(_ radius: Double) -> [(stop: Int, metres: Double)] {
            let r = net.near(p.lat, p.lon, radius: radius)
            guard let x else { return r }
            var out = r.filter { x.platform[$0.stop] < 0 }
            for pl in x.platforms {
                var least = Double.infinity
                for l in pl.links {
                    let d = PlannerNetwork.metres(p.lat, p.lon, x.refs[l.exit].lat, x.refs[l.exit].lon)
                    if d < least { least = d }
                }
                if least <= radius { out.append((pl.stop, least)) }
            }
            return out
        }
        var r = gather(radius)
        if r.isEmpty {
            // Nothing that close: the nearest stop within 6 km and those within 300 m more
            let far = gather(6000)
            let nearest = far.map(\.metres).min() ?? 0
            r = far.filter { $0.metres <= nearest + 300 }
        }
        // Distances are "estimate metres" (straight line, or a known walk / detour: PlannerNetwork.fpMetres); x detour = the walk
        return r.map { e -> (stop: Int, metres: Double, add: Int, exit: JourneyExit?) in
            if own.contains(net.data.stops[e.stop]) { return (e.stop, 0, 0, nil) }
            let pl = x.map { Int($0.platform[e.stop]) } ?? -1
            guard let x, pl >= 0 else {
                if let m = w[net.data.stops[e.stop]], m > 0 { return (e.stop, m / detour, 0, nil) }
                return (e.stop, e.metres, 0, nil)
            }
            var best: JourneyExit?, bestS = Int.max, bestD = 0.0, bestAdd = 0
            for l in x.platforms[pl].links {
                let exit = x.refs[l.exit]
                var d = PlannerNetwork.metres(p.lat, p.lon, exit.lat, exit.lon)
                if !w.isEmpty, let m = w[exit.key], m > 0 { d = m / detour }
                let add = boarding ? l.into : l.out
                if walk(d) + add < bestS { best = exit; bestS = walk(d) + add; bestD = d; bestAdd = add }
            }
            return (e.stop, bestD, bestAdd, best)
        }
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

    /// The trip on its lines, and the last stop it has left by `at` (seconds): nil when it isn't under way, or not that day's
    private static func rideAboard(_ tt: PlannerTimetable, _ book: RouteBook, _ a: Aboard, at: Int) -> PlannerRide? {
        let variants = Set([a.routeId] + book.routeVariants(a.routeId))
        for (l, line) in tt.lines.enumerated() where variants.contains(line.route.routeId) {
            let ids = line.route.tripIds()
            for t in 0..<line.n where line.trip[t] < ids.count && ids[line.trip[t]] == a.tripId && ServiceTime.isoDate(tt.day + line.day[t]) == a.serviceDate {
                let start = line.start[t], dep = line.dep[t], last = line.stops.count - 1
                if start + Int(line.arr[t][last]) <= at { return nil }
                var board = -1
                while board + 1 < last, start + Int(dep[board + 1]) <= at { board += 1 }
                return board < 0 ? nil : PlannerRide(line: l, trip: t, board: board, alight: last)
            }
        }
        return nil
    }

    /// Leave at or after `departAt`.
    static func plan(_ net: PlannerNetwork, book: RouteBook, _ q: JourneyQuery, departAt: Date, delays: PlannerDelays? = nil) -> [Journey] {
        let S = q.settings
        let day = ServiceTime.localDay(departAt), base = ServiceTime.base(day)
        let T = Int((departAt.timeIntervalSince1970 - base).rounded(.up))
        let tt = net.timetable(day: day, delays: delays)
        let ws = net.workspace ?? PlannerWorkspace(net.n)
        net.workspace = ws
        let lines = tt.lines, inf = Int(PlannerNetwork.unreachable)
        let spm = S.detour * 3.6 / S.walkKmh, spmH = spm / S.hurryFactor
        func walk(_ d: Double, _ pace: Double) -> Int { Int((d * pace).rounded(.up)) }
        func walk(_ d: Double) -> Int { walk(d, spm) }

        // On a vehicle: the one "stop near the start" is the one it left last, with no walk to it
        let aboard = q.aboard.flatMap { rideAboard(tt, book, $0, at: T) }
        let acc = Ends(q.aboard != nil ? aboard.map { [(Int(lines[$0.line].stops[$0.board]), 0, 0, nil)] } ?? []
            : around(net, q.from, S.maxAccessM, q.walks.access, own: q.fromStops, boarding: true, detour: S.detour, walk: { walk($0) }), net.n)
        let egr = around(net, q.to, S.maxAccessM, q.walks.egress, own: q.toStops, boarding: false, detour: S.detour, walk: { walk($0) })
        let direct = q.walks.direct.flatMap { $0 > 0 ? $0 / S.detour : nil } ?? PlannerNetwork.metres(q.from.lat, q.from.lon, q.to.lat, q.to.lon)
        var pool: [Found] = []
        if q.aboard == nil, walk(direct) <= S.maxDirectWalkS {
            pool.append(Found(rides: [], accStop: -1, egrStop: -1, egrM: 0, leave: T, arr: T + walk(direct), conns: [], walkS: walk(direct),
                              walkM: Int((direct * S.detour).rounded()), effort: 0, risk: 0, sigLines: "", sigStops: ""))
        }

        func depOf(_ r: PlannerRide) -> Int { lines[r.line].start[r.trip] + Int(lines[r.line].dep[r.trip][r.board]) }
        func arrivesOf(_ r: PlannerRide) -> Int { lines[r.line].start[r.trip] + Int(lines[r.line].arr[r.trip][r.alight]) }
        /// When you can be off it: standing at the stop already, that is now
        func arrOf(_ r: PlannerRide) -> Int { aboard == nil ? arrivesOf(r) : max(T, arrivesOf(r)) }
        func boardStop(_ r: PlannerRide) -> Int { Int(lines[r.line].stops[r.board]) }
        func alightStop(_ r: PlannerRide) -> Int { Int(lines[r.line].stops[r.alight]) }

        func publish(_ j: Found, _ safeBest: Found?) -> Journey {
            func at(_ s: Int) -> Date { Date(timeIntervalSince1970: base + Double(s)) }
            func point(_ s: Int) -> JourneyPoint { JourneyPoint(stopId: net.data.stops[s], name: net.name[s], lat: net.lat[s], lon: net.lon[s]) }
            func connection(_ i: Int) -> Journey.Connection {
                let c = j.conns[i]
                // (when giving up some of the slack is enough, the pace stays your own)
                // (the seconds inside a station are not walked any faster)
                let pace = c.needS > 0 && c.availableS - c.fixS > S.hurrySlackS
                    ? max(S.walkKmh, c.metres * S.detour * 3.6 / Double(c.availableS - c.fixS - S.hurrySlackS)) : S.walkKmh
                return Journey.Connection(availableS: c.availableS, marginS: c.marginS, needS: c.needS, hurryKmh: (pace * 10).rounded() / 10,
                                          fragile: i > 0 && c.needS == 0 && c.marginS < S.fragileMarginS,
                                          missed: Double(c.availableS) < hurriedS(c.walkS, c.fixS, c.minS, S.hurryFactor), ifMissed: c.ifMissed.map(at))
            }
            func metres(_ d: Double) -> Int { Int((d * S.detour).rounded()) }
            var legs: [Journey.Leg] = []
            if j.rides.isEmpty {
                legs.append(.walk(.init(role: .direct, from: q.from, to: q.to, metres: j.walkM, seconds: j.walkS, start: at(j.leave), connection: nil)))
            }
            // (at a platform of the stop picked, the platform is the end)
            let start = aboard != nil || !j.rides.isEmpty && q.fromStops.contains(net.data.stops[j.accStop]) ? point(j.accStop) : q.from
            for (i, r) in j.rides.enumerated() {
                let c = j.conns[i], line = lines[r.line], route = line.route, pattern = route.patterns[line.pattern]
                legs.append(.walk(.init(role: i == 0 ? .access : .transfer, from: i == 0 ? start : point(alightStop(j.rides[i - 1])),
                                        to: point(i == 0 ? j.accStop : boardStop(r)), metres: metres(c.metres), seconds: c.walkS,
                                        start: at(i == 0 ? j.leave : arrOf(j.rides[i - 1])), connection: connection(i),
                                        stationS: c.fixS, minS: c.minS, fromExit: c.fromExit, toExit: c.toExit)))
                let t = line.trip[r.trip], ids = route.tripIds(), date = ServiceTime.isoDate(day + line.day[r.trip])
                // Against the timetable's own times: the feed may move the two stops differently
                let start = Int(route.tripStart[t]) + tt.starts[line.day[r.trip] + 1], f = Int(route.tripProfile[t])
                legs.append(.ride(.init(
                    line: book.meta[route.routeId] ?? LineRef(routeId: book.canonical(route.routeId), shortName: route.routeId, color: nil, textColor: nil, type: nil),
                    headsign: ScheduleEngine.cleanHeadsign(route.string(Int(pattern.stopHeadsigns[r.board])) ?? route.string(pattern.headsign)),
                    tripId: t < ids.count ? ids[t] : "", serviceDate: date,
                    from: point(boardStop(r)), to: point(alightStop(r)), via: pattern.stops[(r.board + 1)..<r.alight].map { point(Int($0)) },
                    departure: at(depOf(r)), arrival: at(arrivesOf(r)),
                    delay: depOf(r) - (start + Int(route.dep[f][r.board])), arrivalDelay: arrivesOf(r) - (start + Int(route.arr[f][r.alight])),
                    live: t < ids.count && delays?.knows(ids[t], date.replacingOccurrences(of: "-", with: "")) == true,
                    fromSeq: line.call(r.board), toSeq: line.call(r.alight), terminus: r.alight == pattern.stops.count - 1)))
            }
            if let last = j.rides.last {
                legs.append(.walk(.init(role: .egress, from: point(j.egrStop), to: q.toStops.contains(net.data.stops[j.egrStop]) ? point(j.egrStop) : q.to, metres: metres(j.egrM), seconds: j.arr - arrOf(last),
                                        start: at(arrOf(last)), connection: nil, stationS: j.egrAdd, fromExit: j.egrExit)))
            }
            return Journey(hurry: j.hurry, labels: j.labels, departure: at(j.leave), arrival: at(j.arr), walkM: j.walkM, walkS: j.walkS, effortS: j.effort,
                           gainS: j.hurry ? safeBest.map { $0.arr - j.arr } : nil, legs: legs)
        }
        if acc.list.isEmpty || egr.isEmpty { return pool.map { publish($0, nil) } }

        func egressTimes(_ near: Near) -> [Int32] {
            var out = [Int32](repeating: PlannerNetwork.unreachable, count: net.n)
            for e in near { out[e.stop] = Int32(walk(e.metres) + e.add) }
            return out
        }
        let egress = egressTimes(egr)
        let query = PlannerWorkspace.Query(
            t0: T, accessStops: acc.list.map(\.stop), accessSec: acc.list.map { walk($0.metres) + $0.add }, egress: egress, secPerM: spm, detour: S.detour, slackWalk: S.slackS,
            slackSame: S.slackS, maxTransferM: S.maxTransferM, maxRides: S.maxRides, lb: net.bounds(egress: egr.map { ($0.stop, $0.metres) }, secPerM: spmH, detour: S.detour, quicker: tt.quicker), aboard: aboard)
        let comfort = Tier(spm: spm, walk: max(S.fragileMarginS, S.slackS), same: max(S.fragileMarginS, S.slackS))
        let plain = Tier(spm: spm, walk: S.slackS, same: S.slackS)
        let rush = Tier(spm: spmH, walk: S.hurrySlackS, same: S.slackS)

        /// A found journey, made presentable: earlier rides move to the latest trip that still connects, so the waiting happens at
        /// the origin; then every connection is measured at your pace.
        /// The search keeps only how soon you can board at a stop, so it leaves a vehicle wherever that is a few seconds sooner,
        /// even if it goes on to the next vehicle's own stop, and boards the next where it can first be caught. Where you change
        /// is chosen here (`change`), among all the stops the same two vehicles call at: they stay, so the arrival does too. The
        /// last ride is left where the walk is shortest for the same arrival, the first boarded where you leave last (then: the
        /// shortest walk).
        func finish(_ raw: PlannerRaw, _ from: Ends, _ tiers: [Tier], _ egressOf: [Int32]) -> Found {
            var rides = raw.rides
            /// The change after ride i: its footpath (-1: on the spot), its estimate metres and its seconds at a pace
            func gapAt(_ i: Int) -> Int {
                let a = alightStop(rides[i]), b = boardStop(rides[i + 1])
                let j = a == b ? -1 : net.fpIndex(a, b)
                return j >= 0 && net.fpWalk[j] < 0 ? -1 : j
            }
            func gapM(_ j: Int) -> Double { j < 0 ? 0 : net.fpMetres(j, detour: S.detour) }
            func gapS(_ j: Int, _ pace: Double) -> Int { j < 0 ? 0 : net.fpSeconds(j, detour: S.detour, secPerM: pace) }
            /// Nothing to walk and nothing inside a station: slack as at the same stop, and nothing to hurry
            func onSpot(_ j: Int) -> Bool { gapM(j) == 0 && (j < 0 || (net.fpAdd[j] == 0 && net.fpMin[j] == 0)) }
            /// What a change must keep to spare (or what it has, if that is less)
            let enough = max(S.slackS, tiers[tiers.count - 1].walk)
            /// Moves ride i to the latest trip that still connects
            func later(_ i: Int) {
                // (the vehicle you are on is that one)
                if aboard != nil, i == 0 { return }
                let g = gapAt(i), nextDep = depOf(rides[i + 1])
                for tier in tiers {
                    let t = lines[rides[i].line].latest(rides[i].alight, nextDep - (onSpot(g) ? tier.same : gapS(g, tier.spm) + tier.walk))
                    if t >= rides[i].trip { rides[i].trip = t; break }
                }
            }
            /// Where to change between rides i and i + 1, the two vehicles being what they are: a second less to walk is worth a second
            /// to spare, and more than `robustMarginS` to spare is worth nothing
            func change(_ i: Int) {
                let r = rides[i], next = rides[i + 1], line = lines[r.line], to = lines[next.line]
                let arr = line.arr[r.trip], dep = to.dep[next.trip], ahead = Int(to.start[next.trip]) - Int(line.start[r.trip])
                func worth(_ spare: Int) -> Int { min(spare, S.robustMarginS) }
                var walk = gapS(gapAt(i), spm)
                var spare = depOf(next) - arrOf(r) - walk
                let least = min(spare, enough)
                /// Per stop: where the next vehicle can be boarded there
                var call = [Int32](repeating: -1, count: net.n)
                for q in next.board..<next.alight where to.flags[q] >> 2 != 1 && to.stops[q] != to.stops[next.alight] { call[Int(to.stops[q])] = Int32(q) }
                for p in stride(from: r.board + 1, to: line.stops.count, by: 1) {
                    let a = Int(line.stops[p]), j0 = Int(net.fpOff[a])
                    if line.flags[p] & 3 == 1 || line.stops[p] == line.stops[r.board] { continue }
                    // (the stop itself, then its footpaths)
                    for k in (j0 - 1)..<Int(net.fpOff[a + 1]) {
                        let j = k < j0 ? -1 : k, q = Int(call[j < 0 ? a : Int(net.fpTo[j])])
                        if q < 0 || (j >= 0 && net.fpWalk[j] < 0) { continue }
                        let w = gapS(j, spm), m = ahead + Int(dep[q]) - (aboard != nil && i == 0 ? max(T - line.start[r.trip], Int(arr[p])) : Int(arr[p])) - w, gain = worth(m) - w - (worth(spare) - walk)
                        // (A longer walk is allowed: `gain` already charges for it; plan.ts says why)
                        if m < (onSpot(j) ? enough : least) { continue }
                        if gain < 0 || (gain == 0 && (w > walk || (w == walk && m <= spare))) { continue }
                        rides[i].alight = p
                        rides[i + 1].board = q
                        walk = w
                        spare = m
                    }
                }
            }
            for i in stride(from: rides.count - 2, through: 0, by: -1) {
                later(i)
                change(i)
                later(i)
            }
            // The last ride: as early at the destination with less to walk
            var last = rides[rides.count - 1]
            let end = lines[last.line], endArr = end.arr[last.trip]
            for p in stride(from: last.board + 1, to: end.stops.count, by: 1) {
                let s = Int(end.stops[p]), now = alightStop(last), more = Int(endArr[p]) - Int(endArr[last.alight])
                if end.flags[p] & 3 == 1 || s == boardStop(last) || egressOf[s] >= egressOf[now] { continue }
                if more + Int(egressOf[s]) <= Int(egressOf[now]) { last.alight = p }
            }
            rides[rides.count - 1] = last
            // The first: boarded where you leave last, then where the walk is shortest
            let ride0 = rides[0], line0 = lines[ride0.line], dep0s = line0.dep[ride0.trip]
            func accessS(_ p: Int) -> Int {
                let at = Int(from.idx[Int(line0.stops[p])])
                return at < 0 ? -1 : walk(from.list[at].metres) + from.list[at].add
            }
            var w0 = accessS(ride0.board)
            for p in stride(from: ride0.board + 1, to: ride0.alight, by: 1) where aboard == nil {
                let w = accessS(p)
                if w < 0 || line0.flags[p] >> 2 == 1 || line0.stops[p] == line0.stops[ride0.alight] { continue }
                let more = Int(dep0s[p]) - w - (Int(dep0s[rides[0].board]) - w0)
                if more > 0 || (more == 0 && w < w0) { rides[0].board = p; w0 = w }
            }
            let access = from.list[Int(from.idx[boardStop(rides[0])])]
            let dep0 = depOf(rides[0]), accS = walk(access.metres) + access.add
            // (aboard: it was caught in time)
            let leave = aboard != nil ? dep0 - S.slackS : max(T, dep0 - accS - S.slackS)
            var conns = [Conn(metres: access.metres, walkS: accS, fixS: access.add, toExit: access.exit, availableS: dep0 - leave, marginS: dep0 - leave - accS, needS: max(0, accS + S.slackS - (dep0 - leave)))]
            var dist = access.metres, risk = 0
            for i in rides.indices.dropFirst() {
                let g = gapAt(i - 1), d = gapM(g), w = gapS(g, spm), available = depOf(rides[i]) - arrOf(rides[i - 1])
                let need = onSpot(g) ? 0 : max(0, w + S.slackS - available)
                let x = net.exits
                conns.append(Conn(metres: d, walkS: w, fixS: g < 0 ? 0 : Int(net.fpAdd[g]), minS: g < 0 ? 0 : Int(net.fpMin[g]),
                                  fromExit: g >= 0 && net.fpFromExit[g] >= 0 ? x?.refs[Int(net.fpFromExit[g])] : nil,
                                  toExit: g >= 0 && net.fpToExit[g] >= 0 ? x?.refs[Int(net.fpToExit[g])] : nil,
                                  availableS: available, marginS: available - w, needS: need))
                if need == 0 && available - w < S.fragileMarginS { risk += 1 }
                dist += d
            }
            let egrStop = alightStop(last), egrS = Int(egressOf[egrStop])
            let exit = egr.first { $0.stop == egrStop }
            let egrM = exit?.metres ?? 0
            dist += egrM
            let found = Found(
                rides: rides, accStop: access.stop, egrStop: egrStop, egrM: egrM, leave: leave, arr: arrOf(last) + egrS, conns: conns,
                walkS: conns.reduce(0) { $0 + $1.walkS } + egrS, walkM: Int((dist * S.detour).rounded()), effort: conns.reduce(0) { $0 + $1.needS }, risk: risk,
                sigLines: rides.map { book.canonical(lines[$0.line].route.routeId) }.joined(separator: ">"),
                sigStops: rides.map { "\(net.station[boardStop($0)])-\(net.station[alightStop($0)])" }.joined(separator: ">"))
            found.egrAdd = exit?.add ?? 0
            found.egrExit = exit?.exit
            return found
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
            h.accessSec = acc.list.map { walk($0.metres, spmH) + $0.add }; h.secPerM = spmH; h.slackWalk = S.hurrySlackS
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
                let accNear = Ends(closest(acc.list), net.n), egressNear = egressTimes(closest(egr))
                var l = query
                l.accessStops = accNear.list.map(\.stop); l.accessSec = accNear.list.map { walk($0.metres) + $0.add }; l.egress = egressNear
                l.maxTransferM = min(S.maxTransferM, S.lessWalkTransferM); l.bound = bound
                for raw in ws.search(net, tt, l) { add(finish(raw, accNear, [comfort, plain], egressNear)) }
                // 5. Different routes: the fastest journey again, each time without every line that runs one of its rides' corridor
                for ride in first.rides.prefix(3).dropFirst(aboard == nil ? 0 : 1) {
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
                m.aboard = nil
                m.t0 = max(arrOf(prev), depOf(j.rides[i]) + 1 - c.walkS - S.slackS)
                m.accessStops = [stop]; m.accessSec = [0]
                for k in Int(net.fpOff[stop])..<Int(net.fpOff[stop + 1]) where Double(net.fpDist[k]) <= S.maxTransferM && net.fpMetres(k, detour: S.detour) >= 0 {
                    m.accessStops.append(Int(net.fpTo[k]))
                    m.accessSec.append(net.fpSeconds(k, detour: S.detour, secPerM: spm))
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
    /// and a little earlier. Only journeys in time are kept, one per route (its latest departure) and, when hurrying lets you
    /// leave later still, that one beside it; latest departure first. Those that have left by `now` are dropped, unless the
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
        var found: [(key: String, safe: Journey?, hurry: Journey?)] = []   // in the order found, which decides ties
        for earlier in [0.0, 600, 1500] {
            for j in plan(net, book: book, q, departAt: latest.addingTimeInterval(-earlier)) where j.arrival <= arriveBy {
                if let now, arriveBy > now, j.departure < now { continue }
                let key = j.legs.map { if case .ride(let r) = $0 { r.line.routeId } else { "" } }.joined(separator: ">")
                let i = found.firstIndex { $0.key == key } ?? found.count
                if i == found.count { found.append((key, nil, nil)) }
                if j.hurry {
                    if found[i].hurry.map({ j.departure > $0.departure }) ?? true { found[i].hurry = j }
                } else if found[i].safe.map({ j.departure > $0.departure }) ?? true { found[i].safe = j }
            }
        }
        // A route's hurry journey is listed only when it leaves after the safe one, and never instead of it
        var all: [(journey: Journey, twin: Int?)] = []
        for f in found {
            if let hurry = f.hurry, f.safe.map({ hurry.departure > $0.departure }) ?? true { all.append((hurry, f.safe == nil ? nil : all.count + 1)) }
            if let safe = f.safe { all.append((safe, nil)) }
        }
        func order(_ list: [Int]) -> [Int] {
            list.enumerated().sorted { a, b in
                let x = all[a.element].journey, y = all[b.element].journey
                return (-x.departure.timeIntervalSince1970, x.arrival.timeIntervalSince1970, a.offset) < (-y.departure.timeIntervalSince1970, y.arrival.timeIntervalSince1970, b.offset)
            }.map(\.element)
        }
        let max = q.settings.maxOptions
        var picked: [Int] = []
        for i in order(Array(all.indices)) {
            if picked.count >= max { break }
            if picked.contains(i) { continue }
            if let safe = all[i].twin, !picked.contains(safe) {
                if picked.count + 2 <= max { picked += [i, safe] }
            } else { picked.append(i) }
        }
        return relabelled(order(picked).map { all[$0].journey })
    }

    /// Where "Later" goes on from: when the last search left and when each of its journeys with rides does (all it found,
    /// listed or not; not the hurry ones, which a search a moment later finds again)
    struct LaterFrom: Sendable { var at: Date; var departures: [Date] }
    private static let laterTries = 8
    /// How long after the soonest journey the next search leaves. A second, not a minute: the fastest journey changes the
    /// moment the soonest one has left, and a minute's step skipped what left within it
    private static let laterStep: TimeInterval = 1

    /// The next journeys of a list ("Later"): the same search a second after the soonest of the last search's journeys (all
    /// of them, not only those it added: another line may leave in between), until one finds something not `seen`
    /// (`Journey.id`). Hurrying is for what leaves now, and the labels are one search's: neither is kept. `last` goes into the
    /// next call; `ended`: nothing more was found.
    static func later(_ net: PlannerNetwork, book: RouteBook, _ q: JourneyQuery, last: LaterFrom, seen: Set<String>, delays: PlannerDelays? = nil)
        -> (journeys: [Journey], last: LaterFrom, ended: Bool) {
        var at = last.at, departures = last.departures
        for _ in 0..<laterTries {
            guard let soonest = departures.min() else { break }
            let next = soonest.addingTimeInterval(laterStep)
            if next <= at { break }
            at = next
            let riding = plan(net, book: book, q, departAt: at, delays: delays).filter { !$0.rides.isEmpty && !$0.hurry }
            departures = riding.map(\.departure)
            let new = riding.filter { !seen.contains($0.id) }.map { var j = $0; j.labels = []; return j }
            if !new.isEmpty { return (new, LaterFrom(at: at, departures: departures), false) }
        }
        return ([], LaterFrom(at: at, departures: departures), true)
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
