//
//  MapViewModel.swift
//  timetable
//
//  Live vehicles (smoothly moving between updates) and stop groups around the visible area.
//

import Foundation
import CoreLocation
import MapKit
import Observation
import TimetableAPI

/// One stretch of the Lines layer: a line + direction, or a part of the trains' or Volán's network.
struct LineFeature {
    let category: LineCategory
    let colorHex: String
    let coordinates: [CLLocationCoordinate2D]
    /// Bounding box, so a view can skip lines far away without walking their points.
    let minLat: Double, maxLat: Double, minLon: Double, maxLon: Double

    init(category: LineCategory, colorHex: String, coordinates: [CLLocationCoordinate2D]) {
        self.category = category; self.colorHex = colorHex; self.coordinates = coordinates
        minLat = coordinates.map(\.latitude).min() ?? 0; maxLat = coordinates.map(\.latitude).max() ?? 0
        minLon = coordinates.map(\.longitude).min() ?? 0; maxLon = coordinates.map(\.longitude).max() ?? 0
    }
}

struct Vehicle: Identifiable, Hashable {
    let id: String
    var coordinate: CLLocationCoordinate2D
    let bearing: Double?
    let label: String?
    let plate: String?
    let model: String?
    let tripId: String?
    let serviceDate: String?
    let headsign: String?
    let route: LineRef?
    /// When the vehicle last reported its position.
    var updated: Foundation.Date? = nil

    static func == (a: Vehicle, b: Vehicle) -> Bool { a.id == b.id && a.coordinate.latitude == b.coordinate.latitude && a.coordinate.longitude == b.coordinate.longitude }
    func hash(into h: inout Hasher) { h.combine(id) }
}

@MainActor
@Observable
final class MapViewModel {
    private(set) var vehicles: [Vehicle] = []
    private(set) var stations: [Station] = []
    private(set) var lines: [LineFeature] = []
    /// The two files `lines` is made of, kept apart so loading one again replaces it instead of adding a second copy
    private var baseLines: [LineFeature] = []
    private var regionalLines: [LineFeature] = []
    private var linesRequested = false
    private var regionalRequested = false

    /// Vehicles are re-fetched this often; they glide to the new spot over the same time.
    static let refreshSeconds: Double = 10

    private let client: GraphQLClient
    init(client: GraphQLClient = Network.shared) { self.client = client }

    func loadVehicles(_ region: MKCoordinateRegion) async {
        // Kept awake by a journey with the screen off (JourneyAwake): nobody sees them
        guard !JourneyAwake.shared.behind else { return }
        // A margin around the view, so a small pan or zooming out already finds its vehicles (wider when close in: there are few)
        let m = max(1.4, min(4, 0.03 / max(region.span.latitudeDelta, 0.001)))
        let bbox = BboxInput(
            minLat: region.center.latitude - region.span.latitudeDelta / 2 * m, minLon: region.center.longitude - region.span.longitudeDelta / 2 * m,
            maxLat: region.center.latitude + region.span.latitudeDelta / 2 * m, maxLon: region.center.longitude + region.span.longitudeDelta / 2 * m)
        guard let fetched = try? await Self.fetchVehicles(bbox, client), !Task.isCancelled else { return }
        let held = Dictionary(vehicles.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        // A vehicle never goes back in time: an older fix than the one already held is ignored
        var next = fetched.map { v -> Vehicle in
            if let old = held[v.id], let o = old.updated, let n = v.updated, n < o { return old }
            return v
        }
        let now = Foundation.Date()
        for v in next { seen[v.id] = now }
        // Those outside the area asked for stay where they were last seen for a while: zooming in and out again finds them
        let (a, b) = (region.span.latitudeDelta / 2 * m, region.span.longitudeDelta / 2 * m)
        let here = Set(next.map(\.id))
        next += vehicles.filter { v in
            !here.contains(v.id) && now.timeIntervalSince(seen[v.id] ?? .distantPast) < 60
                && (abs(v.coordinate.latitude - region.center.latitude) > a || abs(v.coordinate.longitude - region.center.longitude) > b)
        }
        seen = seen.filter { now.timeIntervalSince($0.value) < 60 }
        // The highlighted vehicle stays (and so does its card) even when this response doesn't have it, e.g. it left the fetched area
        if let p = pinnedVehicleId, !next.contains(where: { $0.id == p }), let old = vehicles.first(where: { $0.id == p }) { next.append(old) }
        vehicles = next
    }

    /// Off the main thread: a few hundred vehicles with a date each to parse, every 10 s
    private nonisolated static func fetchVehicles(_ bbox: BboxInput, _ client: GraphQLClient) async throws -> [Vehicle] {
        try await client.fetch(VehiclesQuery(bbox: .some(bbox))).vehiclePositions.compactMap { v in
            guard let v, let lat = v.latitude, let lon = v.longitude else { return nil }
            let route = v.trip?.route.map { r in LineRef(routeId: r.routeId, shortName: r.shortName, color: r.color, textColor: r.textColor, type: r.type?.rawValue) }
            return Vehicle(id: v.id, coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon), bearing: v.bearing, label: v.vehicleLabel,
                           plate: formatPlate(v.vehicleLicensePlate), model: v.vehicleModel, tripId: v.trip?.tripId, serviceDate: v.tripStartDate,
                           headsign: v.trip?.headsign, route: route, updated: v.timestamp.flatMap(APIDate.parse))
        }
    }

    private var seen: [String: Foundation.Date] = [:]

    /// The vehicle the user highlighted; kept across refreshes.
    var pinnedVehicleId: String?

    private var stationCache: [String: Station] = [:]
    /// Circles already fetched: (centre, radius in metres).
    private var fetchedAreas: [(CLLocationCoordinate2D, Double)] = []

    /// Stations accumulate: a view inside an area already fetched costs nothing, and panning back is instant.
    func loadStations(_ region: MKCoordinateRegion) async {
        let c = region.center
        let viewMetres = region.span.latitudeDelta * 111_000 / 2 * 1.3
        let covered = fetchedAreas.contains { area in
            let dLat = (area.0.latitude - c.latitude) * 111_000, dLon = (area.0.longitude - c.longitude) * 111_000 * cos(c.latitude * .pi / 180)
            return (dLat * dLat + dLon * dLon).squareRoot() + viewMetres <= area.1
        }
        if covered { return }
        // From the stored stops snapshot (no network), as wide as the view needs; the API (a smaller circle) only
        // while there is none
        var radius = min(6000, max(800, viewMetres * 2))
        let found: [Station]
        if let local = await StopsSnapshotStore.shared.nearby(c, radius: radius) {
            found = local.map(\.station)
        } else {
            radius = min(1500, radius)
            guard let data = try? await client.fetch(NearbyStationsQuery(lat: c.latitude, lon: c.longitude, radius: radius)) else { return }
            found = data.stationsByRadius.map(Station.init)
        }
        guard !Task.isCancelled else { return }
        for s in found where !s.routes.isEmpty { stationCache[s.stationId] = s }
        fetchedAreas.append((c, radius))
        if fetchedAreas.count > 40 { fetchedAreas.removeFirst() }
        stations = Array(stationCache.values)
    }

    /// Every line's simplified path: from the offline schedule's file, else from the API (the copy is cached for a day).
    func loadLines() async {
        guard !linesRequested else { return }
        linesRequested = true
        // Reading and decoding the whole GeoJSON takes a while: off the main thread
        var parsed = await Task.detached { ScheduleStore.storedLines().map(Self.parseLines) }.value
        if parsed == nil, let bytes = await linesFromAPI() { parsed = await Task.detached { Self.parseLines(bytes) }.value }
        guard let parsed else { return }
        baseLines = parsed
        lines = baseLines + regionalLines
    }

    /// Volán's network: a file of its own, only for those who show it.
    func loadRegionalLines() async {
        guard !regionalRequested else { return }
        regionalRequested = true
        guard let bytes = await ScheduleStore.shared.regionalLines() else { regionalRequested = false; return }
        regionalLines = await Task.detached { Self.parseLines(bytes) }.value
        lines = baseLines + regionalLines
    }

    private func linesFromAPI() async -> Data? {
        let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("route-lines.geojson")
        if let attrs = try? FileManager.default.attributesOfItem(atPath: file.path), let modified = attrs[.modificationDate] as? Foundation.Date,
           Foundation.Date().timeIntervalSince(modified) < 24 * 3600, let data = try? Data(contentsOf: file) {
            return data
        }
        let types: [GraphQLEnum<RouteType>] = [.case(.subway), .case(.tram), .case(.trolleybus), .case(.bus), .case(.ferry), .case(.rail)]
        if let data = try? await client.fetch(RouteLinesQuery(types: .some(types))), !Task.isCancelled {
            try? data.routeLines.write(to: file, atomically: true, encoding: .utf8)
            return data.routeLines.data(using: .utf8)
        }
        // Offline: an older copy is better than no lines; ask again next time
        linesRequested = false
        return try? Data(contentsOf: file)
    }

    private nonisolated static func parseLines(_ bytes: Data) -> [LineFeature] {
        guard let objects = try? MKGeoJSONDecoder().decode(bytes) else { return [] }
        var out: [LineFeature] = []
        for case let feature as MKGeoJSONFeature in objects {
            let props = feature.properties.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
            let color = (props["color"] as? String) ?? "#6b7280"
            let line = LineRef(routeId: props["routeId"] as? String ?? "", shortName: nil, color: color, textColor: nil, type: props["type"] as? String)
            // HÉV, MÁV and Volán lines are marked by the server (their route types alone can't tell them apart)
            let kind: LineCategory? = switch props["kind"] as? String {
                case "hev": .hev
                case "train": .train
                case "regional": .regional
                default: nil
            }
            let category = kind ?? replacesCategory(line) ?? LineCategory.of(line)
            for shape in feature.geometry {
                let polylines: [MKPolyline] = (shape as? MKPolyline).map { [$0] } ?? (shape as? MKMultiPolyline)?.polylines ?? []
                for pl in polylines {
                    var coords = [CLLocationCoordinate2D](repeating: CLLocationCoordinate2D(), count: pl.pointCount)
                    pl.getCoordinates(&coords, range: NSRange(location: 0, length: pl.pointCount))
                    out.append(LineFeature(category: category, colorHex: color, coordinates: coords))
                }
            }
        }
        return out
    }
}
