//
//  JourneyMode.swift
//  timetable
//
//  Journey mode's rules (T-71; no state): where you are in a started journey by the clock and the live times, what is wrong
//  further on, and putting another way on in the place of the rest. The app can't tell whether you really are on a vehicle:
//  it goes by the plan until the rest is swapped. Mirrors shared/src/planner/journeyMode.ts.
//

import Foundation

struct JourneyTrouble: Hashable {
    enum Kind: String { case cancelled, missed, risky }
    let kind: Kind
    /// The ride's place in the legs
    let at: Int
    let ride: Journey.Ride
}

enum JourneyStep: Hashable {
    /// Not yet time to go
    case leave(at: Int, ride: Journey.Ride?, until: Date)
    /// On the way to a vehicle or waiting for it: until it leaves
    case board(at: Int, ride: Journey.Ride, walk: Journey.Walk?)
    /// On it: until you get off; `next`: the vehicle after it
    case ride(at: Int, ride: Journey.Ride, next: Journey.Ride?)
    /// The last walk
    case walk(until: Date)
    case there

    /// The vehicle it is about
    var ride: Journey.Ride? {
        switch self {
        case .leave(_, let r, _): r
        case .board(_, let r, _), .ride(_, let r, _): r
        case .walk, .there: nil
        }
    }
}

extension Journey {
    func ride(at i: Int) -> Ride? { legs.indices.contains(i) ? { if case .ride(let r) = legs[i] { r } else { nil } }() : nil }
    private func walk(before i: Int) -> Walk? { legs.indices.contains(i - 1) ? { if case .walk(let w) = legs[i - 1] { w } else { nil } }() : nil }

    private func trouble(at i: Int) -> JourneyTrouble? {
        // (caught against the odds: you are on it, whatever the times or the feed say)
        guard let ride = ride(at: i), ride.caught != true else { return nil }
        if ride.cancelled { return .init(kind: .cancelled, at: i, ride: ride) }
        guard let walk = walk(before: i), let c = walk.connection else { return nil }
        if Double(c.availableS) < walk.leastS(PlannerSettings().hurryFactor) { return .init(kind: .missed, at: i, ride: ride) }
        return walk.role == .transfer && (c.fragile || c.needS > 0) ? .init(kind: .risky, at: i, ride: ride) : nil
    }

    /// The ride at `i` is cancelled or can't be caught (one that has left with you on it is not)
    func lost(at i: Int) -> Bool { trouble(at: i).map { $0.kind != .risky } ?? false }

    /// Where you are. A vehicle that is cancelled or that you can't have caught is never ridden: it waits for another choice.
    func step(_ now: Date) -> (step: JourneyStep, trouble: JourneyTrouble?) {
        var trouble: JourneyTrouble?, step: JourneyStep?
        // On a vehicle you said you caught, those before it are behind you, even where the feed still has one on its way
        let caught = legs.lastIndex { if case .ride(let r) = $0 { r.caught == true } else { false } }
        for i in legs.indices where i >= caught ?? 0 {
            guard let ride = ride(at: i) else { continue }
            let wrong = self.trouble(at: i), lost = wrong.map { $0.kind != .risky } ?? false
            if step == nil {
                if now >= ride.arrival, !lost { continue }
                if now >= ride.departure || ride.caught == true, !lost {
                    step = .ride(at: i, ride: ride, next: legs[(i + 1)...].lazy.compactMap { if case .ride(let r) = $0 { r } else { nil } }.first)
                    continue
                }
                let first = !legs[..<i].contains { if case .ride = $0 { true } else { false } }
                step = first && now < departure ? .leave(at: i, ride: ride, until: departure) : .board(at: i, ride: ride, walk: walk(before: i))
            }
            // The first thing wrong from here on; a vehicle that won't be there goes before a change that is only tight
            if let wrong, trouble == nil || (trouble?.kind == .risky && lost) { trouble = wrong }
        }
        return (step ?? (rides.isEmpty && now < departure ? .leave(at: 0, ride: nil, until: departure) : now < arrival ? .walk(until: arrival) : .there), trouble)
    }

    /// Whether the vehicle this is about may have been caught after all (T-83). From a minute before it leaves: the warning can
    /// come long before, when "I caught it" makes no sense.
    static func canCatch(_ trouble: JourneyTrouble?, _ now: Date) -> Bool {
        trouble.map { $0.kind == .missed && now >= $0.ride.departure.addingTimeInterval(-60) } ?? false
    }

    /// The journey with you on the ride at `at`, which its times called missed (T-83): it is marked, the walks up to it have no
    /// connection left to miss, and you arrive with it again. Live times keep it so. Swapping the ride away drops the mark.
    func caught(_ at: Int) -> Journey {
        var legs = legs
        for i in legs.indices where i <= at {
            switch legs[i] {
            case .ride(var r) where i == at: r.caught = true; legs[i] = .ride(r)
            case .walk(var w) where i == at - 1 || w.connection?.missed == true: w.connection = nil; legs[i] = .walk(w)
            default: break
            }
        }
        var end = arrival
        if let ride = rides.last { end = ride.arrival.addingTimeInterval({ if case .walk(let w)? = legs.last { Double(w.seconds) } else { 0 } }()) }
        // (a change further on may be missed still)
        for case .walk(let w) in legs where w.connection?.missed == true { end = max(end, w.connection?.ifMissed ?? end) }
        return Journey(hurry: hurry, labels: labels, departure: departure, arrival: end, walkM: walkM, walkS: walkS, effortS: effortS, gainS: gainS, legs: legs)
    }

    /// Whether the rest can be swapped from the ride at `at` on: from the one you are on or wait for
    func canSwap(at: Int, _ now: Date) -> Bool {
        guard ride(at: at) != nil else { return false }
        switch step(now).step {
        case .leave(let here, _, _), .board(let here, _, _), .ride(let here, _, _): return at >= here
        case .walk, .there: return false
        }
    }

    /// Where the rest is planned from: the ride's stop, when it leaves, or now once it has left (`gone`: it can't be taken any
    /// more). Never before you can be there (`there`).
    func restFrom(_ at: Int, _ now: Date) -> (from: JourneyPoint, departAt: Date, there: Date, gone: Bool)? {
        guard let ride = ride(at: at) else { return nil }
        let prev = self.ride(at: at - 2)
        // (before the first vehicle: setting off now, or on the way since you were to leave)
        let there = (prev?.arrival ?? min(now, departure)).addingTimeInterval(Double(walk(before: at)?.seconds ?? 0))
        return (ride.from, max(now, ride.departure, prev == nil ? now : there), there, ride.departure <= now)
    }

    /// What a walk leaves of the time before its vehicle, for this walk and this time, as `JourneyLive.updated` has it
    private static func connect(_ w: Walk, _ departure: Date, change: Bool, ifMissed: Date?) -> Connection {
        let S = PlannerSettings()
        let available = Int(departure.timeIntervalSince(w.start)), margin = available - w.seconds
        let needs = change && w.metres == 0 && w.stationS == 0 && w.minS == 0 ? 0 : max(0, w.seconds + S.slackS - available)
        let own = w.metres > 0 && w.seconds > w.stationS ? Double(w.metres) * 3.6 / Double(w.seconds - w.stationS) : S.walkKmh
        let kmh = needs > 0 && available - w.stationS > S.hurrySlackS ? max(own, Double(w.metres) * 3.6 / Double(available - w.stationS - S.hurrySlackS)) : own
        return .init(availableS: available, marginS: margin, needS: needs, hurryKmh: (kmh * 10).rounded() / 10,
                     fragile: change && needs == 0 && margin < S.fragileMarginS, missed: Double(available) < w.leastS(S.hurryFactor), ifMissed: ifMissed)
    }

    /// The journey with everything from the ride at `at` on replaced by `rest` (planned from `restFrom`, or `JourneyEarlier`)
    func with(rest: Journey, at: Int, _ now: Date) -> Journey {
        var tail = rest.legs, leave = departure
        let old = walk(before: at), prev = ride(at: at - 2)
        // On a vehicle that left before the ride to it came in, or before you could have walked over even hurrying: you got there
        // some other way, and the journey starts at its stop
        if let prev, let on = rest.rides.first, on.departure < prev.arrival.addingTimeInterval(old?.leastS(PlannerSettings().hurryFactor) ?? 0) {
            return Journey(hurry: rest.hurry, labels: [], departure: rest.departure, arrival: rest.arrival,
                           walkM: rest.walkM, walkS: rest.walkS, effortS: rest.effortS, gainS: rest.gainS, legs: rest.legs)
        }
        var head = Array(legs[..<(old == nil ? at : at - 1)])
        if let old, case .walk(let first)? = tail.first, first.role == .access, let ride = rest.ride(at: 1) {
            // Still at the start: a later vehicle lets you leave later
            if prev == nil, now < departure { leave = max(departure, first.start.addingTimeInterval(-Double(old.seconds))) }
            // The walk to the stop, and on from there
            var walk = Walk(role: old.role, from: old.from, to: first.to, metres: first.metres + old.metres, seconds: first.seconds + old.seconds,
                            start: prev?.arrival ?? max(old.start, leave), stationS: first.stationS + old.stationS,
                            minS: first.metres > 0 ? 0 : old.minS, fromExit: old.fromExit, toExit: first.metres > 0 ? first.toExit : old.toExit)
            // A sooner vehicle: you leave sooner too, or left sooner if you are on it
            let soonest = ride.departure.addingTimeInterval(-Double(walk.seconds + PlannerSettings().slackS))
            if prev == nil, let was = self.ride(at: at), ride.departure < was.departure, soonest < walk.start {
                leave = ride.departure <= now ? soonest : max(soonest, min(walk.start, now))
                walk.start = leave
            }
            // (the rest was planned from the old vehicle's time: whether you have to hurry is another matter from when you are really there)
            walk.connection = Self.connect(walk, ride.departure, change: prev != nil, ifMissed: first.connection?.ifMissed)
            tail[0] = .walk(walk)
        } else if var old, case .walk? = tail.first {
            old.connection = nil
            head.append(.walk(old))
        }
        let legs = head + tail
        let walks = legs.compactMap { if case .walk(let w) = $0 { w } else { nil } }
        let effort = walks.reduce(0) { $0 + ($1.connection?.needS ?? 0) }
        return Journey(hurry: effort > 0, labels: [], departure: leave, arrival: rest.arrival,
                       walkM: walks.reduce(0) { $0 + $1.metres }, walkS: walks.reduce(0) { $0 + $1.seconds }, effortS: effort, gainS: effort > 0 ? rest.gainS : nil, legs: legs)
    }

    /// A stop as a place on the map, whatever the feed calls its platforms (journeyMode.ts `placeName`)
    private static func place(_ name: String?) -> String {
        var s = name ?? ""
        for pattern in [#"^Budapest,\s*"#, #"\s*\([^)]*\)\s*$"#, #"\s+(M\+H|M|H|HÉV)$"#] {
            s = s.replacingOccurrences(of: pattern, with: "", options: pattern.hasPrefix("^") ? [.regularExpression, .caseInsensitive] : .regularExpression)
        }
        return s.trimmingCharacters(in: .whitespaces).lowercased(with: Locale(identifier: "hu"))
    }

    /// Where it gets on and off, ride by ride, whichever lines it takes: two journeys with one path are the same way on the map
    var pathKey: String {
        rides.isEmpty ? "walk" : rides.map { "\(Self.place($0.from.name))>\(Self.place($0.to.name))" }.joined(separator: "|")
    }

    static let waysMax = 3, waysOnePath = 2

    /// The ways on worth choosing between (owner, 2026-12-18; journeyMode.ts `distinctWays`): one per path, the first of each,
    /// `waysMax` at most. Only when there is one path are `waysOnePath` of its departures listed.
    static func distinctWays(_ list: [Journey]) -> [Journey] {
        var paths = Set<String>()
        let firsts = list.filter { paths.insert($0.pathKey).inserted }
        return firsts.count > 1 ? Array(firsts.prefix(waysMax)) : Array(list.prefix(waysOnePath))
    }

    /// What the journey does now from the ride at `at` on, as a journey of its own: shown above the other ways
    func restNow(_ at: Int) -> Journey? {
        guard let ride = ride(at: at) else { return nil }
        let rest = Array(legs[at...])
        let walks = rest.compactMap { if case .walk(let w) = $0 { w } else { nil } }
        return Journey(hurry: false, labels: [], departure: ride.departure, arrival: arrival, walkM: walks.reduce(0) { $0 + $1.metres },
                       walkS: walks.reduce(0) { $0 + $1.seconds }, effortS: 0, gainS: nil, legs: rest)
    }

    /// The vehicles from leg `at` on, as `id` names them: to leave out the way the journey already goes
    func restId(_ at: Int) -> String {
        Journey(hurry: hurry, labels: [], departure: departure, arrival: arrival, walkM: 0, walkS: 0, effortS: 0, gainS: nil, legs: Array(legs[at...])).id
    }
}
