//
//  JourneyEarlier.swift
//  timetable
//
//  The vehicles before the one a started journey waits for (T-71): those that have left, for when you got on one of them, and
//  those still to leave sooner than the one chosen. They are named backwards from the one chosen, a few at a time: with the
//  departure an hour away, the ones just before it are what you may have caught, not the ones leaving now. Each goes on from where it is left with a plan of its own: a plan from the
//  stop would skip a vehicle that a later one makes up for, and that may be the one you are on. Mirrors
//  shared/src/planner/earlier.ts.
//

import Foundation

enum JourneyEarlier {
    /// How long ago a vehicle may have left
    static let back: TimeInterval = 20 * 60
    /// How many ways off it are tried
    private static let ways = 4
    /// How many more each "Earlier departures" names
    static let page = 3

    /// `rest`: from the change on, as a plan from its stop would be
    struct Found: Sendable { let rest: Journey; let left: Bool }

    /// `firsts`: the first rides of the plans at hand, for the stops worth going to; `q`: what a plan to the destination is
    /// asked with (its start isn't used); `shown`: how many are wanted, counted back from the one chosen. `list`: soonest
    /// first; `more`: there are sooner ones.
    static func rides(_ net: PlannerNetwork, book: RouteBook, _ j: Journey, at: Int, now: Date, firsts: [Journey.Ride], _ q: JourneyQuery, delays: PlannerDelays?,
                      _ look: JourneyLive.Lookup, cancelled: JourneyLive.Cancelled, shown: Int = page) -> (list: [Found], more: Bool) {
        guard let ride = j.ride(at: at), let start = j.restFrom(at, now) else { return ([], false) }
        func station(_ p: JourneyPoint) -> Int? { p.stopId.flatMap { net.data.stopNumber[$0] }.map { Int(net.station[Int($0)]) } }
        func id(_ r: Journey.Ride) -> String { "\(r.tripId)|\(r.serviceDate)" }
        let here = station(ride.from)
        var to: [(station: Int?, ride: Journey.Ride)] = []
        for r in [ride] + firsts where to.count < ways && station(r.from) == here {
            let end = station(r.to)
            if !to.contains(where: { $0.station == end }) { to.append((end, r)) }
        }
        /// Per vehicle: where it can be left
        var found: [String: [Journey.Ride]] = [:]
        for way in to {
            for r in JourneyLive.options(net, book: book, way.ride, from: now.addingTimeInterval(-back), until: max(now, start.departAt), look, cancelled: cancelled, own: true)
            // (one that has left counts even if the rides before would have come too late for it: you may have got there otherwise)
            where id(r) != id(ride) && (r.departure <= now || (r.departure >= start.there && r.departure < ride.departure)) { found[id(r), default: []].append(r) }
        }
        let all = found.values.sorted { ($0[0].departure, $0[0].tripId) < ($1[0].departure, $1[0].tripId) }
        // The last ones before the one chosen
        let list = all.suffix(max(0, shown)).compactMap { rides -> Found? in
            // (one that would be there by now is no journey to go on with)
            rides.compactMap { onward(net, book: book, $0, now: now, q, delays: delays) }.min { ($0.arrival, $0.rides.count) < ($1.arrival, $1.rides.count) }
                .flatMap { $0.arrival > now ? Found(rest: $0, left: rides[0].departure <= now) : nil }
        }
        return (list, all.count > shown)
    }

    /// On this vehicle, and from where it is left the soonest way on
    private static func onward(_ net: PlannerNetwork, book: RouteBook, _ r: Journey.Ride, now: Date, _ q: JourneyQuery, delays: PlannerDelays?) -> Journey? {
        let slack = q.settings.slackS, start = r.departure.addingTimeInterval(-Double(slack))
        func still(_ role: Journey.Walk.Role, _ p: JourneyPoint, _ start: Date, _ c: Journey.Connection? = nil) -> Journey.Leg {
            .walk(.init(role: role, from: p, to: p, metres: 0, seconds: 0, start: start, connection: c))
        }
        func journey(_ legs: [Journey.Leg], _ arrival: Date, _ metres: Int = 0, _ seconds: Int = 0) -> Journey {
            Journey(hurry: false, labels: [], departure: start, arrival: arrival, walkM: metres, walkS: seconds, effortS: 0, gainS: nil, legs: legs)
        }
        let on = [still(.access, r.from, start, .init(availableS: slack, marginS: slack, needS: 0, hurryKmh: q.settings.walkKmh, fragile: false)), .ride(r)]
        if let s = r.to.stopId, q.toStops.contains(s) { return journey(on + [still(.egress, r.to, r.arrival)], r.arrival) }
        var next = q
        next.from = r.to
        next.fromStops = Set([r.to.stopId].compactMap { $0 })
        next.walks = KnownWalks()
        next.settings.alternatives = false
        guard let best = JourneyPlanner.plan(net, book: book, next, departAt: r.arrival, delays: delays)
            .filter({ !$0.rides.contains { $0.tripId == r.tripId } }).min(by: { ($0.arrival, $0.rides.count) < ($1.arrival, $1.rides.count) }) else { return nil }
        if best.rides.isEmpty, case .walk(let w)? = best.legs.first {
            return journey(on + [.walk(.init(role: .egress, from: w.from, to: w.to, metres: w.metres, seconds: w.seconds, start: r.arrival, connection: nil))],
                           r.arrival.addingTimeInterval(Double(w.seconds)), w.metres, w.seconds)
        }
        return journey(on + [still(.transfer, r.to, r.arrival), .ride(r)], r.arrival).with(rest: best, at: 3, now)
    }
}
