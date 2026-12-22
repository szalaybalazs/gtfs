//
//  JourneyLive.swift
//  timetable
//
//  A journey being looked at, kept true: its rides' real times, what that does to the walks and changes between them, and the
//  other vehicles that go the same way. Mirrors shared/src/planner/live.ts.
//

import Foundation

enum JourneyLive {
    /// What the feed says of a trip at a stop (trip id, service date without dashes, stop id, and which call there when the
    /// trip calls at the stop twice: 0 = any)
    typealias Lookup = (String, String, String, Int) -> ScheduleRealtime.Update?
    typealias Cancelled = (String, String) -> Bool

    private static func compact(_ date: String) -> String { date.replacingOccurrences(of: "-", with: "") }

    /// The two questions the feed is asked, over one answer of it (the update's stop sequence says which call it is for, as in
    /// the departures engine)
    static func lookup(_ rt: ScheduleRealtime) -> (look: Lookup, cancelled: Cancelled) {
        ({ trip, date, stop, seq in
            rt.byTripStop["\(trip)|\(stop)"]?.first { u in
                !u.skipped && (u.trip.startDate == nil || compact(u.trip.startDate!) == date) && (seq == 0 || u.seq == nil || u.seq == seq)
            }
        }, { trip, date in rt.cancelled[trip]?.contains { $0 == nil || compact($0!) == date } ?? false })
    }

    private static func delay(_ u: ScheduleRealtime.Update?, _ scheduled: Date, departing: Bool) -> Int? {
        u.flatMap { PlannerNetwork.reportedDelay($0, scheduled.timeIntervalSince1970, departing: departing) }
    }

    /// The ride with the feed's times; nil when the feed says nothing new of it
    private static func refreshed(_ ride: Journey.Ride, _ look: Lookup, cancelled: Cancelled) -> Journey.Ride? {
        var r = ride
        let date = compact(r.serviceDate)
        r.cancelled = cancelled(r.tripId, date)
        let dep = delay(look(r.tripId, date, r.from.stopId ?? "", r.fromSeq), ride.scheduledDeparture, departing: true)
        let arr = delay(look(r.tripId, date, r.to.stopId ?? "", r.toSeq), ride.scheduledArrival, departing: false)
        guard dep != nil || arr != nil else { return r.cancelled == ride.cancelled ? nil : r }
        r.live = true
        r.delay = dep ?? ride.delay
        r.arrivalDelay = arr ?? dep ?? ride.arrivalDelay
        r.departure = ride.scheduledDeparture.addingTimeInterval(Double(r.delay))
        r.arrival = max(r.departure, ride.scheduledArrival.addingTimeInterval(Double(r.arrivalDelay)))
        r.arrivalDelay = Int(r.arrival.timeIntervalSince(ride.scheduledArrival))
        return r
    }

    /// The ride with the feed's times. Where it says nothing any more (the vehicle has passed the stop), the last known ones stay.
    static func updated(_ ride: Journey.Ride, _ look: Lookup, cancelled: Cancelled) -> Journey.Ride {
        refreshed(ride, look, cancelled: cancelled) ?? ride
    }

    /// The whole journey around its rides' new times: when to leave, what each change leaves, when you arrive. `world`: with
    /// the network at hand, a change you won't make whose next way on the plan didn't work out (`ifMissed` unknown) moves the
    /// arrival to that of the next vehicle between the same two stops, carried on as `arriveWith` does. Only the arrival: the
    /// connection keeps what the plan knew, so a journey passed in again is worked out afresh.
    static func updated(_ j: Journey, settings S: PlannerSettings, now: Date = Date(), _ look: Lookup, cancelled: Cancelled, world: (net: PlannerNetwork, book: RouteBook)? = nil) -> Journey {
        let rides: [Journey.Ride?] = j.legs.map { if case .ride(let r) = $0 { refreshed(r, look, cancelled: cancelled) } else { nil } }
        // (a missed change stays worth another look while the feed is silent about the journey's own rides: the next vehicle moves)
        let open = world != nil && j.legs.contains { if case .walk(let w) = $0, w.role != .access, let c = w.connection { c.missed && c.ifMissed == nil } else { false } }
        if !open, rides.allSatisfy({ $0 == nil }) { return j }
        var legs = j.legs, leave = j.departure, previous: Journey.Ride?, arrival = j.arrival, ifMissed: Date?
        for i in legs.indices {
            switch legs[i] {
            case .ride(let r):
                let new = rides[i] ?? r
                legs[i] = .ride(new)
                previous = new
            case .walk(let w):
                guard let c = w.connection, i + 1 < legs.count, case .ride(let old) = legs[i + 1] else {
                    // To the destination
                    if w.role == .egress, let p = previous {
                        var moved = w
                        moved.start = p.arrival
                        legs[i] = .walk(moved)
                        arrival = p.arrival.addingTimeInterval(Double(w.seconds))
                    }
                    continue
                }
                let next = rides[i + 1] ?? old
                var start = w.start
                if let p = previous { start = p.arrival } else {
                    // A later vehicle: first the hurry goes, then you can leave later
                    let shift = Int(next.departure.timeIntervalSince(old.departure))
                    start = w.start.addingTimeInterval(Double(shift > 0 ? max(0, shift - c.needS) : c.needS > 0 ? 0 : shift))
                    // An earlier one can't make you leave in the past: there is less time instead
                    if start < now { start = max(start, min(w.start, now)) }
                    leave = start
                }
                let available = Int(next.departure.timeIntervalSince(start)), margin = available - w.seconds
                // Not even hurrying: the first vehicle as well as one after a change
                let missed = Double(available) < w.leastS(S.hurryFactor)
                if missed {
                    var known = c.ifMissed
                    if known == nil, let p = previous, let world {
                        let fresh = j.legs.indices.map { k in rides[k].map { Journey.Leg.ride($0) } ?? j.legs[k] }
                        known = onwardFrom(world.net, book: world.book, fresh, from: i, [p.arrival], skip: i + 1, look, cancelled: cancelled)[0]
                    }
                    if let m = known { ifMissed = max(ifMissed ?? m, m) }
                }
                let needs = previous != nil && w.metres == 0 && w.stationS == 0 && w.minS == 0 ? 0 : max(0, w.seconds + S.slackS - available)
                // (the seconds inside a station are not walked any faster)
                let pace = needs > 0 && available - w.stationS > S.hurrySlackS ? max(S.walkKmh, Double(w.metres) * 3.6 / Double(available - w.stationS - S.hurrySlackS)) : S.walkKmh
                var moved = w
                moved.start = start
                moved.connection = .init(availableS: available, marginS: margin, needS: needs, hurryKmh: (pace * 10).rounded() / 10,
                                         fragile: previous != nil && needs == 0 && margin < S.fragileMarginS, missed: missed, ifMissed: c.ifMissed)
                legs[i] = .walk(moved)
            }
        }
        // A vehicle you won't catch: you arrive with what comes after it, where that is known
        return Journey(hurry: j.hurry, labels: j.labels, departure: leave, arrival: max(arrival, ifMissed ?? arrival), walkM: j.walkM, walkS: j.walkS, effortS: j.effortS, gainS: j.gainS, legs: legs)
    }

    /// The other vehicles from a ride's stop group to the one it ends at, leaving in this time: soonest first.
    /// `same`: only those between the ride's own two stops (the same platforms), so the walks around it stay true. `own`: the ride itself too.
    static func options(_ net: PlannerNetwork, book: RouteBook, _ ride: Journey.Ride, from: Date, until: Date, _ look: Lookup, cancelled: Cancelled, same: Bool = false, own: Bool = false) -> [Journey.Ride] {
        guard let a = ride.from.stopId.flatMap({ net.data.stopNumber[$0] }).map(Int.init), let b = ride.to.stopId.flatMap({ net.data.stopNumber[$0] }).map(Int.init),
              a < net.n, b < net.n, net.station[a] != net.station[b], until > from else { return [] }
        func at(_ s: Int32, _ end: Int) -> Bool { same ? Int(s) == end : net.station[Int(s)] == net.station[end] }
        let day = ServiceTime.localDay(from), base = ServiceTime.base(day)
        let lo = Int(from.timeIntervalSince1970 - base), hi = Int(until.timeIntervalSince1970 - base)
        func point(_ s: Int) -> JourneyPoint { JourneyPoint(stopId: net.data.stops[s], name: net.name[s], lat: net.lat[s], lon: net.lon[s]) }
        var out: [String: Journey.Ride] = [:]
        let tt = net.timetable(day: day)
        // (between two platforms: only the lines through the first can do)
        let lines = same ? Set(tt.slLine[Int(tt.slOff[a])..<Int(tt.slOff[a + 1])]).map { tt.lines[Int($0)] } : tt.lines
        for line in lines {
            guard let j = line.stops.lastIndex(where: { at($0, b) }), line.flags[j] & 3 != 1,
                  let i = line.stops[..<j].lastIndex(where: { at($0, a) }), line.flags[i] >> 2 != 1 else { continue }
            // Half an hour back: a late one may still be coming
            var t = line.earliest(i, lo - 1800)
            guard t >= 0 else { continue }
            let route = line.route, pattern = route.patterns[line.pattern], ids = route.tripIds()
            while t < line.n, line.start[t] + Int(line.dep[t][i]) <= hi {
                defer { t += 1 }
                guard line.trip[t] < ids.count else { continue }
                let id = ids[line.trip[t]], date = ServiceTime.isoDate(day + line.day[t])
                if !own, id == ride.tripId && date == ride.serviceDate { continue }
                let r = updated(Journey.Ride(
                    line: book.meta[route.routeId] ?? LineRef(routeId: book.canonical(route.routeId), shortName: route.routeId, color: nil, textColor: nil, type: nil),
                    headsign: ScheduleEngine.cleanHeadsign(route.string(Int(pattern.stopHeadsigns[i])) ?? route.string(pattern.headsign)), tripId: id, serviceDate: date,
                    from: point(Int(line.stops[i])), to: point(Int(line.stops[j])), via: line.stops[(i + 1)..<j].map { point(Int($0)) },
                    departure: Date(timeIntervalSince1970: base + Double(line.start[t] + Int(line.dep[t][i]))),
                    arrival: Date(timeIntervalSince1970: base + Double(line.start[t] + Int(line.arr[t][j]))), delay: 0, arrivalDelay: 0, live: false,
                    fromSeq: line.call(i), toSeq: line.call(j), terminus: j == line.stops.count - 1), look, cancelled: cancelled)
                if !r.cancelled, r.departure >= from, r.departure <= until { out["\(id)|\(date)"] = r }
            }
        }
        return out.values.sorted { ($0.departure, $0.tripId) < ($1.departure, $1.tripId) }
    }

    /// How long after the planned vehicle others are still worth naming, and how many of them
    private static let after: TimeInterval = 25 * 60, earlierCount = 1, laterCount = 1
    /// How long after you could be at a later ride's stop its vehicles are looked for, to say when another choice gets you there
    private static let onward: TimeInterval = 30 * 60

    /// For each ride still ahead (by its place in the legs): what else you could take there, sooner or later than planned, each
    /// with when it gets you to the destination (`destinationArrival`). `stops`: every stop whose real times matter to this answer.
    /// No further back than this before a ride: a plan for another day was looked up from now, in today's timetable, and
    /// listed this morning's 08:00 beside Monday's 06:22 (automated testing, 2026-12-19; live.ts `BACK_MS`)
    private static let back: TimeInterval = 4 * 3600
    static func options(_ net: PlannerNetwork, book: RouteBook, _ j: Journey, now: Date, _ look: Lookup, cancelled: Cancelled) -> (found: [Int: [Journey.Ride]], stops: Set<String>) {
        var found: [Int: [Journey.Ride]] = [:], stops = Set<String>(), previous: Journey.Ride?
        for (i, leg) in j.legs.enumerated() {
            guard case .ride(let r) = leg else { continue }
            defer { previous = r }
            stops.formUnion([r.from.stopId, r.to.stopId].compactMap { $0 })
            guard r.departure > now else { continue }
            // At the stop as soon as the vehicle before gets there; at the first one, now
            let all = options(net, book: book, r, from: max(now, previous?.arrival ?? now, r.departure.addingTimeInterval(-back)), until: r.departure.addingTimeInterval(after), look, cancelled: cancelled)
            stops.formUnion(all.compactMap(\.from.stopId))
            // Not the ones a later vehicle overtakes by more than two minutes
            let useful = all.filter { o in !(all + (r.cancelled ? [] : [r])).contains { $0.departure >= o.departure && $0.arrival.addingTimeInterval(120) < o.arrival } }
            let list = Array(useful.filter { $0.departure < r.departure }.suffix(earlierCount) + useful.filter { $0.departure >= r.departure }.prefix(laterCount))
            if !list.isEmpty { found[i] = list }
        }
        for (i, list) in found { found[i] = arriveWith(net, book: book, j, i, list, look, cancelled: cancelled) }
        return (found, stops)
    }

    /// When each of a ride's other vehicles gets you to the destination: no new plan, the journey's walks as they are, and at
    /// every later ride the vehicle that gets you on soonest between that ride's own two stops (on any line; the planned one
    /// counts), caught as a change is in a plan: the walk and the slack after you arrive. Later rides are looked up from when
    /// the first of these vehicles could have you there until `onward` after the last; with nothing to catch in that time it
    /// stays unknown.
    private static func arriveWith(_ net: PlannerNetwork, book: RouteBook, _ j: Journey, _ i: Int, _ options: [Journey.Ride], _ look: Lookup, cancelled: Cancelled) -> [Journey.Ride] {
        let at = onwardFrom(net, book: book, j.legs, from: i + 1, options.map(\.arrival), look, cancelled: cancelled)
        return zip(options, at).map { o, t in
            var o = o
            o.destinationArrival = t
            return o
        }
    }

    /// Where being at the start of leg `k0` at each of these times gets you to the destination, as `arriveWith` tells it
    /// (nil: unknown). `skip`: a ride that can't be taken itself (the vehicle of a change you won't make).
    private static func onwardFrom(_ net: PlannerNetwork, book: RouteBook, _ legs: [Journey.Leg], from k0: Int, _ start: [Date?], skip: Int = -1, _ look: Lookup, cancelled: Cancelled) -> [Date?] {
        let S = PlannerSettings()
        var at = start
        var walkS = 0
        legs: for k in stride(from: k0, to: legs.count, by: 1) {
            switch legs[k] {
            case .walk(let w): walkS = w.seconds
            case .ride(let leg):
                let ready = at.map { $0?.addingTimeInterval(Double(walkS + S.slackS)) }
                let known = ready.compactMap { $0 }
                guard let first = known.min(), let last = known.max() else { break legs }
                var rides = Self.options(net, book: book, leg, from: first, until: last.addingTimeInterval(onward), look, cancelled: cancelled, same: true)
                if !leg.cancelled, k != skip { rides.append(leg) }
                at = ready.map { t in t.flatMap { t in rides.filter { $0.departure >= t }.map(\.arrival).min() } }
                walkS = 0
            }
        }
        // (after the last ride `walkS` is the walk to the destination)
        return at.map { $0?.addingTimeInterval(Double(walkS)) }
    }

    /// The first vehicle has left, or leaves before you can be at its stop even hurrying
    static func missesFirst(_ j: Journey) -> Bool {
        j.legs.contains { if case .walk(let w) = $0 { w.role == .access && w.connection?.missed == true } else { false } }
    }
    private static func hurriesFirst(_ j: Journey) -> Bool {
        j.legs.contains { if case .walk(let w) = $0 { w.role == .access && (w.connection?.needS ?? 0) > 0 } else { false } }
    }

    /// A list's journeys with the feed's times (`live`; nil: as they are), without those not worth offering any more: the
    /// first vehicle can't be caught (it left early), or it now takes hurrying while another one listed gets there as soon
    /// without. `at`: the earliest you leave (now, or the "leave at" time).
    static func listed(_ list: [Journey], settings S: PlannerSettings, at: Date, _ live: (look: Lookup, cancelled: Cancelled)?) -> [Journey] {
        let now = live.map { l in list.map { updated($0, settings: S, now: at, l.look, cancelled: l.cancelled) } } ?? list
        let open = now.filter { !missesFirst($0) }
        let calm = open.filter { !hurriesFirst($0) }
        return open.filter { j in !hurriesFirst(j) || !calm.contains { $0.arrival <= j.arrival } }
    }
}
