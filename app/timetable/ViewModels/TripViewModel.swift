//
//  TripViewModel.swift
//  timetable
//

import CoreLocation
import Foundation
import Observation
import TimetableAPI

@MainActor
@Observable
final class TripViewModel {
    private(set) var trip: Trip?
    private(set) var state: LoadState = .idle
    private(set) var loaded = false
    private(set) var vehicle: TripVehicle?
    private(set) var path: [CLLocationCoordinate2D] = []
    private var pathLoaded = false
    /// "34 min · 12.4 km · 23 stops" and the box around the path and the stops. Worked out here, when the trip or its path
    /// arrives: the page's clock ticks every second, and walking the whole path on each tick was most of its work.
    private(set) var stats: String?
    private(set) var box: GeoBox?
    private var pathMetres: Double?
    private var pathBox: GeoBox?

    private let client: GraphQLClient
    /// The whole trip reloads every 30 s; the vehicle's position every 10 s (it moves, and the map shows it).
    static let refreshSeconds: UInt64 = 30
    static let vehicleSeconds: UInt64 = 10

    init(client: GraphQLClient = Network.shared) {
        self.client = client
    }

    /// What was last known of the trip, or the schedule's version of it, is on screen at once. Then loads, and refreshes until
    /// the task is cancelled: the vehicle every 10 s, the whole trip every 30 s.
    func run(_ target: TripTarget) async {
        await open(target)
        guard !answered else { return await refresh(target.tripId, target.serviceDate) }
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.followSchedule(target) }
            await refresh(target.tripId, target.serviceDate)
            group.cancelAll()
        }
    }

    private struct Last { let trip: Trip; let vehicle: TripVehicle? }
    private static func key(_ tripId: String, _ serviceDate: String) -> String { "trip|\(tripId)|\(serviceDate)" }
    /// The API has answered for this trip
    private var answered = false

    private func open(_ target: TripTarget) async {
        guard trip == nil else { return }
        if let last: Last = await LastAnswers.shared.last(Self.key(target.tripId, target.serviceDate)) {
            guard !Task.isCancelled, trip == nil else { return }
            vehicle = last.vehicle
            show(last.trip)
        } else if let stored = await ScheduleStore.shared.trip(target) {
            guard !Task.isCancelled, trip == nil else { return }
            show(stored)
        }
        guard let shown = trip, path.isEmpty else { return }
        let way = await ScheduleStore.shared.path(shown)
        if !Task.isCancelled, !pathLoaded, way.count > 1 { show(path: way) }
    }

    /// While the API hasn't answered (its server may take 15 s to start) the stops' real times come from /realtime, as the
    /// departures' do. Asked for only when the API is slow.
    private func followSchedule(_ target: TripTarget) async {
        try? await Task.sleep(for: .seconds(1.5))
        guard !Task.isCancelled, !answered, let stops = trip?.stops.map(\.stopId) else { return }
        for await _ in await ScheduleStore.shared.watch(stops) {
            guard !Task.isCancelled, !answered else { return }
            if let stored = await ScheduleStore.shared.trip(target), stored.stops.contains(where: \.realtime), !answered, !Task.isCancelled { show(stored) }
        }
    }

    private func show(_ t: Trip) {
        trip = t
        measure()
        loaded = true
        state = .idle
    }

    private func show(path way: [CLLocationCoordinate2D]) {
        path = way
        if path.count > 1 {
            pathMetres = zip(path, path.dropFirst()).reduce(0) { $0 + Geo.distance($1.0, $1.1) }
            pathBox = path.dropFirst().reduce(GeoBox(path[0].latitude, path[0].longitude)) { $0.including($1.latitude, $1.longitude) }
        }
        measure()
    }

    private func refresh(_ tripId: String, _ serviceDate: String) async {
        var tick: UInt64 = 0
        while !Task.isCancelled {
            if tick % (Self.refreshSeconds / Self.vehicleSeconds) == 0 {
                await load(tripId: tripId, serviceDate: serviceDate)
            } else {
                await refreshVehicle(tripId: tripId, serviceDate: serviceDate)
            }
            tick += 1
            try? await Task.sleep(nanoseconds: Self.vehicleSeconds * 1_000_000_000)
        }
    }

    /// Only the vehicle's position (cheap; the trip's stops don't change between full loads).
    func refreshVehicle(tripId: String, serviceDate: String) async {
        guard loaded else { return }
        let v = (try? await client.fetch(TripVehicleQuery(id: tripId, serviceDate: .some(serviceDate))))?.trip?.vehicle.map(TripVehicle.init)
        if !Task.isCancelled { vehicle = newer(v) }
    }

    /// Where the marker was last put on the stop list, in stop units (2.4: 40 % of the way from the third stop to the
    /// fourth). Not observed: it only steadies what the next tick draws.
    @ObservationIgnored private var shownPos: Double?

    /// A small step back of a reported position is noise: the marker stays where it was. More than a stop back is
    /// believed (web: `steadyPosition`).
    func steady(_ fix: (next: Int, progress: Double)) -> (next: Int, progress: Double) {
        let raw = Double(fix.next - 1) + fix.progress
        if let held = shownPos, raw < held, held - raw <= 1 {
            let k = Int(held.rounded(.down))
            return (k + 1, held - Double(k))
        }
        shownPos = raw
        return fix
    }

    private func measure() {
        guard let trip else { stats = nil; box = nil; return }
        stats = TripView.stats(trip.stops, pathMetres: pathMetres)
        var b = pathBox
        for s in trip.stops { if let la = s.lat, let lo = s.lon { b = (b ?? GeoBox(la, lo)).including(la, lo) } }
        box = b
    }

    /// A report older than the one held is ignored, like on the map
    private func newer(_ v: TripVehicle?) -> TripVehicle? {
        guard let v else { return vehicle }
        if let o = vehicle?.updated, let n = v.updated, n < o { return vehicle }
        return v
    }

    func load(tripId: String, serviceDate: String) async {
        // a retry after a failure keeps the error up, so the page does not swap views every refresh while offline
        if !loaded, state.errorMessage == nil { state = .loading }
        do {
            let data = try await client.fetch(TripQuery(id: tripId, serviceDate: .some(serviceDate)))
            guard !Task.isCancelled else { return }
            answered = true
            // (a trip the API no longer knows stays as the schedule has it)
            if let t = data.trip.map(Trip.init) { show(t) } else if trip == nil { loaded = true; state = .idle }
            // Vehicle is separate and non-fatal: the trip shows even if this part fails
            vehicle = newer((try? await client.fetch(TripVehicleQuery(id: tripId, serviceDate: .some(serviceDate))))?.trip?.vehicle.map(TripVehicle.init))
            if let trip, data.trip != nil { await LastAnswers.shared.save(Last(trip: trip, vehicle: vehicle), Self.key(tripId, serviceDate)) }
            // Asked again at the next refresh after a failure or a cancelled load (leaving the page mid-request):
            // only an answer settles it
            if !pathLoaded, let d = try? await client.fetch(TripPathQuery(id: tripId, serviceDate: .some(serviceDate))), !Task.isCancelled {
                pathLoaded = true
                let points: [Coordinates?] = (d.trip?.path?.coordinates ?? nil) ?? []
                let way = points.compactMap { p -> CLLocationCoordinate2D? in
                    guard let c = p?.values, c.count >= 2 else { return nil }
                    return CLLocationCoordinate2D(latitude: c[1], longitude: c[0])
                }
                if way.count > 1 || path.isEmpty { show(path: way) }
            }
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            if !loaded { trip = nil; measure() }
            state = .failure(error)
        }
    }
}

/// The smallest box of latitudes and longitudes around some points.
struct GeoBox: Equatable {
    var minLat: Double, maxLat: Double, minLon: Double, maxLon: Double

    init(_ lat: Double, _ lon: Double) { minLat = lat; maxLat = lat; minLon = lon; maxLon = lon }

    func including(_ lat: Double, _ lon: Double) -> GeoBox {
        var b = self
        b.minLat = min(minLat, lat); b.maxLat = max(maxLat, lat)
        b.minLon = min(minLon, lon); b.maxLon = max(maxLon, lon)
        return b
    }
}
