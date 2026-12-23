//
//  VehicleFinder.swift
//  timetable
//
//  "The vehicle I'm on" as a journey's start (T-82): the vehicles around the phone, those that move with it first (`VehicleMatch`), and
//  the metro trains that left the stations nearby (no positions, and no GPS down there). Only while its page is open.
//

import CoreLocation
import Foundation
import Observation
import TimetableAPI

/// A vehicle picked as the start of a journey.
struct PlanVehicle: Codable, Hashable, Sendable {
    let tripId: String
    /// "2026-12-23"
    let serviceDate: String
    let line: LineRef
    let headsign: String?

    init(tripId: String, serviceDate: String, line: LineRef, headsign: String?) {
        self.tripId = tripId
        // (the vehicles' feed writes it without dashes)
        let d = serviceDate
        self.serviceDate = d.count == 8 && !d.contains("-") ? "\(d.prefix(4))-\(d.dropFirst(4).prefix(2))-\(d.suffix(2))" : d
        self.line = line
        self.headsign = headsign
    }
    var target: TripTarget { TripTarget(tripId: tripId, serviceDate: serviceDate, route: line, headsign: headsign) }
    var aboard: Aboard { Aboard(routeId: line.routeId, tripId: tripId, serviceDate: serviceDate) }
}

@MainActor
@Observable
final class VehicleFinder: NSObject, CLLocationManagerDelegate {
    struct Candidate: Identifiable, Equatable { let id: String; let vehicle: PlanVehicle; let metres: Int; /** the timetable has its trip, so it can be planned from */ let known: Bool }
    struct Train: Identifiable, Equatable { let vehicle: PlanVehicle; let stop: String; let left: Foundation.Date; var id: String { vehicle.tripId } }

    private(set) var found: [Candidate] = []
    /// The first one fits and no other does nearly as well
    private(set) var sure = false
    private(set) var trains: [Train] = []
    private(set) var refused = false
    /// The vehicles couldn't be asked for
    private(set) var failed = false
    /// Asked at least once, with a position
    private(set) var looked = false

    @ObservationIgnored private let manager = CLLocationManager()
    @ObservationIgnored private var track: [VehicleMatch.PhoneFix] = []
    @ObservationIgnored private var reports: [String: [VehicleMatch.VehicleFix]] = [:]
    @ObservationIgnored private var vehicles: [String: Vehicle] = [:]
    @ObservationIgnored private var known: [String: Bool] = [:]
    @ObservationIgnored private var trainsAt: CLLocation?

    private static let every: Duration = .seconds(5)
    /// Around the phone, in metres: further than any report can be from a vehicle it is on
    private static let around = 700.0
    /// Fixes and reports older than this are forgotten: you may have changed since
    private static let keep: TimeInterval = 90
    /// Metro stations within this, and trains that left them up to so long ago
    private static let metroM = 800.0, metroAgo: TimeInterval = 6 * 60

    func run() async {
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.activityType = .otherNavigation
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
        manager.startUpdatingLocation()
        defer { manager.stopUpdatingLocation() }
        // (down in the metro no fix comes: the last known position still says which stations are near)
        if let c = LocationManager.shared.lastKnown { await metro(CLLocation(latitude: c.latitude, longitude: c.longitude)) }
        while !Task.isCancelled {
            if let now = track.last {
                await look(around: CLLocationCoordinate2D(latitude: now.lat, longitude: now.lon))
                guard !Task.isCancelled else { return }
                try? await Task.sleep(for: Self.every)
            } else { try? await Task.sleep(for: .milliseconds(200)) }
        }
    }

    private func look(around c: CLLocationCoordinate2D) async {
        let lat = Self.around / 111_000, lon = lat / cos(c.latitude * .pi / 180)
        let list = try? await MapViewModel.fetchVehicles(BboxInput(minLat: c.latitude - lat, minLon: c.longitude - lon, maxLat: c.latitude + lat, maxLon: c.longitude + lon), Network.shared)
        guard !Task.isCancelled else { return }
        failed = list == nil
        for v in list ?? [] {
            guard v.tripId != nil, v.serviceDate != nil, v.route != nil, let t = v.updated?.timeIntervalSince1970 else { continue }
            // Another trip of the same vehicle is another candidate
            if vehicles[v.id]?.tripId != v.tripId { reports[v.id] = [] }
            vehicles[v.id] = v
            if reports[v.id]?.last?.time ?? 0 < t { reports[v.id, default: []].append(.init(time: t, lat: v.coordinate.latitude, lon: v.coordinate.longitude, bearing: v.bearing)) }
        }
        let old = Foundation.Date().timeIntervalSince1970 - Self.keep
        reports = reports.compactMapValues { let r = $0.filter { $0.time > old }; return r.isEmpty ? nil : r }
        await rank()
        looked = true
        await metro(CLLocation(latitude: c.latitude, longitude: c.longitude))
    }

    private func rank() async {
        let ranked = VehicleMatch.rank(track, reports)
        // One listed above another stays there until that fits clearly better: rows must not change places under a finger
        let place = Dictionary(uniqueKeysWithValues: found.enumerated().map { ($0.element.id, $0.offset) })
        let steady = ranked.sorted { a, b in
            if abs(a.cost - b.cost) < 1, let x = place[a.id], let y = place[b.id] { return x < y }
            return (a.cost, a.id) < (b.cost, b.id)
        }
        var out: [Candidate] = []
        for f in steady.prefix(5) {
            guard let v = vehicles[f.id], let trip = v.tripId, let date = v.serviceDate, let line = v.route else { continue }
            let p = PlanVehicle(tripId: trip, serviceDate: date, line: line, headsign: v.headsign)
            if known[trip] == nil { known[trip] = await ScheduleStore.shared.trip(p.target) != nil }
            out.append(Candidate(id: f.id, vehicle: p, metres: Int(f.metres.rounded()), known: known[trip]!))
        }
        guard !Task.isCancelled else { return }
        if out != found { found = out }
        sure = VehicleMatch.sure(ranked) && out.first?.id == ranked.first?.id
    }

    /// The metro trains that left the stations nearby a moment ago, the last two each way. By the timetable and the real times at hand.
    private func metro(_ here: CLLocation) async {
        guard let near = await StopsSnapshotStore.shared.nearby(here.coordinate, radius: Self.metroM) else { return }
        let stations = near.map(\.station).filter { $0.routes.contains { LineCategory.of($0) == .metro } }
        let stops = Dictionary(stations.flatMap { s in s.platforms.filter { $0.routes.contains { LineCategory.of($0) == .metro } }.map { ($0.stopId, s.name) } }, uniquingKeysWith: { a, _ in a })
        guard !stops.isEmpty else { if !trains.isEmpty { trains = [] }; return }
        let now = Foundation.Date()
        let part = await ScheduleStore.shared.departures(DeparturesRequest(stopIds: stops.keys.sorted(), limit: 200, after: now.addingTimeInterval(-Self.metroAgo), hours: 1))
        guard !Task.isCancelled else { return }
        // Per train the stop it left last, then per way the last two
        var last: [String: Departure] = [:]
        for d in part?.departures ?? [] where d.departure <= now && !d.terminates && d.route.map({ LineCategory.of($0) == .metro }) == true {
            if last[d.tripId].map({ $0.departure < d.departure }) ?? true { last[d.tripId] = d }
        }
        var ways: [String: Int] = [:]
        let list = last.values.sorted { ($0.departure, $0.tripId) > ($1.departure, $1.tripId) }.filter { d in
            let way = "\(d.route!.routeId)|\(d.headsign ?? "")"
            ways[way, default: 0] += 1
            return ways[way]! <= 2
        }.sorted { ($0.route!.shortName ?? "", $0.headsign ?? "", $1.departure) < ($1.route!.shortName ?? "", $1.headsign ?? "", $0.departure) }
        let new = list.map { Train(vehicle: PlanVehicle(tripId: $0.tripId, serviceDate: $0.serviceDate, line: $0.route!, headsign: $0.headsign), stop: stops[$0.stopId] ?? "", left: $0.departure) }
        if new != trains { trains = new }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in refused = status == .denied || status == .restricted }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let new = locations.filter { $0.horizontalAccuracy >= 0 && $0.horizontalAccuracy < 200 && -$0.timestamp.timeIntervalSinceNow < 20 }.map { l in
            VehicleMatch.PhoneFix(time: l.timestamp.timeIntervalSince1970, lat: l.coordinate.latitude, lon: l.coordinate.longitude, accuracy: l.horizontalAccuracy,
                                  speed: l.speed >= 0 ? l.speed : nil, course: l.course >= 0 ? l.course : nil)
        }
        Task { @MainActor in
            for f in new where track.last.map({ f.time > $0.time }) ?? true { track.append(f) }
            track.removeAll { $0.time < Foundation.Date().timeIntervalSince1970 - Self.keep }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}
