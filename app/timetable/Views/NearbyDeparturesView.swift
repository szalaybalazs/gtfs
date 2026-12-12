//
//  NearbyDeparturesView.swift
//  timetable
//
//  Nearby tab: by GPS alone, the platforms right around you and what leaves from them next, soonest first
//  (web/src/pages/NearbyDeparturesPage.tsx).
//

import SwiftUI
import CoreLocation
import TimetableAPI

@MainActor
@Observable
final class NearbyDeparturesModel {
    enum Phase { case locating, noLocation, loading, ready, failed }
    private(set) var phase: Phase = .locating
    private(set) var stopIds: [String] = []
    /// Platform name by stop id, for "from where" on each row.
    private(set) var names: [String: String] = [:]
    /// Where you are, and every platform within reach (for the aim map and its filter).
    private(set) var here: CLLocationCoordinate2D?
    private(set) var spots: [AimSpot] = []
    /// Platforms this close count as "here"
    static let near = 500.0
    /// The cone's length (the Range setting, only for pointing)
    var radius = 500.0
    /// The cone the list follows, nil when not pointing
    private var aim: AimCone?
    static let ranges: [Double] = [100, 200, 300, 500, 750, 1000]

    /// The platforms to list: those right here, or (aiming) those inside the cone.
    func refreshStops(aim: AimCone?) {
        self.aim = aim
        guard let here else { return }
        let next: [String]
        if let aim { next = spots.filter { aim.contains($0.coordinate, from: here) }.map(\.stopId) }
        else { next = spots.filter { Geo.distance(here, $0.coordinate) <= Self.near }.map(\.stopId) }
        if next != stopIds { stopIds = next }
    }

    func locate() async {
        // Once the list shows, a refresh keeps it up while the position and stops are fetched again
        let shown = phase == .ready
        if !shown { phase = .locating }
        let located = await LocationManager.shared.currentLocation()
        guard let here = located else {
            if !shown { phase = .noLocation }
            return
        }
        self.here = here
        if !shown { phase = .loading }
        let reach = max(radius, Self.near) + 100
        // The local snapshot has every platform position: no round trip when it is ready
        if let local = await StopsSnapshotStore.shared.spots(near: here, radius: reach) {
            spots = local
            names = Dictionary(spots.map { ($0.stopId, $0.name) }, uniquingKeysWith: { a, _ in a })
            refreshStops(aim: aim)
            phase = .ready
            return
        }
        do {
            let data = try await Network.shared.fetch(NearbyStationsQuery(lat: here.latitude, lon: here.longitude, radius: reach))
            let stations = data.stationsByRadius.map(Station.init)
            spots = stations.flatMap { st in
                st.platforms.compactMap { p -> AimSpot? in
                    guard let la = p.lat, let lo = p.lon, !p.routes.isEmpty else { return nil }
                    return AimSpot(stopId: p.stopId, name: p.name ?? st.name, lat: la, lon: lo)
                }
            }
            names = Dictionary(spots.map { ($0.stopId, $0.name) }, uniquingKeysWith: { a, _ in a })
            refreshStops(aim: aim)
            phase = .ready
        } catch is CancellationError {
            // The page went away mid-request: not a failure to show when it comes back
            return
        } catch {
            if !shown { phase = .failed }
        }
    }
}

struct NearbyDeparturesView: View {
    @State private var here = NearbyDeparturesModel()
    @State private var departures = DeparturesViewModel()
    /// "Point at the stop": a cone from where you stand picks the platforms (otherwise it's the ones right here).
    @State private var aiming = false
    @State private var cone = AimCone()
    /// Frozen: the cone stays where it is, so you can lower the phone and read the list.
    @State private var frozen = false
    @State private var compass = HeadingTracker()
    @AppStorage("nearbyRange") private var range = 500.0
    @AppStorage("nearbyWidth") private var width = 70.0

    var body: some View {
        TabPage(title: "Nearby", tab: -1, refresh: {
            await here.locate()
            guard !here.stopIds.isEmpty else { return }
            await FreshRequest.$on.withValue(true) { await departures.load(DeparturesRequest(stopIds: here.stopIds, limit: 40, hours: 2)) }
        }) {
            VStack(spacing: 0) {
                switch here.phase {
                case .locating, .loading:
                    Card { SkeletonDepartureRows(count: 6) }
                case .noLocation:
                    message(tr("Location is off. Allow it in Settings to see what leaves near you."))
                case .failed:
                    ErrorView(message: tr("Couldn't load nearby stops.")) { await here.locate() }
                case .ready:
                    if aiming, let at = here.here { aimPanel(at) }
                    if here.stopIds.isEmpty {
                        message(aiming ? tr("No stops in this direction. Turn your phone towards a stop to see its departures.") : tr("No stops with departures within \(Int(NearbyDeparturesModel.near)) m."))
                    } else if !departures.loaded {
                        Card { SkeletonDepartureRows(count: 6) }
                    } else {
                        // Only stops in the current set: rows kept from the last load may belong to stops that just left it
                        let current = Set(here.stopIds)
                        NearbyList(departures: departures.departures.filter { current.contains($0.stopId) }, names: here.names, spots: here.spots, at: aiming ? here.here : nil)
                    }
                }
            }
        }
        .toolbar {
            // The cone's settings, only while there is a cone
            if aiming {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Picker(selection: $range) {
                            ForEach(NearbyDeparturesModel.ranges, id: \.self) { m in
                                Text(m >= 1000 ? "1 km" : "\(Int(m)) m").tag(m)
                            }
                        } label: { Text("Range") }
                        .pickerStyle(.inline)
                        Picker(selection: $width) {
                            ForEach(AimCone.widths, id: \.degrees) { w in Text(w.name).tag(w.degrees) }
                        } label: { Text("Width") }
                        .pickerStyle(.inline)
                    } label: { NavIcon(systemName: "circle.circle") }
                        .accessibilityLabel(tr("Range"))
                }
                // Two round buttons: side by side iOS 26 would join them in one capsule
                if #available(iOS 26, *) { ToolbarSpacer(.fixed, placement: .topBarTrailing) }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    aiming.toggle()
                    if aiming { frozen = false; compass.start() } else { compass.stop() }
                } label: { AimToggleIcon(aiming: aiming) }
                    .accessibilityLabel(aiming ? tr("Stop pointing") : tr("Point at a stop"))
                    .tint(aiming ? Theme.accent : nil)
            }
        }
        .onChange(of: aiming) { _, _ in here.refreshStops(aim: aiming ? cone : nil) }
        // A longer range may need stops further out: fetched again (the snapshot makes it cheap)
        .onChange(of: range) { _, r in
            cone.range = r; here.radius = r
            Task { await here.locate() }
        }
        .onAppear {
            cone.range = range; cone.angle = width; here.radius = range
            // Back from a trip or another tab: the compass was stopped on the way out
            if aiming, !frozen { compass.start() }
        }
        // A frozen cone needs no sensors
        .onChange(of: frozen) { _, f in
            guard aiming else { return }
            if f { compass.stop() } else { compass.start() }
        }
        .onChange(of: width) { _, w in cone.angle = w }
        .onChange(of: cone) { _, new in if aiming { here.refreshStops(aim: new) } }
        // Follow the compass unless frozen; small wobbles are ignored
        .onChange(of: compass.heading) { _, h in
            guard aiming, !frozen, let h, abs(Geo.angleDiff(h, cone.heading)) >= 3 else { return }
            cone.heading = h
        }
        .onDisappear { compass.stop() }
        .onChange(of: here.spots) { _, _ in here.refreshStops(aim: aiming ? cone : nil) }
        .transitDestinations()
        .task { await here.locate() }
        .task(id: here.stopIds) {
            guard !here.stopIds.isEmpty else { return }
            await departures.run(DeparturesRequest(stopIds: here.stopIds, limit: 40, hours: 2))
        }
    }

    /// The map at full width, the Freeze toggle full width under it.
    @ViewBuilder private func aimPanel(_ at: CLLocationCoordinate2D) -> some View {
        VStack(spacing: 10) {
            AimMap(here: at, spots: here.spots, cone: cone, heading: frozen ? cone.heading : (compass.heading ?? cone.heading), live: !frozen)
                .frame(maxWidth: .infinity)
                .frame(height: 240)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            FreezeButton(frozen: $frozen)
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
    }

    private static func compassName(_ deg: Double) -> String {
        let names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
        return names[Int(((deg + 22.5).truncatingRemainder(dividingBy: 360)) / 45) % 8]
    }

    private func message(_ text: String) -> some View {
        Text(text).foregroundStyle(Theme.secondary).multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(24)
    }
}

/// The departures in time order (or, while pointing, nearest platform first). A departure that left stays a few seconds,
/// counting -1, -2…, greyed, then fades and slides away.
private struct NearbyList: View {
    let departures: [Departure]
    let names: [String: String]
    let spots: [AimSpot]
    /// Where you are, when ranking by distance.
    let at: CLLocationCoordinate2D?

    private func ordered(_ now: Foundation.Date) -> [Departure] {
        var list = departures.filter { $0.time >= now.addingTimeInterval(-8) }
        if let at {
            var dist: [String: Double] = [:]
            for sp in spots where dist[sp.stopId] == nil { dist[sp.stopId] = Geo.distance(at, sp.coordinate) }
            list.sort { x, y in
                let dx = dist[x.stopId] ?? Double.infinity, dy = dist[y.stopId] ?? Double.infinity
                return dx != dy ? dx < dy : x.time < y.time
            }
        }
        return Array(list.prefix(25))
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let list = ordered(context.date)
            Card {
                VStack(spacing: 0) {
                    ForEach(list) { d in
                        row(d, now: context.date, isLast: d.id == list.last?.id)
                    }
                }
                .animation(.easeInOut(duration: 0.45), value: list.map(\.id))
            }
        }
    }

    @ViewBuilder private func row(_ d: Departure, now: Foundation.Date, isLast: Bool) -> some View {
        let target = TripTarget(tripId: d.tripId, serviceDate: d.serviceDate, from: d.stopId, route: d.route, headsign: d.headsign)
        NavigationLink(value: target) {
            DepartureRow(departure: d, now: now, platform: names[d.stopId])
        }
        .buttonStyle(RowButtonStyle())
        .opacity(d.time < now ? 0.5 : 1)
        .transition(.opacity)
        if !isLast { Divider().overlay(Theme.separator) }
    }
}

/// Freeze / Unfreeze: colours and label crossfade, the snowflake turns by one arm with a small bump (web: 90°, 300 ms)
private struct FreezeButton: View {
    @Binding var frozen: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
         
        // A copy for the keyframe closure: it is Sendable and can't read the main-actor environment property
        let reduce = reduceMotion
        Button {
            withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.35, dampingFraction: 0.7)) { frozen.toggle() }
        } label: {
            HStack(spacing: 8) {
                Image("snow").resizable().renderingMode(.template).scaledToFit().frame(width: 16, height: 16)
                    .rotationEffect(.degrees(reduceMotion ? 0 : (frozen ? 60 : 0)))
                    .keyframeAnimator(initialValue: 1.0, trigger: frozen) { view, s in
                        view.scaleEffect(reduce ? 1 : s)
                    } keyframes: { _ in
                        SpringKeyframe(1.25, duration: 0.12)
                        SpringKeyframe(1.0, duration: 0.25)
                    }
                Text(frozen ? LocalizedStringKey("Unfreeze") : LocalizedStringKey("Freeze")).contentTransition(.interpolate)
            }
            .font(.system(size: 15, weight: .semibold)).frame(maxWidth: .infinity).padding(.vertical, 12)
            .foregroundStyle(frozen ? Color.white : Color.primary)
            .background(frozen ? Theme.accent : Theme.fill, in: Capsule())
            .animation(.easeInOut(duration: 0.3), value: frozen)
        }
        .buttonStyle(.plain)
    }
}

/// The nav bar's pointing toggle. Before iOS 26 the two symbols have different boxes and the button shifted:
/// both get the same fixed frame there (iOS 26 wraps it in its own container and is left as it is)
private struct AimToggleIcon: View {
    let aiming: Bool
    var body: some View {
        NavIcon(systemName: aiming ? "scope" : "location.north.line")
    }
}

/// A nav bar icon; before iOS 26 every one gets the same fixed box so they line up and don't shift when swapped
private struct NavIcon: View {
    let systemName: String
    var body: some View {
        let icon = Image(systemName: systemName)
        if #available(iOS 26, *) {
            icon
        } else {
            icon.font(.system(size: 17, weight: .regular)).imageScale(.medium).frame(width: 28, height: 28)
        }
    }
}
