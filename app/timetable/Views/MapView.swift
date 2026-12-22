//
//  MapView.swift
//  timetable
//
//  The transit map (web/src/pages/MapPage.tsx, TransitMap.tsx) on MapKit: stop groups / platforms,
//  live vehicles as route-coloured badges, a layers menu, bottom cards for a vehicle or a stop.
//

import SwiftUI
import MapKit


/// Layers, like the web's layers card: vehicles, stops, and which kinds of line to show.
private struct MapLayers: Equatable {
    var vehicles = true
    var lines = false
    var stops = true
    var kinds = Set(LineCategory.allCases)
}

/// One stop marker on screen: a group (zoomed out) or a single platform (zoomed in).
private struct StopMarker: Identifiable, Hashable, Sendable {
    let id: String
    let stationId: String
    let stopId: String?
    let latitude: Double
    let longitude: Double
    let category: LineCategory
    var name = ""
    var routes: [LineRef] = []
    var towards: [String] = []
    /// The group's own spot, which a platform spreads out from (and folds back into).
    var homeLat: Double?
    var homeLon: Double?
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: latitude, longitude: longitude) }
}

struct MapView: View {
    /// Where it opens when this device has never had a position (no permission): central Budapest
    private static let center = CLLocationCoordinate2D(latitude: 47.4979, longitude: 19.0402)

    /// Another tab is on screen: nothing is fetched (the tasks below would go on)
    @Environment(\.tabShown) private var tabShown
    @State private var model = MapViewModel()
    @State private var handle = MapHandle()
    @State private var region = MKCoordinateRegion(center: LocationManager.shared.lastKnown ?? MapView.center, span: MKCoordinateSpan(latitudeDelta: 0.012, longitudeDelta: 0.012))
    /// The first fix has been applied (the page's task runs again each time the tab shows)
    @State private var centred = false
    @State private var layers = MapLayers()
    @State private var selection: MapSelection?
    /// Stops inside the visible area (plus a margin), capped, for both modes; computed off the main thread when the view settles.
    @State private var groupStops: [StopMarker] = []
    @State private var platformStops: [StopMarker] = []
    /// The zoom as of the last step it crossed, live during the gesture: decides what is shown (`span` is the settled one, for loading).
    @State private var liveSpan = 0.012
    /// Lines in view, thinned to the zoom: drawing every point of every line exhausts Metal buffers and crashes MapKit.
    @State private var visibleLines: [LineFeature] = []
    /// What the map is given, derived when its sources change (not in body, which runs on every selection).
    @State private var lineItems: [MapLine] = []
    @State private var vehicleItems: [MapVehicle] = []
    /// The request for the wider area while zooming out: each zoom step replaces the one before
    @State private var widening: Task<Void, Never>?
    private nonisolated static let maxStops = 150
    private var span: Double { region.span.latitudeDelta }
    /// Group markers from here, single platforms when closer still (web: GROUPS_ZOOM / STOPS_ZOOM).
    private static let stopsSpan = 0.06
    private static let platformSpan = 0.004
    /// Vehicles collapse to dots at this latitude span and wider, and go at the next.
    private static let compactSpan = 0.02
    private static let vehiclesSpan = 0.25
    /// Zoomed in far enough for line badges under stop dots
    private static let badgeSpan = 0.012
    /// City lines are a blot from further out; trains, HÉV and Volán stay, they go across the country
    private static let cityLinesSpan = 0.5
    private static let spanSteps = [platformSpan, badgeSpan, compactSpan, stopsSpan, vehiclesSpan, cityLinesSpan]
    private var platformMode: Bool { liveSpan < Self.platformSpan }
    private var badgesZoom: Bool { liveSpan < Self.badgeSpan }
    private var vehiclesCompact: Bool { liveSpan >= Self.compactSpan }
    private var showVehicles: Bool { layers.vehicles && liveSpan < Self.vehiclesSpan }
    private func shows(_ c: LineCategory) -> Bool {
        layers.kinds.contains(c) && (liveSpan < Self.cityLinesSpan || [.train, .hev, .regional].contains(c))
    }
    /// Re-work out the visible lines when the view, the line data or the layer changes.
    private var linesKey: String {
        "\(region.center.latitude)|\(region.center.longitude)|\(span)|\(model.lines.count)|\(layers.lines)"
    }
    /// Re-fetch vehicles when the view moves (coarsely) or the layer toggles.
    private var vehiclesKey: String {
        let lat = Int(region.center.latitude * 1000), lon = Int(region.center.longitude * 1000)
        let zoom = Int(span * 100 * 10)
        return "\(lat)|\(lon)|\(zoom)|\(showVehicles && tabShown)"
    }
    /// Re-fetch stations when the view moves to a new area or crosses the platform zoom.
    private var stationsKey: String {
        let lat = Int(region.center.latitude * 2000), lon = Int(region.center.longitude * 2000)
        return "\(lat)|\(lon)|\(span < MapView.platformSpan)"
    }

    private var stopsKey: String {
        "\(region.center.latitude)|\(region.center.longitude)|\(span)|\(model.stations.count)|\(layers.kinds.map(\.rawValue).sorted())"
    }

    /// The kinds the stops are narrowed to, or nil with every kind on (then every stop shows, one without lines too).
    private var narrowedKinds: Set<LineCategory>? {
        layers.kinds.count == LineCategory.allCases.count ? nil : layers.kinds
    }
    /// A stop's lines of the kinds that are on: it shows while there is one, in the colour and with the badges of those.
    /// A replacement bus counts as what it replaces, like the vehicles.
    private nonisolated static func lines(_ routes: [LineRef], of kinds: Set<LineCategory>?) -> [LineRef] {
        guard let kinds else { return routes }
        return routes.filter { kinds.contains(replacesCategory($0) ?? LineCategory.of($0)) }
    }

    private var visibleVehicles: [Vehicle] {
        model.vehicles.filter { v in
            guard let r = v.route else { return true }
            return layers.kinds.contains(replacesCategory(r) ?? LineCategory.of(r))
        }
    }

    private var mapEdges: Edge.Set {
        if #available(iOS 26, *) { return .all }
        return .top
    }

    var body: some View {
        withLoaders(withDerivedData(core))
    }

    private var core: some View {
        ZStack(alignment: .topTrailing) {
            AppMapView(initialRegion: region, lines: lineItems, stops: mapStops, vehicles: vehicleItems,
                       selectedVehicleId: { if case .vehicle(let id) = selection { id } else { nil } }(),
                       vehiclesCompact: vehiclesCompact, showsUserLocation: true, showsScale: true, handle: handle,
                       onRegionChange: { region = $0 },
                       spanSteps: Self.spanSteps, onSpan: { liveSpan = $0 },
                       onTapStop: { selection = $0.selection },
                       onTapVehicle: { selection = $0.selection })
                // Under the floating tab bar (iOS 26) too. Before it, a map under the bar takes the bar's background away
                .ignoresSafeArea(edges: mapEdges)

            MapCompassButton(handle: handle).frame(width: 44, height: 44)
                .padding(.trailing, 12).padding(.top, 8)
        }
        // Layers above locate, fixed bottom right (the sheet covers them)
        .overlay(alignment: .bottomTrailing) {
            VStack(spacing: 10) {
                layersMenu.background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                MapLocationButton(handle: handle).frame(width: 44, height: 44)
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            .padding(.trailing, 12).padding(.bottom, 12)
        }
        // An overlay, not a safe-area inset: an inset resizes the map, which made it jump when a card opened or closed
        // Opened on the last known position; moves to the new fix once it comes, unless the map has been moved by then
        .task {
            let opened = region.center
            guard let here = await LocationManager.shared.currentLocation() else { return }
            // The map is attached to the handle a moment after the view appears; a cached fix can come before that
            for _ in 0..<40 where handle.map == nil { try? await Task.sleep(nanoseconds: 50_000_000) }
            guard !centred, let map = handle.map else { return }
            centred = true
            let still = abs(region.center.latitude - opened.latitude) < 0.0005 && abs(region.center.longitude - opened.longitude) < 0.0005
            if still { map.setCenter(here, animated: false) }
        }
        .mapCardSheet(selection: $selection) { card(for: $0) }
        .onChange(of: selection) { _, new in
            if case .vehicle(let id) = new { model.pinnedVehicleId = id } else { model.pinnedVehicleId = nil }
        }
        // The map fills the screen; no title bar
        .toolbar(.hidden, for: .navigationBar)
        .transitDestinations()
    }

    /// The map's inputs are rebuilt whenever their sources change, never in body (which runs on every selection).
    private func withDerivedData<V: View>(_ v: V) -> some View {
        v.onChange(of: model.vehicles) { _, _ in rebuildVehicles() }
            .onChange(of: showVehicles) { _, _ in rebuildVehicles() }
            .onChange(of: layers.kinds) { _, _ in rebuildVehicles(); rebuildLines() }
            .onChange(of: layers.lines) { _, _ in rebuildLines() }
            .onChange(of: liveSpan < Self.cityLinesSpan) { _, _ in rebuildLines() }
            .onAppear { rebuildVehicles() }
    }

    private func withLoaders<V: View>(_ v: V) -> some View {
        v
        .task(id: layers.lines) { if layers.lines { await model.loadLines() } }
        .task(id: layers.lines && layers.kinds.contains(.regional)) {
            if layers.lines && layers.kinds.contains(.regional) { await model.loadRegionalLines() }
        }
        // Vehicles: right away when the view settles (after a pan or zoom), then every 10 s while the layer is on
        .task(id: vehiclesKey) {
            guard showVehicles, tabShown else { return }
            try? await Task.sleep(nanoseconds: 200_000_000)
            guard !Task.isCancelled else { return }
            // The view has come to rest: its own request replaces the one made on the way
            widening?.cancel()
            await model.loadVehicles(region)
        }
        // Zooming out: the wider area at once, as the zoom passes a step, not only when it comes to rest
        .onChange(of: liveSpan) { old, new in
            guard new > old else { return }
            // Superseded by the next step (or the layer going at this zoom): an answer for it would only cost data
            widening?.cancel()
            guard showVehicles, let map = handle.map else { return }
            let next = Self.spanSteps.first { $0 > new } ?? new
            let wide = MKCoordinateRegion(center: map.region.center, span: MKCoordinateSpan(latitudeDelta: next, longitudeDelta: next * map.region.span.longitudeDelta / max(map.region.span.latitudeDelta, 0.0001)))
            widening = Task { await model.loadVehicles(wide) }
        }
        .onDisappear { widening?.cancel() }
        .task(id: showVehicles && tabShown) {
            guard showVehicles, tabShown else { return }
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: UInt64(MapViewModel.refreshSeconds * 1_000_000_000))
                guard !Task.isCancelled else { return }
                await model.loadVehicles(region)
            }
        }
        // Stops are fetched whenever the view is close enough (whatever the layer switch says), so switching it on is instant
        .task(id: stationsKey) {
            if span < Self.stopsSpan { await model.loadStations(region) }
        }
        // Debounced: the visible subset is worked out off the main thread once the view has settled
        .task(id: linesKey) {
            try? await Task.sleep(nanoseconds: 150_000_000)
            guard !Task.isCancelled else { return }
            guard layers.lines else { visibleLines = []; rebuildLines(); return }
            let lines = model.lines, region = region
            let out = await Task.detached { MapView.thinned(lines, region: region) }.value
            if !Task.isCancelled { visibleLines = out; rebuildLines() }
        }
        .task(id: stopsKey) {
            try? await Task.sleep(nanoseconds: 100_000_000)
            guard !Task.isCancelled else { return }
            // Further out they are hidden (by the live zoom), and kept for zooming back in
            guard span < Self.stopsSpan else { return }
            let stations = model.stations, region = region, kinds = narrowedKinds
            async let groups = Task.detached { MapView.stopMarkers(stations, region: region, platforms: false, kinds: kinds) }.value
            async let platforms = Task.detached { MapView.stopMarkers(stations, region: region, platforms: true, kinds: kinds) }.value
            let (g, p) = await (groups, platforms)
            if !Task.isCancelled { groupStops = g; platformStops = p }
        }
    }

    // MARK: Map data (plain values for AppMapView)

    /// Every line in its own colour, under everything else; thinner when zoomed out, metro a bit bolder. One overlay per
    /// category and colour: thousands of separate ones are more than MapKit can take.
    /// Rebuilt only when lines, layers or the zoom change, never for a selection.
    private func rebuildLines() {
        guard layers.lines else { lineItems = []; return }
        let base: Double = span > 0.1 ? 1.2 : span > 0.03 ? 2 : 3
        let looks = Dictionary(grouping: visibleLines.filter { shows($0.category) }) { "\($0.category)|\($0.colorHex)" }
        // The country's networks under the city's lines
        func order(_ c: LineCategory) -> Int { c == .regional ? 0 : c == .train ? 1 : c == .metro ? 3 : 2 }
        lineItems = looks.sorted { (order($0.value[0].category), $0.key) < (order($1.value[0].category), $1.key) }.map { key, parts in
            MapLine(id: key, parts: parts.map(\.coordinates), color: Color(hex: parts[0].colorHex).opacity(0.85), width: parts[0].category == .metro ? base + 1 : base)
        }
    }

    private func rebuildVehicles() {
        guard showVehicles else { vehicleItems = []; return }
        vehicleItems = visibleVehicles.map { MapVehicle(id: $0.id, coordinate: $0.coordinate, bearing: $0.bearing, line: $0.route) }
    }

    private var mapStops: [MapStop] {
        guard layers.stops, liveSpan < Self.stopsSpan else { return [] }
        // The markers are remade for the kinds a moment after they change (stopsKey); until then they are narrowed here
        let kinds = narrowedKinds
        return (platformMode ? platformStops : groupStops).compactMap { m in
            let routes = Self.lines(m.routes, of: kinds)
            if kinds != nil && routes.isEmpty { return nil }
            let sel = selection == .station(m.stationId, stopId: m.stopId)
            // Zoomed in (and for every single platform): the first few line badges under the dot; further out, a plain dot
            let badges = m.stopId != nil || badgesZoom || sel
            return MapStop(id: m.id, coordinate: m.coordinate, selection: .station(m.stationId, stopId: m.stopId),
                           tint: stopPinTint(routes: routes, fallback: m.category.tint), dot: 13,
                           routes: routes, badges: badges, selected: sel)
        }
    }

    /// Lines touching the view (with a margin), points closer together than the screen can show dropped.
    private nonisolated static func thinned(_ lines: [LineFeature], region: MKCoordinateRegion) -> [LineFeature] {
        let latHalf = region.span.latitudeDelta * 0.75, lonHalf = region.span.longitudeDelta * 0.75
        let c = region.center
        let minStep = region.span.latitudeDelta / 300
        var out: [LineFeature] = []
        var points = 0
        for l in lines {
            guard let first = l.coordinates.first else { continue }
            // Too short to see at this zoom
            if l.maxLat - l.minLat < minStep && l.maxLon - l.minLon < minStep { continue }
            // Whole line outside the view: skip without walking its points
            if l.maxLat < c.latitude - latHalf || l.minLat > c.latitude + latHalf || l.maxLon < c.longitude - lonHalf || l.minLon > c.longitude + lonHalf { continue }
            var kept = [first], last = first, touches = false
            for p in l.coordinates.dropFirst() {
                if abs(p.latitude - c.latitude) <= latHalf && abs(p.longitude - c.longitude) <= lonHalf { touches = true }
                if abs(p.latitude - last.latitude) + abs(p.longitude - last.longitude) >= minStep { kept.append(p); last = p }
            }
            if let end = l.coordinates.last, kept.count > 1 || touches { if kept.last.map({ $0.latitude != end.latitude || $0.longitude != end.longitude }) ?? true { kept.append(end) } }
            guard touches, kept.count > 1 else { continue }
            points += kept.count
            if points > 60_000 { break }
            out.append(LineFeature(category: l.category, colorHex: l.colorHex, coordinates: kept))
        }
        return out
    }

    /// The stops to draw for this view: inside the region with a margin, nearest the centre first, capped. With `kinds`
    /// (the layers menu, not every kind on): only stops a line of those kinds serves, with those lines only.
    private nonisolated static func stopMarkers(_ stations: [Station], region: MKCoordinateRegion, platforms: Bool, kinds: Set<LineCategory>?) -> [StopMarker] {
        let margin = 1.2
        let latHalf = region.span.latitudeDelta / 2 * margin, lonHalf = region.span.longitudeDelta / 2 * margin
        let c = region.center
        func inside(_ lat: Double, _ lon: Double) -> Bool { abs(lat - c.latitude) <= latHalf && abs(lon - c.longitude) <= lonHalf }
        var out: [(StopMarker, Double)] = []
        for s in stations {
            if platforms {
                for p in s.sortedPlatforms {
                    guard let lat = p.lat, let lon = p.lon, inside(lat, lon) else { continue }
                    let routes = lines(p.routes, of: kinds)
                    if routes.isEmpty { continue }
                    out.append((StopMarker(id: p.stopId, stationId: s.stationId, stopId: p.stopId, latitude: lat, longitude: lon, category: .other, name: p.name ?? s.name, routes: routes.sorted(by: lineOrder), towards: p.headsigns, homeLat: s.lat, homeLon: s.lon),
                                (lat - c.latitude) * (lat - c.latitude) + (lon - c.longitude) * (lon - c.longitude)))
                }
            } else if inside(s.lat, s.lon) {
                let routes = lines(s.routes, of: kinds)
                if kinds != nil && routes.isEmpty { continue }
                let cat = LineCategory.allCases.first { k in routes.contains { LineCategory.of($0) == k } } ?? .other
                out.append((StopMarker(id: s.stationId, stationId: s.stationId, stopId: nil, latitude: s.lat, longitude: s.lon, category: cat, name: s.name, routes: routes.sorted(by: lineOrder)),
                            (s.lat - c.latitude) * (s.lat - c.latitude) + (s.lon - c.longitude) * (s.lon - c.longitude)))
            }
        }
        return out.sorted { $0.1 < $1.1 }.prefix(maxStops).map(\.0)
    }

    // MARK: Controls

    private var layersMenu: some View {
        Menu {
            Toggle("Vehicles", isOn: $layers.vehicles)
            Toggle("Stops", isOn: $layers.stops)
            Toggle("Routes", isOn: $layers.lines)
            Divider()
            Section("Lines") {
                ForEach(LineCategory.allCases, id: \.self) { c in
                    Toggle(c.title, isOn: Binding(get: { layers.kinds.contains(c) },
                                                  set: { if $0 { layers.kinds.insert(c) } else { layers.kinds.remove(c) } }))
                }
            }
        } label: {
            Image(systemName: "square.stack.3d.up").font(.system(size: 18, weight: .medium)).frame(width: 22, height: 22).foregroundStyle(Theme.accent)
                .frame(width: 44, height: 44)
        }
        .menuActionDismissBehavior(.disabled)
        .accessibilityLabel("Map layers")
    }

    // MARK: Bottom cards

    @ViewBuilder
    private func card(for selection: MapSelection) -> some View {
        switch selection {
        case .vehicle(let id):
            if let v = model.vehicles.first(where: { $0.id == id }) { VehicleCard(vehicle: v) }
        case .station(let id, let stopId):
            if let s = model.stations.first(where: { $0.stationId == id }) { StopCard(stationId: id, stopId: stopId, station: s) }
        case .journey: EmptyView()
        }
    }
}
