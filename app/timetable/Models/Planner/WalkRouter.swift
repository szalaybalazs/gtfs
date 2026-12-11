//
//  WalkRouter.swift
//  timetable
//
//  The walks at a planned journey's ends (to the first stop, from the last one, walking all the way), measured along Apple
//  Maps' walking routes. A plan is made with what is known, the walks it uses are measured, and it is planned again with
//  them (PlannerViewModel). Between stops the schedule's walks file is used (PlannerNetwork.applyWalks). Web: the same with
//  an OpenStreetMap router (shared/src/planner/walks.ts).
//

import CoreLocation
import Foundation
import MapKit

actor WalkRouter {
    static let shared = WalkRouter()

    /// Metres by "from>to" (a stop as `s:<id>`, a point to ~10 m); NaN: Apple Maps found no route (estimated then)
    private var metres: [String: Double] = [:]
    /// Throttled or offline: no request until then
    private var pausedUntil = Date.distantPast
    private static let maxKept = 1000
    /// Apple allows about 50 requests a minute: a plan asks for a dozen at most
    private static let perRound = 12

    private static func end(_ p: JourneyPoint) -> String { p.stopId.map { "s:\($0)" } ?? String(format: "%.4f,%.4f", p.lat, p.lon) }
    private static func key(_ a: JourneyPoint, _ b: JourneyPoint) -> String { "\(end(a))>\(end(b))" }

    /// What is known for a query's ends, as `JourneyQuery.walks`
    func known(from: JourneyPoint, to: JourneyPoint) -> KnownWalks {
        var w = KnownWalks()
        let a = Self.end(from), b = Self.end(to)
        for (k, m) in metres where !m.isNaN {
            guard let sep = k.firstIndex(of: ">") else { continue }
            let x = k[..<sep], y = k[k.index(after: sep)...]
            if x == a, y.hasPrefix("s:") { w.access[String(y.dropFirst(2))] = m }
            if y == b, x.hasPrefix("s:") { w.egress[String(x.dropFirst(2))] = m }
        }
        if let m = metres["\(a)>\(b)"], !m.isNaN { w.direct = m }
        return w
    }

    /// Measures the walks at the ends of these journeys that aren't measured yet; true when something was learnt.
    func measure(_ journeys: [Journey]) async -> Bool {
        guard Date() >= pausedUntil else { return false }
        var wanted: [(String, JourneyPoint, JourneyPoint)] = []
        for j in journeys {
            for case .walk(let w) in j.legs where w.role != .transfer {
                let k = Self.key(w.from, w.to)
                if metres[k] == nil, !wanted.contains(where: { $0.0 == k }) { wanted.append((k, w.from, w.to)) }
            }
        }
        guard !wanted.isEmpty else { return false }
        if metres.count + wanted.count > Self.maxKept { metres = [:] }
        var learnt = false
        // Three at a time
        await withTaskGroup(of: (String, Double?, Bool).self) { group in
            var next = wanted.prefix(Self.perRound).makeIterator()
            func add() {
                guard let (k, a, b) = next.next() else { return }
                group.addTask { await Self.walk(a, b).map { (k, $0.metres, $0.failed) } ?? (k, nil, true) }
            }
            for _ in 0..<3 { add() }
            for await (k, m, failed) in group {
                if failed { pausedUntil = Date().addingTimeInterval(120) }
                else {
                    metres[k] = m ?? .nan
                    if m != nil { learnt = true }
                }
                if !failed { add() }
            }
        }
        return learnt
    }

    /// Apple's walking route: metres, nil when there is none; failed when it couldn't be asked (throttled, offline)
    private static func walk(_ a: JourneyPoint, _ b: JourneyPoint) async -> (metres: Double?, failed: Bool)? {
        let request = MKDirections.Request()
        request.source = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: a.lat, longitude: a.lon)))
        request.destination = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: b.lat, longitude: b.lon)))
        request.transportType = .walking
        do {
            let route = try await MKDirections(request: request).calculate().routes.first
            return (route.map(\.distance), false)
        } catch let e as MKError where e.code == .directionsNotFound {
            return (nil, false)
        } catch {
            return (nil, true)
        }
    }
}
