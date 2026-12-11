//
//  JourneyLive.swift
//  timetable
//
//  A journey being looked at, kept true: its rides' real times, what that does to the walks and changes between them, and the
//  other vehicles that go the same way. Mirrors shared/src/planner/live.ts.
//

import Foundation

enum JourneyLive {
    /// What the feed says of a trip at a stop (trip id, service date without dashes, stop id)
    typealias Lookup = (String, String, String) -> ScheduleRealtime.Update?

    private static func compact(_ date: String) -> String { date.replacingOccurrences(of: "-", with: "") }

    private static func delay(_ u: ScheduleRealtime.Update?, _ scheduled: Date, departing: Bool) -> Int? {
        guard let u else { return nil }
        if let t = departing ? u.departureTime : u.arrivalTime { return Int((Double(t) - scheduled.timeIntervalSince1970).rounded()) }
        return departing ? u.departureDelay ?? u.arrivalDelay : u.arrivalDelay ?? u.departureDelay
    }

    /// The ride with the feed's times. Where it says nothing any more (the vehicle has passed the stop), the last known ones stay.
    static func updated(_ ride: Journey.Ride, _ look: Lookup, cancelled: (String, String) -> Bool) -> Journey.Ride {
        var r = ride
        let date = compact(r.serviceDate)
        r.cancelled = cancelled(r.tripId, date)
        let dep = delay(look(r.tripId, date, r.from.stopId ?? ""), ride.scheduledDeparture, departing: true)
        let arr = delay(look(r.tripId, date, r.to.stopId ?? ""), ride.scheduledArrival, departing: false)
        guard dep != nil || arr != nil else { return r }
        r.live = true
        r.delay = dep ?? ride.delay
        r.arrivalDelay = arr ?? dep ?? ride.arrivalDelay
        r.departure = ride.scheduledDeparture.addingTimeInterval(Double(r.delay))
        r.arrival = max(r.departure, ride.scheduledArrival.addingTimeInterval(Double(r.arrivalDelay)))
        r.arrivalDelay = Int(r.arrival.timeIntervalSince(ride.scheduledArrival))
        return r
    }

    /// The whole journey around its rides' new times: when to leave, what each change leaves, when you arrive.
    static func updated(_ j: Journey, settings S: PlannerSettings, now: Date = Date(), _ look: Lookup, cancelled: (String, String) -> Bool) -> Journey {
        var legs = j.legs, leave = j.departure, previous: Journey.Ride?, arrival = j.arrival, ifMissed: Date?
        for i in legs.indices {
            switch legs[i] {
            case .ride(let r):
                let new = updated(r, look, cancelled: cancelled)
                legs[i] = .ride(new)
                previous = new
            case .walk(let w):
                guard let c = w.connection, i + 1 < legs.count, case .ride(let old) = legs[i + 1] else {
                    // To the destination
                    if w.role == .egress, let p = previous {
                        legs[i] = .walk(.init(role: w.role, from: w.from, to: w.to, metres: w.metres, seconds: w.seconds, start: p.arrival, connection: nil))
                        arrival = p.arrival.addingTimeInterval(Double(w.seconds))
                    }
                    continue
                }
                let next = updated(old, look, cancelled: cancelled)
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
                if previous != nil, Double(available) < Double(w.seconds) / S.hurryFactor, let m = c.ifMissed { ifMissed = max(ifMissed ?? m, m) }
                let needs = previous != nil && w.metres == 0 ? 0 : max(0, w.seconds + S.slackS - available)
                let pace = needs > 0 && available > S.hurrySlackS ? max(S.walkKmh, Double(w.metres) * 3.6 / Double(available - S.hurrySlackS)) : S.walkKmh
                legs[i] = .walk(.init(role: w.role, from: w.from, to: w.to, metres: w.metres, seconds: w.seconds, start: start,
                                      connection: .init(availableS: available, marginS: margin, needS: needs, hurryKmh: (pace * 10).rounded() / 10,
                                                        fragile: previous != nil && needs == 0 && margin < S.fragileMarginS, ifMissed: c.ifMissed)))
            }
        }
        // A change that won't work out: you arrive with what comes after it, where that is known
        return Journey(hurry: j.hurry, labels: j.labels, departure: leave, arrival: max(arrival, ifMissed ?? arrival), walkM: j.walkM, walkS: j.walkS, effortS: j.effortS, gainS: j.gainS, legs: legs)
    }

    /// The other vehicles from a ride's stop group to the one it ends at, leaving in this time: soonest first.
    static func options(_ net: PlannerNetwork, book: RouteBook, _ ride: Journey.Ride, from: Date, until: Date, _ look: Lookup, cancelled: (String, String) -> Bool) -> [Journey.Ride] {
        guard let a = ride.from.stopId.flatMap({ net.data.stopNumber[$0] }).map(Int.init), let b = ride.to.stopId.flatMap({ net.data.stopNumber[$0] }).map(Int.init),
              a < net.n, b < net.n, net.station[a] != net.station[b], until > from else { return [] }
        let day = ServiceTime.localDay(from), base = ServiceTime.base(day)
        let lo = Int(from.timeIntervalSince1970 - base), hi = Int(until.timeIntervalSince1970 - base)
        func point(_ s: Int) -> JourneyPoint { JourneyPoint(stopId: net.data.stops[s], name: net.name[s], lat: net.lat[s], lon: net.lon[s]) }
        var out: [String: Journey.Ride] = [:]
        for line in net.timetable(day: day).lines {
            guard let j = line.stops.lastIndex(where: { net.station[Int($0)] == net.station[b] }), line.flags[j] & 3 != 1,
                  let i = line.stops[..<j].lastIndex(where: { net.station[Int($0)] == net.station[a] }), line.flags[i] >> 2 != 1 else { continue }
            // Half an hour back: a late one may still be coming
            var t = line.earliest(i, lo - 1800)
            guard t >= 0 else { continue }
            let route = line.route, pattern = route.patterns[line.pattern], ids = route.tripIds()
            while t < line.n, line.start[t] + Int(line.dep[t][i]) <= hi {
                defer { t += 1 }
                guard line.trip[t] < ids.count else { continue }
                let id = ids[line.trip[t]], date = ServiceTime.isoDate(day + line.day[t])
                if id == ride.tripId && date == ride.serviceDate { continue }
                let r = updated(Journey.Ride(
                    line: book.meta[route.routeId] ?? LineRef(routeId: book.canonical(route.routeId), shortName: route.routeId, color: nil, textColor: nil, type: nil),
                    headsign: ScheduleEngine.cleanHeadsign(route.string(Int(pattern.stopHeadsigns[i])) ?? route.string(pattern.headsign)), tripId: id, serviceDate: date,
                    from: point(Int(line.stops[i])), to: point(Int(line.stops[j])), via: line.stops[(i + 1)..<j].map { point(Int($0)) },
                    departure: Date(timeIntervalSince1970: base + Double(line.start[t] + Int(line.dep[t][i]))),
                    arrival: Date(timeIntervalSince1970: base + Double(line.start[t] + Int(line.arr[t][j]))), delay: 0, arrivalDelay: 0, live: false), look, cancelled: cancelled)
                if !r.cancelled, r.departure >= from, r.departure <= until { out["\(id)|\(date)"] = r }
            }
        }
        return out.values.sorted { ($0.departure, $0.tripId) < ($1.departure, $1.tripId) }
    }

    /// How long after the planned vehicle others are still worth naming, and how many of them
    private static let after: TimeInterval = 25 * 60, earlierCount = 3, laterCount = 2

    /// For each ride still ahead (by its place in the legs): what else you could take there, sooner or later than planned.
    /// `stops`: every stop whose real times matter to this answer.
    static func options(_ net: PlannerNetwork, book: RouteBook, _ j: Journey, now: Date, _ look: Lookup, cancelled: (String, String) -> Bool) -> (found: [Int: [Journey.Ride]], stops: Set<String>) {
        var found: [Int: [Journey.Ride]] = [:], stops = Set<String>(), previous: Journey.Ride?
        for (i, leg) in j.legs.enumerated() {
            guard case .ride(let r) = leg else { continue }
            defer { previous = r }
            stops.formUnion([r.from.stopId, r.to.stopId].compactMap { $0 })
            guard r.departure > now else { continue }
            // At the stop as soon as the vehicle before gets there; at the first one, now
            let all = options(net, book: book, r, from: max(now, previous?.arrival ?? now), until: r.departure.addingTimeInterval(after), look, cancelled: cancelled)
            stops.formUnion(all.compactMap(\.from.stopId))
            // Not the ones a later vehicle overtakes by more than two minutes
            let useful = all.filter { o in !(all + (r.cancelled ? [] : [r])).contains { $0.departure >= o.departure && $0.arrival.addingTimeInterval(120) < o.arrival } }
            let list = Array(useful.filter { $0.departure < r.departure }.suffix(earlierCount) + useful.filter { $0.departure >= r.departure }.prefix(laterCount))
            if !list.isEmpty { found[i] = list }
        }
        return (found, stops)
    }
}
