//
//  WalkRouter.swift
//  timetable
//
//  The walks at a planned journey's ends (to the first stop, from the last one, walking all the way), measured along Apple
//  Maps' walking routes. A plan is made with what is known, the walks it uses are measured, and it is planned again with
//  them (PlannerViewModel). Between stops the schedule's walks file is used (PlannerNetwork.applyWalks). Web: the same with
//  an OpenStreetMap router (shared/src/planner/walks.ts). The routes' lines are kept for the journey's map (`path`), which
//  asks for the walks between stops too.
//

import CoreLocation
import Foundation
import MapKit

/// A metro platform's exit with the seconds between them
struct PlatformExit: Sendable { let exit: JourneyExit; let out: Int; let into: Int }

actor WalkRouter {
    static let shared = WalkRouter()

    /// Metres by "from>to" (a stop as `s:<id>`, a point to ~10 m); NaN: Apple Maps found no route (estimated then)
    private var metres: [String: Double] = [:]
    /// The routes' lines by the same key, for the map
    private var lines: [String: [CLLocationCoordinate2D]] = [:]
    /// Throttled or offline: no request until then
    private var pausedUntil = Date.distantPast
    private static let maxKept = 1000
    /// Apple allows about 50 requests a minute: a plan asks for a dozen at most
    private static let perRound = 12

    private static func end(_ p: JourneyPoint) -> String { p.stopId.map { "s:\($0)" } ?? String(format: "%.4f,%.4f", p.lat, p.lon) }
    private static func key(_ a: JourneyPoint, _ b: JourneyPoint) -> String { "\(end(a))>\(end(b))" }
    /// What a walk is along the streets between, and its key: a metro platform's exit where it uses one (`e:<its key>`),
    /// not the platform's point
    private static func ends(_ w: Journey.Walk) -> (key: String, a: JourneyPoint, b: JourneyPoint) {
        let a = w.fromExit.map { JourneyPoint(lat: $0.lat, lon: $0.lon) } ?? w.from, b = w.toExit.map { JourneyPoint(lat: $0.lat, lon: $0.lon) } ?? w.to
        return ("\(w.fromExit.map { "e:\($0.key)" } ?? end(a))>\(w.toExit.map { "e:\($0.key)" } ?? end(b))", a, b)
    }

    /// What is known for a query's ends, as `JourneyQuery.walks`
    func known(from: JourneyPoint, to: JourneyPoint) -> KnownWalks {
        var w = KnownWalks()
        let a = Self.end(from), b = Self.end(to)
        for (k, m) in metres where !m.isNaN {
            guard let sep = k.firstIndex(of: ">") else { continue }
            let x = k[..<sep], y = k[k.index(after: sep)...]
            // (a stop by its id, a metro exit by its key)
            if x == a, y.hasPrefix("s:") || y.hasPrefix("e:") { w.access[String(y.dropFirst(2))] = m }
            if y == b, x.hasPrefix("s:") || x.hasPrefix("e:") { w.egress[String(x.dropFirst(2))] = m }
        }
        if let m = metres["\(a)>\(b)"], !m.isNaN { w.direct = m }
        return w
    }

    /// Besides the exit a plan chose by the straight line, this many of a platform's next best ones are measured, so the best one by the
    /// streets is found; so many of them in one round
    private static let otherExits = 3, othersPerRound = 9
    /// Seconds a straight metre takes, about: only to tell which exits are worth measuring
    private static let secPerM = 1.3 * 3.6 / 5

    /// The exits of a platform worth measuring to or from a place, by the straight line and their seconds
    private static func worth(_ exits: [PlatformExit], _ p: JourneyPoint, entering: Bool) -> [JourneyPoint] {
        exits.map { (e: $0.exit, s: PlannerNetwork.metres(p.lat, p.lon, $0.exit.lat, $0.exit.lon) * secPerM + Double(entering ? $0.into : $0.out)) }
            .sorted { $0.s < $1.s }.prefix(otherExits + 1).map { JourneyPoint(lat: $0.e.lat, lon: $0.e.lon) }
    }

    /// Measures the walks at the ends of these journeys that aren't measured yet, and those to the next best metro exits (`exits`: by
    /// platform); true when something was learnt.
    func measure(_ journeys: [Journey], exits: [String: [PlatformExit]] = [:]) async -> Bool {
        guard Date() >= pausedUntil else { return false }
        var wanted: [(String, JourneyPoint, JourneyPoint)] = []
        for j in journeys {
            for case .walk(let w) in j.legs where w.role != .transfer && w.metres > 0 {
                let (k, a, b) = Self.ends(w)
                if metres[k] == nil, !wanted.contains(where: { $0.0 == k }) { wanted.append((k, a, b)) }
            }
        }
        var others: [(String, JourneyPoint, JourneyPoint)] = []
        for j in journeys {
            for case .walk(let w) in j.legs where w.role != .transfer && w.metres > 0 {
                func add(_ k: String, _ a: JourneyPoint, _ b: JourneyPoint) {
                    if metres[k] == nil, !wanted.contains(where: { $0.0 == k }), !others.contains(where: { $0.0 == k }) { others.append((k, a, b)) }
                }
                if w.fromExit != nil, let list = w.from.stopId.flatMap({ exits[$0] }) {
                    for e in Self.worth(list, w.to, entering: false) { add("e:\(PlannerExits.key(e.lat, e.lon))>\(Self.end(w.to))", e, w.to) }
                }
                if w.toExit != nil, let list = w.to.stopId.flatMap({ exits[$0] }) {
                    for e in Self.worth(list, w.from, entering: true) { add("\(Self.end(w.from))>e:\(PlannerExits.key(e.lat, e.lon))", w.from, e) }
                }
            }
        }
        wanted = Array(wanted.prefix(Self.perRound)) + others.prefix(Self.othersPerRound)
        guard !wanted.isEmpty else { return false }
        if metres.count + wanted.count > Self.maxKept { metres = [:]; lines = [:] }
        var learnt = false
        // Three at a time
        await withTaskGroup(of: (String, Found).self) { group in
            var next = wanted.makeIterator()
            func add() {
                guard let (k, a, b) = next.next() else { return }
                group.addTask { (k, await Self.walk(a, b)) }
            }
            for _ in 0..<3 { add() }
            for await (k, found) in group {
                if found.failed { pausedUntil = Date().addingTimeInterval(120) }
                else {
                    metres[k] = found.metres ?? .nan
                    lines[k] = found.line
                    if found.metres != nil { learnt = true }
                }
                if !found.failed { add() }
            }
        }
        return learnt
    }

    /// The line of a walk for the map, from one end to the other: Apple Maps' walking route, asked for now unless it was
    /// measured before. Nil when there is no route or it can't be asked (throttled, offline): the map draws a straight line.
    func path(from a: JourneyPoint, to b: JourneyPoint) async -> [CLLocationCoordinate2D]? { await path(Self.key(a, b), a, b) }

    /// The same for a journey's walk: between the exits it uses, where a metro platform is at an end (the caller joins the
    /// exit and the platform)
    func path(_ w: Journey.Walk) async -> [CLLocationCoordinate2D]? {
        let (k, a, b) = Self.ends(w)
        return await path(k, a, b)
    }

    private func path(_ k: String, _ a: JourneyPoint, _ b: JourneyPoint) async -> [CLLocationCoordinate2D]? {
        var line = lines[k]
        if line == nil {
            guard metres[k]?.isNaN != true, Date() >= pausedUntil else { return nil }
            let found = await Self.walk(a, b)
            if found.failed { pausedUntil = Date().addingTimeInterval(120) }
            guard let l = found.line else { return nil }
            if lines.count >= Self.maxKept { lines = [:] }
            lines[k] = l
            line = l
        }
        guard let line, line.count > 1 else { return nil }
        // The route starts and ends on the nearest street: the ends themselves close the gap to the markers
        return [CLLocationCoordinate2D(latitude: a.lat, longitude: a.lon)] + line + [CLLocationCoordinate2D(latitude: b.lat, longitude: b.lon)]
    }

    private typealias Found = (metres: Double?, line: [CLLocationCoordinate2D]?, failed: Bool)

    /// Apple's walking route: metres and its line, nil when there is none; failed when it couldn't be asked (throttled, offline)
    private static func walk(_ a: JourneyPoint, _ b: JourneyPoint) async -> Found {
        let request = MKDirections.Request()
        request.source = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: a.lat, longitude: a.lon)))
        request.destination = MKMapItem(placemark: MKPlacemark(coordinate: CLLocationCoordinate2D(latitude: b.lat, longitude: b.lon)))
        request.transportType = .walking
        do {
            guard let route = try await MKDirections(request: request).calculate().routes.first else { return (nil, nil, false) }
            var line = [CLLocationCoordinate2D](repeating: kCLLocationCoordinate2DInvalid, count: route.polyline.pointCount)
            route.polyline.getCoordinates(&line, range: NSRange(location: 0, length: line.count))
            return (route.distance, line, false)
        } catch let e as MKError where e.code == .directionsNotFound {
            return (nil, nil, false)
        } catch {
            return (nil, nil, true)
        }
    }
}
