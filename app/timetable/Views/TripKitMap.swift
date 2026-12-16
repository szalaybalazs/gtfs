//
//  TripKitMap.swift
//  timetable
//
//  A trip on the shared map (AppMapView): its path, stops (with time callouts when big) and vehicle.
//  Pure data mapping; all rendering and tap handling is AppMapView's, same as the main map's.
//

import SwiftUI
import MapKit

struct TripKitMap: View {
    let trip: Trip
    var vehicle: TripVehicle?
    let path: [CLLocationCoordinate2D]
    let color: Color
    let big: Bool
    let region: MKCoordinateRegion
    /// Opened with something already selected: its sheet covers the lower part
    var covered = 0.0
    /// Interaction off for the minimap (the whole map opens the big one).
    var interactive: Bool
    /// What is selected (the big map's sheet), so its pin grows like on the main map.
    var selection: MapSelection? = nil
    /// A stop or the vehicle was tapped.
    var onSelect: (MapSelection) -> Void
    /// Tapped anywhere that isn't a stop or the vehicle (the minimap uses it to open the big map).
    var onMapTap: (() -> Void)? = nil

    /// The settled view (updated after each pan or zoom) and the map's width, to work out which time labels fit.
    @State private var shown: MKCoordinateRegion?
    @State private var width: CGFloat = 0

    var body: some View {
        mapView
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    private var mapView: some View {
        AppMapView(
            initialRegion: region,
            // Fit again when the path arrives after the stops, so the line is never off screen
            regionID: "\(trip.tripId)|\(path.count > 1)|\(big)",
            covered: covered,
            lines: path.count > 1 ? [MapLine(id: "path", coordinates: path, color: color, width: big ? 5 : 4)] : [],
            stops: stops,
            vehicles: vehicles,
            selectedVehicleId: selection == .vehicle(trip.tripId) ? trip.tripId : nil,
            interactive: interactive,
            showsUserLocation: big,
            showsCompass: big,
            onRegionChange: { shown = $0 },
            onTapStop: { onSelect($0.selection) },
            onTapVehicle: { onSelect($0.selection) },
            onTapMap: onMapTap)
    }

    private var stops: [MapStop] {
        let tint = stopPinTint(routes: trip.route.map { [$0] } ?? [], fallback: color)
        let last = trip.stops.last?.stopSequence
        let all: [MapStop] = trip.stops.compactMap { s in
            guard let la = s.lat, let lo = s.lon else { return nil }
            let sel = MapSelection.station(s.stationId ?? s.stopId, stopId: s.stopId)
            return MapStop(id: "\(s.stopSequence)-\(s.stopId)", coordinate: CLLocationCoordinate2D(latitude: la, longitude: lo), selection: sel,
                           tint: tint, dot: big ? 13 : 8,
                           time: big ? TimeFormat.clock(s.stopSequence == last ? s.arrival : s.departure) : nil,
                           realtime: s.realtime, selected: selection == sel)
        }
        let fits = fittingLabels(all)
        return all.map { s in
            var s = s
            if !fits.contains(s.id) { s.time = nil }
            return s
        }
    }

    /// Time labels that fit: one that would cover another stop's dot or another label is left off until zoomed in further
    /// (worked out in screen points for the settled view). The selected stop first, then in stop order. Since a shown label
    /// never overlaps a dot, it is never drawn under one either; vehicles stay above both (AppMapView's zPriority).
    private func fittingLabels(_ stops: [MapStop]) -> Set<String> {
        let view = shown ?? region
        guard width > 0, view.span.longitudeDelta > 0 else { return [] }
        let west = MKMapPoint(CLLocationCoordinate2D(latitude: view.center.latitude, longitude: view.center.longitude - view.span.longitudeDelta / 2))
        let east = MKMapPoint(CLLocationCoordinate2D(latitude: view.center.latitude, longitude: view.center.longitude + view.span.longitudeDelta / 2))
        let perPoint = (east.x - west.x) / width // map points per screen point
        guard perPoint > 0 else { return [] }
        let pts = stops.map { s -> CGPoint in let m = MKMapPoint(s.coordinate); return CGPoint(x: m.x / perPoint, y: m.y / perPoint) }
        // StopDotContent: the chip hangs centred under the dot, from 9 pt below its centre, ~18 pt tall
        let dotR: CGFloat = 6.5 + 2
        var placed: [CGRect] = []
        var out = Set<String>()
        let order = stops.indices.sorted { (stops[$0].selected ? 0 : 1, $0) < (stops[$1].selected ? 0 : 1, $1) }
        for i in order {
            guard let time = stops[i].time else { continue }
            let w = CGFloat(time.count) * 6.5 + 10 + (stops[i].realtime ? 12 : 0)
            let box = CGRect(x: pts[i].x - w / 2, y: pts[i].y + 9, width: w, height: 18)
            let hitsDot = pts.indices.contains { j in
                j != i && box.intersects(CGRect(x: pts[j].x - dotR, y: pts[j].y - dotR, width: dotR * 2, height: dotR * 2))
            }
            if hitsDot || placed.contains(where: { $0.intersects(box) }) { continue }
            placed.append(box)
            out.insert(stops[i].id)
        }
        return out
    }

    private var vehicles: [MapVehicle] {
        guard let v = vehicle, let la = v.latitude, let lo = v.longitude else { return [] }
        return [MapVehicle(id: trip.tripId, coordinate: CLLocationCoordinate2D(latitude: la, longitude: lo), bearing: v.bearing,
                           line: trip.route)]
    }
}
