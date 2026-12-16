//
//  TripMap.swift
//  timetable
//
//  The trip's mini map and its full-screen version (web/src/pages/TripPage.tsx).
//

import SwiftUI
import MapKit

/// "Mercedes-Benz Citaro C2G (C2-C4 szerz)" -> "Mercedes-Benz Citaro C2G"
func vehicleName(_ model: String?) -> String? {
    guard let model else { return nil }
    let clean = model.replacingOccurrences(of: #"\s*\([^)]*\)\s*"#, with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces)
    return clean.isEmpty ? nil : clean
}

/// The path, the stops (`box`, measured once by the trip's model) and the vehicle, with some room around them.
private func tripRegion(_ box: GeoBox?, vehicle: TripVehicle?) -> MKCoordinateRegion? {
    var b = box
    if let v = vehicle, let la = v.latitude, let lo = v.longitude { b = (b ?? GeoBox(la, lo)).including(la, lo) }
    guard let b else { return nil }
    return MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: (b.minLat + b.maxLat) / 2, longitude: (b.minLon + b.maxLon) / 2),
        span: MKCoordinateSpan(latitudeDelta: max((b.maxLat - b.minLat) * 1.3, 0.004), longitudeDelta: max((b.maxLon - b.minLon) * 1.3, 0.004)))
}

struct TripMiniMap: View {
    let trip: Trip
    var vehicle: TripVehicle?
    let path: [CLLocationCoordinate2D]
    /// Around the path and the stops
    let box: GeoBox?
    let color: Color
    @State private var full = false
    /// What was tapped on the small map: the big one opens with it already selected.
    @State private var picked: MapSelection?

    var body: some View {
        if let region = tripRegion(box, vehicle: vehicle) {
            TripKitMap(trip: trip, vehicle: vehicle, path: path, color: color, big: false, region: region, interactive: false) {
                picked = $0; full = true
            } onMapTap: {
                // A tap on the map itself: nothing selected (a stop picked earlier must not come back)
                picked = nil
                full = true
            }
            .frame(height: 180)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .accessibilityLabel(tr("Trip map"))
            .accessibilityAddTraits(.isButton)
            .sheet(isPresented: $full) {
                NavigationStack {
                    TripFullMap(trip: trip, vehicle: vehicle, path: path, color: color, region: region, initial: picked)
                        .transitDestinations()
                        // No header: the system's X in the corner instead of a "Close" button
                        .toolbar(.hidden, for: .navigationBar)
                        .fullMapClose { full = false }
                }
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
            }
        }
    }
}

private struct TripFullMap: View {
    let trip: Trip
    let vehicle: TripVehicle?
    let path: [CLLocationCoordinate2D]
    let color: Color
    let region: MKCoordinateRegion
    @State var initial: MapSelection?
    @State private var selection: MapSelection?

    var body: some View {
        TripKitMap(trip: trip, vehicle: vehicle, path: path, color: color, big: true, region: region, covered: initial == nil ? 0 : MapCardHeight.low, interactive: true, selection: selection) { selection = $0 }
            .ignoresSafeArea(edges: .bottom)
            .onAppear { selection = initial }
            .mapCardSheet(selection: $selection) { card($0) }
    }

    /// The trip's time at a stop, as its stop row shows it
    private func time(_ s: TripStop, last: Bool) -> (at: Date, status: RealtimeStatus) {
        let delay = last ? (s.arrivalDelay ?? s.departureDelay) : (s.departureDelay ?? s.arrivalDelay)
        return (last ? s.arrival : s.departure, RealtimeStatus(realtime: s.realtime, delay: delay))
    }

    @ViewBuilder private func card(_ selection: MapSelection) -> some View {
        switch selection {
        case .vehicle:
            if let v = vehicle, let lat = v.latitude, let lon = v.longitude {
                VehicleCard(vehicle: Vehicle(id: trip.tripId, coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon), bearing: v.bearing,
                                             label: v.label, plate: v.plate, model: v.model, tripId: trip.tripId, serviceDate: trip.serviceDate,
                                             headsign: trip.headsign, route: trip.route, updated: v.updated))
            }
        case .station(let id, let stopId):
            let i = trip.stops.firstIndex { $0.stopId == stopId }
            StopCard(stationId: id, stopId: stopId, fallbackName: i.map { trip.stops[$0].name }, time: i.map { time(trip.stops[$0], last: $0 == trip.stops.count - 1) })
        case .journey: EmptyView()
        }
    }
}
