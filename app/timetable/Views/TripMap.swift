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

private func tripRegion(_ trip: Trip, vehicle: TripVehicle?, path: [CLLocationCoordinate2D]) -> MKCoordinateRegion? {
    var pts = path
    pts += trip.stops.compactMap { s in s.lat.flatMap { la in s.lon.map { CLLocationCoordinate2D(latitude: la, longitude: $0) } } }
    if let v = vehicle, let la = v.latitude, let lo = v.longitude { pts.append(CLLocationCoordinate2D(latitude: la, longitude: lo)) }
    guard let first = pts.first else { return nil }
    var minLat = first.latitude, maxLat = minLat, minLon = first.longitude, maxLon = minLon
    for p in pts {
        minLat = min(minLat, p.latitude); maxLat = max(maxLat, p.latitude)
        minLon = min(minLon, p.longitude); maxLon = max(maxLon, p.longitude)
    }
    return MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: (minLat + maxLat) / 2, longitude: (minLon + maxLon) / 2),
        span: MKCoordinateSpan(latitudeDelta: max((maxLat - minLat) * 1.3, 0.004), longitudeDelta: max((maxLon - minLon) * 1.3, 0.004)))
}

struct TripMiniMap: View {
    let trip: Trip
    var vehicle: TripVehicle?
    let path: [CLLocationCoordinate2D]
    let color: Color
    @State private var full = false
    /// What was tapped on the small map: the big one opens with it already selected.
    @State private var picked: MapSelection?

    var body: some View {
        if let region = tripRegion(trip, vehicle: vehicle, path: path) {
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
                        .overlay(alignment: .topTrailing) {
                            SheetCloseButton { full = false }.padding(.top, 20).padding(.trailing, 16)
                        }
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
        TripKitMap(trip: trip, vehicle: vehicle, path: path, color: color, big: true, region: region, interactive: true, selection: selection) { selection = $0 }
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
