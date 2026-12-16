//
//  PointPicker.swift
//  timetable
//
//  An end of a planned journey picked on the map: the pin stays in the middle, the map moves under it.
//

import CoreLocation
import MapKit
import SwiftUI

struct PointPicker: View {
    let title: LocalizedStringKey
    let pick: (PlanPlace) -> Void
    @State private var camera: MapCameraPosition = .userLocation(fallback: .region(Self.city))
    @State private var center: CLLocationCoordinate2D?
    @State private var place: PlanPlace?
    @State private var moving = false
    /// Where the pin's tip is on the screen: the place is what is under it
    @State private var tip = CGPoint.zero
    private static let city = MKCoordinateRegion(center: .init(latitude: 47.4979, longitude: 19.0402), span: .init(latitudeDelta: 0.03, longitudeDelta: 0.03))

    var body: some View {
        MapReader { map in
            Map(position: $camera) { UserAnnotation() }
                .mapControls { MapUserLocationButton(); MapCompass() }
                .onMapCameraChange(frequency: .continuous) { _ in
                    guard let center, let now = map.convert(tip, from: .global) else { return }
                    if abs(center.latitude - now.latitude) + abs(center.longitude - now.longitude) > 1e-6 { moving = true }
                }
                .onMapCameraChange(frequency: .onEnd) { _ in read(map) }
                // (the page slides in: the tip is where it belongs only after that)
                .onChange(of: tip) { read(map) }
        }
        .overlay { pin }
        .safeAreaInset(edge: .bottom) { card }
        .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        .task(id: center.map { "\($0.latitude),\($0.longitude)" }) { await name() }
    }

    private func read(_ map: MapProxy) {
        guard tip != .zero else { return }
        center = map.convert(tip, from: .global)
        moving = false
    }

    /// In the middle of the map; it lifts while the map moves
    private var pin: some View {
        Color.clear.frame(width: 1, height: 1)
            .onGeometryChange(for: CGPoint.self) { let f = $0.frame(in: .global); return CGPoint(x: f.midX, y: f.midY) } action: { tip = $0 }
            .overlay { Ellipse().fill(.black.opacity(0.25)).frame(width: moving ? 6 : 10, height: moving ? 3 : 5) }
            .overlay(alignment: .bottom) {
                // The app's own marker (a journey's end on its map), on a stem
                VStack(spacing: -1) {
                    Circle().fill(Theme.accent).frame(width: 26, height: 26)
                        .overlay(Circle().strokeBorder(.white, lineWidth: 3))
                        .shadow(color: .black.opacity(0.25), radius: 3, y: 1)
                    Capsule().fill(Theme.accent).frame(width: 3, height: 16)
                }
                .fixedSize().offset(y: moving ? -10 : 0)
            }
        .animation(.spring(duration: 0.25), value: moving)
        .allowsHitTesting(false)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(place?.name ?? tr("Point on the map")).font(.system(size: 17, weight: .semibold)).lineLimit(1)
                Text(place?.detail ?? " ").font(.system(size: 13)).foregroundStyle(Theme.secondary).lineLimit(1)
            }
            Button { if let place { pick(place) } } label: { Text("Use this place").font(.system(size: 17, weight: .semibold)).frame(maxWidth: .infinity).padding(.vertical, 6) }
                .buttonStyle(.borderedProminent).tint(Theme.accent)
                .disabled(place == nil || moving)
        }
        .padding(16)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .padding(16)
    }

    /// The point itself at once (it works offline), then its address
    private func name() async {
        guard let c = center else { return }
        place = PlanPlace(name: tr("Point on the map"), detail: String(format: "%.5f, %.5f", c.latitude, c.longitude), lat: c.latitude, lon: c.longitude)
        // Apple limits these lookups: only once the map has rested a moment
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled, let pm = try? await CLGeocoder().reverseGeocodeLocation(CLLocation(latitude: c.latitude, longitude: c.longitude)).first, !Task.isCancelled else { return }
        if let p = AddressSearch.place(street: pm.thoroughfare, number: pm.subThoroughfare, pm.subLocality, pm.locality, at: c) { place = p }
        else if let n = pm.name { place = PlanPlace(name: n, detail: pm.locality, lat: c.latitude, lon: c.longitude) }
    }
}
