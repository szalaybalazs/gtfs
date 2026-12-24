//
//  AppMapView.swift
//  timetable
//
//  The one map both the main map and a trip's maps (mini and full) are built on: an MKMapView with
//  plain-data layers (polylines, stops, vehicles). MapKit's SwiftUI Map orders annotations itself, so
//  vehicles could sit under stops; MKAnnotationView.zPriority is the one place that decides it:
//  vehicles .max, a selected stop above other stops, stops .min.
//  The map never selects anything itself: taps go to the callbacks, the caller owns the selection. It only moves by itself to
//  bring a tapped stop or vehicle out from where the bottom sheet comes up.
//

import SwiftUI
import MapKit

// MARK: Data

/// Polylines of one look, drawn as one overlay. Same `id` with changed geometry/style is updated in place.
struct MapLine: Identifiable {
    let id: String
    let parts: [[CLLocationCoordinate2D]]
    let color: Color
    let width: CGFloat
    /// Dotted: a walk
    let dotted: Bool
    /// Worked out once here, not on every map update.
    fileprivate let signature: String

    init(id: String, coordinates: [CLLocationCoordinate2D], color: Color, width: CGFloat, dotted: Bool = false) {
        self.init(id: id, parts: [coordinates], color: color, width: width, dotted: dotted)
    }

    init(id: String, parts: [[CLLocationCoordinate2D]], color: Color, width: CGFloat, dotted: Bool = false) {
        self.id = id; self.parts = parts.filter { $0.count > 1 }; self.color = color; self.width = width; self.dotted = dotted
        var h = Hasher()
        for p in self.parts { h.combine(p.count); for c in [p[0], p[p.count / 2], p[p.count - 1]] { h.combine(c.latitude); h.combine(c.longitude) } }
        signature = "\(h.finalize())|\(width)|\(color.description)"
    }
}

/// The one rule for a stop pin's colour, on every map: the colour of the stop's own line (the first one), else the fallback.
func stopPinTint(routes: [LineRef], fallback: Color) -> Color {
    if let hex = routes.lazy.compactMap(\.color).first { return Color(hex: hex) }
    return fallback
}

/// A stop dot, optionally with its time or its line badges under it.
struct MapStop: Identifiable {
    let id: String
    var coordinate: CLLocationCoordinate2D
    /// What a tap on it means (and what the caller compares its selection with).
    var selection: MapSelection
    var tint: Color
    /// Filled with the tint and a white rim.
    var filled = true
    var dot: CGFloat = 13
    var time: String?
    var realtime = false
    var routes: [LineRef] = []
    /// The routes' badges are shown (kept laid out when not, so they grow and fade in place)
    var badges = true
    var selected = false
    var opacity = 1.0
    var tappable = true

    fileprivate func sameLook(_ o: MapStop) -> Bool {
        selection == o.selection && tint == o.tint && filled == o.filled && dot == o.dot && time == o.time && realtime == o.realtime
            && routes.map(\.routeId) == o.routes.map(\.routeId) && badges == o.badges && selected == o.selected && opacity == o.opacity && tappable == o.tappable
    }
}

/// A small label that is there only while it has room: clear of the labels before it in the list and of the stops' dots. So a map
/// zoomed out stays clean, and more is said as you zoom in.
struct MapLabel: Identifiable {
    enum Content: Hashable {
        case time(String, realtime: Bool)
        case ride(LineRef, String)
        case walk(String)
        /// A metro exit
        case exit(String)
    }
    enum Side { case right, left, below, above }
    let id: String
    let content: Content
    /// One point: beside it, on the first of `sides` that is free. A line: on it, once it is long enough on the screen.
    let path: [CLLocationCoordinate2D]
    var sides: [Side] = [.right, .left, .below, .above]
    /// Not before the line of this label is `MapLabel.long` on the screen: a stop's time says little while its ride is a speck
    var needs: String?
    /// Only when the map is close (`AppMapView.nearMetres`): a metro exit
    var near = false
    static let long: CGFloat = 130
}

/// A vehicle disc.
struct MapVehicle: Identifiable {
    let id: String
    var coordinate: CLLocationCoordinate2D
    var bearing: Double?
    var line: LineRef?
    var selection: MapSelection { .vehicle(id) }

    fileprivate func sameLook(_ o: MapVehicle) -> Bool {
        bearing == o.bearing && line?.routeId == o.line?.routeId
    }
}

/// What every vehicle on a map has in common: how far out the map is, and how it is turned (their bearings are from north).
struct VehicleLook: Equatable {
    /// Zoomed out: small route-coloured dots, still with their arrows (a plain dot is a stop)
    var compact = false
    var heading: Double = 0
}

/// Lets SwiftUI controls (location and compass buttons) attach to the map.
@Observable final class MapHandle {
    var map: MKMapView?
}

// MARK: The map

struct AppMapView: UIViewRepresentable {
    /// Applied once the map has a size, and again whenever `regionID` changes.
    var initialRegion: MKCoordinateRegion
    var regionID = ""
    /// The part of its height a sheet covers from the start: the region is fitted above it
    var covered = 0.0
    var lines: [MapLine] = []
    var stops: [MapStop] = []
    /// The most important first: they get the room
    var labels: [MapLabel] = []
    var vehicles: [MapVehicle] = []
    /// Which vehicle is selected: kept apart from the vehicle data, so selecting doesn't mean rebuilding the list.
    var selectedVehicleId: String?
    /// Zoomed out: every vehicle a dot.
    var vehiclesCompact = false
    /// Vehicles move to a new position over this long.
    var glide: TimeInterval = 0.8
    var interactive = true
    var showsUserLocation = false
    var showsCompass = false
    var showsScale = false
    var handle: MapHandle?
    /// The camera came to rest.
    var onRegionChange: ((MKCoordinateRegion) -> Void)?
    /// Latitude spans at which the caller shows something else; `onSpan` gets the current one the moment the zoom crosses any of
    /// them (during the gesture, not after).
    /// Closer than this many metres a point, what is `near` shows: metro exits, which further out only crowd the stops (owner, 2026-12-24;
    /// `EXIT_ZOOM` in shared/src/planner/journeyMap.ts). `onNear` is told as it changes, during the gesture
    static let nearMetres = 2.3
    var onNear: ((Bool) -> Void)?
    var spanSteps: [Double] = []
    var onSpan: ((Double) -> Void)?
    var onTapStop: ((MapStop) -> Void)?
    var onTapVehicle: ((MapVehicle) -> Void)?
    /// Tapped anywhere that isn't a stop or a vehicle.
    var onTapMap: (() -> Void)?

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> SizedMapView {
        let map = SizedMapView()
        map.delegate = context.coordinator
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.mapTapped))
        tap.delegate = context.coordinator
        map.addGestureRecognizer(tap)
        map.preferredConfiguration = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted)
        map.pointOfInterestFilter = .excludingAll
        map.isPitchEnabled = false
        map.register(StopView.self, forAnnotationViewWithReuseIdentifier: "stop")
        map.register(LabelView.self, forAnnotationViewWithReuseIdentifier: "label")
        map.register(VehicleView.self, forAnnotationViewWithReuseIdentifier: "vehicle")
        if let handle { DispatchQueue.main.async { handle.map = map } }
        return map
    }

    func updateUIView(_ map: SizedMapView, context: Context) {
        let c = context.coordinator
        // Set before anything is added: annotation and overlay views read these when MapKit creates them
        c.parent = self
        map.isZoomEnabled = interactive
        map.isScrollEnabled = interactive
        map.isRotateEnabled = interactive
        // The compass in the top left corner, not MapKit's own place: that is the top right, under the sheets' X (owner, 2026-12-18)
        map.showsCompass = false
        let compass = map.subviews.first { $0 is MKCompassButton }
        if showsCompass, compass == nil {
            let b = MKCompassButton(mapView: map)
            b.compassVisibility = .adaptive
            b.translatesAutoresizingMaskIntoConstraints = false
            map.addSubview(b)
            NSLayoutConstraint.activate([
                b.leadingAnchor.constraint(equalTo: map.safeAreaLayoutGuide.leadingAnchor, constant: 12),
                b.topAnchor.constraint(equalTo: map.safeAreaLayoutGuide.topAnchor, constant: 12),
            ])
        } else if !showsCompass { compass?.removeFromSuperview() }
        map.showsScale = showsScale
        if map.showsUserLocation != showsUserLocation { map.showsUserLocation = showsUserLocation }
        if c.regionID != regionID {
            c.regionID = regionID
            map.apply(initialRegion, covered: covered)
        }
        c.syncLines(map, lines)
        c.syncStops(map, stops)
        c.syncLabels(map, labels)
        c.setCompact(vehiclesCompact)
        c.syncVehicles(map, vehicles, selected: selectedVehicleId, glide: glide)
    }

    final class Coordinator: NSObject, MKMapViewDelegate, UIGestureRecognizerDelegate {
        var parent: AppMapView?
        var regionID: String?
        private var polylines: [String: (StyledLines, String)] = [:]
        private var stopAnns: [String: StopAnnotation] = [:]
        private var vehicleAnns: [String: VehicleAnnotation] = [:]
        private var labelAnns: [LabelAnnotation] = []

        // MARK: Sync (diff by id, so late data is picked up and nothing is rebuilt needlessly)

        func syncLines(_ map: MKMapView, _ lines: [MapLine]) {
            var remove: [MKOverlay] = [], add: [StyledLines] = []
            let ids = Set(lines.map(\.id))
            for (id, entry) in polylines where !ids.contains(id) { remove.append(entry.0); polylines[id] = nil }
            for l in lines where !l.parts.isEmpty {
                let sig = l.signature
                if let old = polylines[l.id], old.1 == sig { continue }
                if let old = polylines[l.id] { remove.append(old.0) }
                let p = StyledLines(l.parts.map { MKPolyline(coordinates: $0, count: $0.count) })
                p.color = UIColor(l.color); p.width = l.width; p.dotted = l.dotted
                polylines[l.id] = (p, sig); add.append(p)
            }
            if !add.isEmpty { map.addOverlays(add) }
            guard !remove.isEmpty else { return }
            // Replaced ones stay until the new ones are drawn, so lines don't blink after each pan
            if add.isEmpty { map.removeOverlays(remove) }
            else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak map] in
                    guard let map else { return }
                    map.removeOverlays(remove)
                    // A map that stands still keeps showing the removed ones until something is drawn again (iOS 26.5)
                    for o in map.overlays { map.renderer(for: o)?.setNeedsDisplay() }
                }
            }
        }

        func syncStops(_ map: MKMapView, _ stops: [MapStop]) {
            var add: [StopAnnotation] = []
            let ids = Set(stops.map(\.id))
            let gone = stopAnns.filter { !ids.contains($0.key) }
            // A stop that goes (a station splitting into platforms, or back) fades and shrinks out before it is removed
            for a in gone.values {
                if let v = a.shownView { v.fade(in: false) { [weak map] in map?.removeAnnotation(a) } }
                else { map.removeAnnotation(a) }
            }
            for k in gone.keys { stopAnns[k] = nil }
            for s in stops {
                if let a = stopAnns[s.id] {
                    if a.item.coordinate.latitude != s.coordinate.latitude || a.item.coordinate.longitude != s.coordinate.longitude { a.coordinate = s.coordinate }
                    let changed = !a.item.sameLook(s)
                    a.item = s
                    if changed { a.shownView?.configure(s) }
                } else {
                    let a = StopAnnotation(item: s)
                    a.fadeIn = true
                    stopAnns[s.id] = a; add.append(a)
                }
            }
            if !add.isEmpty { map.addAnnotations(add) }
        }

        func syncLabels(_ map: MKMapView, _ labels: [MapLabel]) {
            lookNear(map)
            guard !labels.isEmpty || !labelAnns.isEmpty else { return }
            let old = Dictionary(labelAnns.map { ($0.item.id, $0) }) { a, _ in a }
            var add: [LabelAnnotation] = []
            labelAnns = labels.map { l in
                guard let a = old[l.id] else {
                    let a = LabelAnnotation(item: l)
                    add.append(a)
                    return a
                }
                let changed = a.item.content != l.content
                a.item = l
                if changed { a.measure(); a.shownView?.configure(a) }
                return a
            }
            let ids = Set(labels.map(\.id))
            map.removeAnnotations(old.values.filter { !ids.contains($0.item.id) })
            placeLabels(map)
            if !add.isEmpty { map.addAnnotations(add) }
        }

        /// The part of a segment inside `r`, as fractions of it; nil: none
        private static func inside(_ a: CGPoint, _ b: CGPoint, _ r: CGRect) -> (from: CGFloat, to: CGFloat)? {
            var from: CGFloat = 0, to: CGFloat = 1
            for (p, q) in [(a.x - b.x, a.x - r.minX), (b.x - a.x, r.maxX - a.x), (a.y - b.y, a.y - r.minY), (b.y - a.y, r.maxY - a.y)] {
                if p == 0 { if q < 0 { return nil } } else if p < 0 { from = max(from, q / p) } else { to = min(to, q / p) }
            }
            return from < to ? (from, to) : nil
        }

        /// Close enough for what is `near`; once it is, a little further out too, so nothing flickers at the limit
        private var near: Bool?
        private func lookNear(_ map: MKMapView) {
            let metres = Self.mapPointsPerPoint(map) * MKMetersPerMapPointAtLatitude(map.centerCoordinate.latitude)
            guard map.bounds.width > 0, metres.isFinite, metres > 0 else { return }
            let now = metres < AppMapView.nearMetres * (near == true ? 1.15 : 1)
            guard now != near else { return }
            near = now
            // (not while SwiftUI is updating the view)
            DispatchQueue.main.async { [weak self] in self?.parent?.onNear?(now) }
        }

        /// Each label in turn where it has room, or nowhere: on every frame the map moves, so it costs little and allocates little.
        /// A line's label starts in the middle of the part in view and then belongs to its place on the line: it moves with the map, and
        /// along its line only when it would leave the view or run into something, no further than it has to (owner, 2026-12-24: it was put
        /// back in the middle each time the map came to rest). What is shown stays until it clearly has no room.
        private func placeLabels(_ map: MKMapView) {
            let w = Self.mapPointsPerPoint(map)
            guard map.bounds.width > 0, w.isFinite, w > 0 else { return }
            let h = map.camera.heading * .pi / 180, c = cos(h), s = sin(h)
            // On the screen, from the first stop: whole-world coordinates turn badly
            let o = labelAnns.first?.points.first ?? MKMapPoint()
            func at(_ p: MKMapPoint) -> CGPoint { let x = (p.x - o.x) / w, y = (p.y - o.y) / w; return CGPoint(x: x * c + y * s, y: y * c - x * s) }
            let dots = stopAnns.values.filter { $0.item.dot > 10 }.map { (at: at(MKMapPoint($0.item.coordinate)), r: $0.item.dot / 2 + 3) }
            // What is in view, clear of the edges and the buttons
            let zero = map.convert(o.coordinate, toPointTo: map)
            let view = map.bounds.inset(by: UIEdgeInsets(top: map.safeAreaInsets.top + 24, left: 12, bottom: map.safeAreaInsets.bottom + 24, right: 12)).offsetBy(dx: -zero.x, dy: -zero.y)
            let whole = map.bounds.insetBy(dx: 4, dy: 4).offsetBy(dx: -zero.x, dy: -zero.y)
            var taken: [CGRect] = [], long: [String: CGFloat] = [:]
            for a in labelAnns {
                let size = a.size, line = a.points.map(at), was = a.shown
                /// `own`: the stop it belongs to, whose dot (and those on the same spot) it is beside anyway
                func free(_ r: CGRect, own: CGPoint?) -> Bool {
                    !taken.contains { $0.intersects(r.insetBy(dx: -3, dy: -3)) }
                        && !dots.contains { d in (own.map { hypot($0.x - d.at.x, $0.y - d.at.y) > 5 } ?? true) && r.insetBy(dx: -d.r, dy: -d.r).contains(d.at) }
                }
                var found: (rect: CGRect, at: MKMapPoint, offset: CGPoint)?
                if a.item.near && near != true {
                    // (hidden)
                } else if let n = a.item.needs, long[n] ?? 0 < MapLabel.long - (was ? 15 : 0) {
                    // (hidden)
                } else if line.count == 1 {
                    let p = line[0], dx = size.width / 2 + 12, dy = size.height / 2 + 12
                    // (where it is already, if that still does: it doesn't jump about)
                    for side in (a.side.map { [$0] } ?? []) + a.item.sides {
                        let off = switch side {
                        case .right: CGPoint(x: dx, y: 0)
                        case .left: CGPoint(x: -dx, y: 0)
                        case .below: CGPoint(x: 0, y: dy)
                        case .above: CGPoint(x: 0, y: -dy)
                        }
                        let r = CGRect(x: p.x + off.x - size.width / 2, y: p.y + off.y - size.height / 2, width: size.width, height: size.height)
                        // (a stop in view: its label isn't cut off by the edge)
                        if free(r, own: p), !whole.contains(p) || whole.contains(r) { found = (r, a.points[0], off); a.side = side; break }
                    }
                } else if line.count > 1 {
                    var lengths: [CGFloat] = [0]
                    lengths.reserveCapacity(line.count)
                    for i in 1..<line.count { lengths.append(lengths[i - 1] + hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y)) }
                    let total = lengths[lengths.count - 1]
                    long[a.item.id] = total
                    // The part of it on the screen, the longest if there are several; all of it when none is
                    var part: (from: CGFloat, to: CGFloat) = (0, 0), run = part
                    for i in 1..<line.count {
                        guard let t = Self.inside(line[i - 1], line[i], view) else { continue }
                        let long = lengths[i] - lengths[i - 1], from = lengths[i - 1] + long * t.from, to = lengths[i - 1] + long * t.to
                        run = from - run.to < 0.5 && run.to > 0 ? (run.from, to) : (from, to)
                        if run.to - run.from > part.to - part.from { part = run }
                    }
                    let away = part.to <= part.from
                    if away { part = (0, total) }
                    if part.to - part.from >= size.width + (was ? 8 : 36) {
                        func put(_ d: CGFloat) -> Bool {
                            guard d >= 0, d <= total else { return false }
                            // (the first point at or past it: halving, a line has hundreds)
                            var lo = 1, hi = line.count - 1
                            while lo < hi { let mid = (lo + hi) / 2; if lengths[mid] >= d { hi = mid } else { lo = mid + 1 } }
                            let i = lo, piece = lengths[i] - lengths[i - 1], t = piece > 0 ? (d - lengths[i - 1]) / piece : 0
                            let p = CGPoint(x: line[i - 1].x + (line[i].x - line[i - 1].x) * t, y: line[i - 1].y + (line[i].y - line[i - 1].y) * t)
                            let r = CGRect(x: p.x - size.width / 2, y: p.y - size.height / 2, width: size.width, height: size.height)
                            // (all of it in view, unless none of its line is)
                            guard away || view.contains(r), free(r, own: nil) else { return false }
                            let q = a.points[i - 1], n = a.points[i]
                            found = (r, MKMapPoint(x: q.x + (n.x - q.x) * t, y: q.y + (n.y - q.y) * t), .zero)
                            a.share = total > 0 ? d / total : 0
                            return true
                        }
                        // Where it was on its line, else in the middle of the part in view; then outwards from there, to the nearest place with room
                        let start = was ? a.share.map { $0 * total } ?? (part.from + part.to) / 2 : (part.from + part.to) / 2
                        if !put(start) {
                            // (fine steps near by, so at the edge of the view it glides along its line instead of hopping)
                            let reach = max(start - part.from, part.to - start)
                            var off: CGFloat = 1
                            while off <= reach + 6, !put(start - off), !put(start + off) { off += off < 24 ? 1 : 6 }
                        }
                    }
                }
                a.shown = found != nil
                if let found {
                    taken.append(found.rect)
                    let to = found.at.coordinate
                    let moved = was ? hypot(at(found.at).x - at(MKMapPoint(a.coordinate)).x, at(found.at).y - at(MKMapPoint(a.coordinate)).y) : 0
                    let turned = was && a.offset != found.offset
                    a.offset = found.offset
                    if a.coordinate.latitude != to.latitude || a.coordinate.longitude != to.longitude {
                        // A little along its line on each frame: just there. A step: it slides. Somewhere else on it: it fades in there
                        if was, moved > 6, moved <= 60 {
                            UIView.animate(withDuration: 0.18, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut]) { a.coordinate = to }
                        } else { a.coordinate = to }
                    }
                    if moved > 60 || turned { a.shownView?.alpha = 0 }
                }
                a.shownView?.place(a, animated: true)
            }
        }

        func syncVehicles(_ map: MKMapView, _ vehicles: [MapVehicle], selected: String?, glide: TimeInterval) {
            var add: [VehicleAnnotation] = []
            let ids = Set(vehicles.map(\.id))
            for (id, a) in vehicleAnns where !ids.contains(id) {
                vehicleAnns[id] = nil
                if let v = a.shownView { v.fade(in: false) { [weak map] in map?.removeAnnotation(a) } } else { map.removeAnnotation(a) }
            }
            for v in vehicles {
                if let a = vehicleAnns[v.id] {
                    if a.item.coordinate.latitude != v.coordinate.latitude || a.item.coordinate.longitude != v.coordinate.longitude {
                        if glide > 0 {
                            UIView.animate(withDuration: glide, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .curveLinear]) { a.coordinate = v.coordinate }
                        } else { a.coordinate = v.coordinate }
                    }
                    let isSel = v.id == selected
                    let changed = !a.item.sameLook(v) || a.selected != isSel
                    a.item = v; a.selected = isSel
                    if changed { a.shownView?.configure(v, selected: isSel, look: look, animated: true) }
                } else {
                    let a = VehicleAnnotation(item: v)
                    a.selected = v.id == selected
                    a.fadeIn = true
                    vehicleAnns[v.id] = a; add.append(a)
                }
            }
            if !add.isEmpty { map.addAnnotations(add) }
            // Dropped by MapKit (e.g. the sheet was reopened) but still wanted: put them back
            guard map.annotations.count < stopAnns.count + vehicleAnns.count + labelAnns.count else { return }
            let missing = vehicleAnns.values.filter { a in !map.annotations.contains { $0 === a } && !add.contains { $0 === a } }
            if !missing.isEmpty { map.addAnnotations(Array(missing)) }
        }

        // MARK: Taps

        /// Taps are hit-tested here, not through MapKit's annotation selection (which animates, raises and re-sorts views, and lagged).
        @objc func mapTapped(_ g: UITapGestureRecognizer) {
            guard let map = g.view as? MKMapView else { return }
            let p = g.location(in: map)
            // Vehicles first, whatever the view order: a stop under a vehicle must not take the tap.
            // Among vehicles the one drawn on top wins (not the order of `map.annotations`, which isn't the draw order):
            // first those whose visible disc is under the finger, else those whose larger tap area is.
            let hits = map.annotations.compactMap { a -> VehicleView? in
                guard a is VehicleAnnotation, let view = map.view(for: a) as? VehicleView, !view.isHidden, view.alpha > 0.01,
                      view.point(inside: view.convert(p, from: map), with: nil) else { return nil }
                return view
            }
            let onDisc = hits.filter { $0.discContains($0.convert(p, from: map)) }
            if let top = (onDisc.isEmpty ? hits : onDisc).max(by: drawnBelow), let a = top.annotation as? VehicleAnnotation {
                parent?.onTapVehicle?(a.item); return
            }
            var v = map.hitTest(p, with: nil)
            while let cur = v {
                if let s = (cur as? StopView)?.annotation as? StopAnnotation { parent?.onTapStop?(s.item); return }
                if let a = (cur as? VehicleView)?.annotation as? VehicleAnnotation { parent?.onTapVehicle?(a.item); return }
                if cur is MKAnnotationView { return } // the user's location
                v = cur.superview
            }
            parent?.onTapMap?()
        }

        /// Doesn't hold back MapKit's own gestures.
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

        func mapView(_ map: MKMapView, regionDidChangeAnimated animated: Bool) {
            respaceDots(map, by: 0.01) // at rest: all of them for this very zoom
            turnArrows(map, force: true)
            lookNear(map)
            if !labelAnns.isEmpty { placeLabels(map) }
            parent?.onRegionChange?(map.region)
        }

        /// One look for all vehicles. MapKit keeps the views of those just outside the screen and hands them out only once they
        /// are back on it, so every view made is kept track of here and changed along with the rest.
        private var look = VehicleLook()
        private let vehicleViews = NSHashTable<VehicleView>.weakObjects()

        func setCompact(_ compact: Bool) {
            guard compact != look.compact else { return }
            look.compact = compact
            for v in vehicleViews.allObjects { v.apply(look, animated: v.window != nil) }
        }

        /// Only when the rotation moved by half a degree or more (or at the end)
        func turnArrows(_ map: MKMapView, force: Bool = false) {
            let h = map.camera.heading
            var d = abs(h - look.heading).truncatingRemainder(dividingBy: 360)
            d = min(d, 360 - d)
            guard d >= 0.5 || (force && d > 0) else { return }
            look.heading = h
            for v in vehicleViews.allObjects { v.apply(look, animated: false) }
        }

        /// Fires continuously while zooming; only reports when the zoom crosses one of the steps.
        private var lastStep: Int?
        func mapViewDidChangeVisibleRegion(_ map: MKMapView) {
            turnArrows(map)
            respaceDots(map)
            lookNear(map)
            if !labelAnns.isEmpty { placeLabels(map) }
            guard let parent else { return }
            let span = map.region.span.latitudeDelta
            let step = parent.spanSteps.filter { span >= $0 }.count
            if step != lastStep { lastStep = step; parent.onSpan?(span) }
        }

        /// Dotted lines are drawn again while the zoom changes (by a tenth or more), not only once it settles: MapKit
        /// stretches the tiles it has meanwhile, which pulls the dots apart or squeezes them together.
        private let dotted = NSHashTable<DottedLinesRenderer>.weakObjects()
        /// (measured on the screen: the visible rect grows when the map is turned)
        private static func mapPointsPerPoint(_ map: MKMapView) -> Double {
            let a = MKMapPoint(map.convert(CGPoint(x: 0, y: 0), toCoordinateFrom: map)), b = MKMapPoint(map.convert(CGPoint(x: 100, y: 0), toCoordinateFrom: map))
            return hypot(a.x - b.x, a.y - b.y) / 100
        }
        private func respaceDots(_ map: MKMapView, by least: Double = 0.1) {
            let w = Self.mapPointsPerPoint(map)
            for r in dotted.allObjects where r.drawnAt > 0 && abs(w / r.drawnAt - 1) >= least {
                r.drawnAt = w
                r.setNeedsDisplay()
            }
        }

        // MARK: Views

        func mapView(_ map: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
            guard let p = overlay as? StyledLines else { return MKOverlayRenderer(overlay: overlay) }
            let r = p.dotted ? DottedLinesRenderer(multiPolyline: p) : MKMultiPolylineRenderer(multiPolyline: p)
            r.strokeColor = p.color
            r.lineWidth = p.width
            r.lineJoin = .round; r.lineCap = .round
            if let d = r as? DottedLinesRenderer { dotted.add(d); d.drawnAt = Self.mapPointsPerPoint(map) }
            return r
        }

        func mapView(_ map: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
            if let v = annotation as? VehicleAnnotation {
                let view = map.dequeueReusableAnnotationView(withIdentifier: "vehicle", for: v) as! VehicleView
                view.configure(v.item, selected: v.selected, look: look, animated: false)
                vehicleViews.add(view)
                v.view = view
                if v.fadeIn { v.fadeIn = false; view.fade(in: true) }
                return view
            }
            if let s = annotation as? StopAnnotation {
                let view = map.dequeueReusableAnnotationView(withIdentifier: "stop", for: s) as! StopView
                view.configure(s.item)
                s.view = view
                if s.fadeIn { s.fadeIn = false; view.fade(in: true) }
                return view
            }
            if let l = annotation as? LabelAnnotation {
                let view = map.dequeueReusableAnnotationView(withIdentifier: "label", for: l) as! LabelView
                l.view = view
                view.configure(l)
                return view
            }
            return nil // the user's location: the system dot
        }
    }
}

/// Whether `a` is drawn under `b`: by zPriority, then layer zPosition, then order among their siblings.
private func drawnBelow(_ a: MKAnnotationView, _ b: MKAnnotationView) -> Bool {
    if a.zPriority != b.zPriority { return a.zPriority.rawValue < b.zPriority.rawValue }
    if a.layer.zPosition != b.layer.zPosition { return a.layer.zPosition < b.layer.zPosition }
    guard let s = a.superview, s === b.superview else { return false }
    return (s.subviews.firstIndex(of: a) ?? 0) < (s.subviews.firstIndex(of: b) ?? 0)
}

/// An MKMapView that applies its region only once it has a size (in a sheet it has none at first, and a region set then is off screen).
final class SizedMapView: MKMapView {
    private var pending: MKCoordinateRegion?
    private var covered = 0.0
    func apply(_ region: MKCoordinateRegion, covered: Double = 0) {
        pending = region
        self.covered = covered
        if bounds.width > 0, bounds.height > 0 { flush() } else { setNeedsLayout() }
    }
    private func flush() {
        guard let r = pending else { return }
        pending = nil
        // An invalid region (NaN, out of range) raises an exception in MapKit: skip it
        let c = r.center, sp = r.span
        guard c.latitude.isFinite, c.longitude.isFinite, sp.latitudeDelta.isFinite, sp.longitudeDelta.isFinite,
              abs(c.latitude) <= 90, abs(c.longitude) <= 180, sp.latitudeDelta > 0, sp.longitudeDelta > 0 else { return }
        guard covered > 0 else { setRegion(r, animated: false); return }
        let a = MKMapPoint(CLLocationCoordinate2D(latitude: min(85, c.latitude + sp.latitudeDelta / 2), longitude: c.longitude - sp.longitudeDelta / 2))
        let b = MKMapPoint(CLLocationCoordinate2D(latitude: max(-85, c.latitude - sp.latitudeDelta / 2), longitude: c.longitude + sp.longitudeDelta / 2))
        setVisibleMapRect(MKMapRect(x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y),
                          edgePadding: UIEdgeInsets(top: 0, left: 0, bottom: bounds.height * covered, right: 0), animated: false)
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        if pending != nil, bounds.width > 0, bounds.height > 0 { flush() }
    }
}

/// A walk's line as Google Maps draws it: round dots, as far apart on the screen at every zoom (zooming in adds more of them).
final class DottedLinesRenderer: MKMultiPolylineRenderer {
    /// Map points in a screen point at the last redraw (see `Coordinator.respaceDots`). Not the tile's own scale, which only
    /// goes in steps of two: that made the dots up to twice as dense.
    var drawnAt: Double = 0

    override func applyStrokeProperties(to context: CGContext, atZoomScale zoomScale: MKZoomScale) {
        super.applyStrokeProperties(to: context, atZoomScale: zoomScale)
        // In map points, as the context is: zero-length dashes with round caps are dots, one every 2.6 line widths
        let width = drawnAt > 0 ? lineWidth * drawnAt : lineWidth / zoomScale
        context.setLineWidth(width)
        context.setLineDash(phase: 0, lengths: [0, width * 2.6])
    }
}

final class StyledLines: MKMultiPolyline {
    var color: UIColor = .systemBlue
    var width: CGFloat = 3
    var dotted = false
}

final class StopAnnotation: NSObject, MKAnnotation {
    @objc dynamic var coordinate: CLLocationCoordinate2D
    var item: MapStop
    /// Set when it was just added: its view fades and scales in instead of popping up
    var fadeIn = false
    /// Its view, on screen or just outside (`map.view(for:)` only knows the first)
    weak var view: StopView?
    var shownView: StopView? { view?.annotation === self ? view : nil }
    init(item: MapStop) { self.item = item; coordinate = item.coordinate }
}

final class LabelAnnotation: NSObject, MKAnnotation {
    @objc dynamic var coordinate: CLLocationCoordinate2D
    var item: MapLabel { didSet { points = item.path.map(MKMapPoint.init) } }
    private(set) var points: [MKMapPoint]
    private(set) var size = CGSize.zero
    /// Has room; where: its middle, from its place on the map
    var shown = false, offset = CGPoint.zero
    var side: MapLabel.Side?
    /// How far along its line it is, 0...1: the same place on the map at any zoom
    var share: CGFloat?
    weak var view: LabelView?
    var shownView: LabelView? { view?.annotation === self ? view : nil }
    @MainActor init(item: MapLabel) {
        self.item = item
        points = item.path.map(MKMapPoint.init)
        coordinate = item.path.first ?? .init()
        super.init()
        measure()
    }
    @MainActor func measure() { size = UIHostingController(rootView: MapLabelContent(content: item.content)).sizeThatFits(in: CGSize(width: 400, height: 100)) }
}

final class VehicleAnnotation: NSObject, MKAnnotation {
    @objc dynamic var coordinate: CLLocationCoordinate2D
    var item: MapVehicle
    var selected = false
    /// Set when it was just added: its view fades and scales in instead of popping up
    var fadeIn = false
    /// Its view, on screen or just outside (`map.view(for:)` only knows the first)
    weak var view: VehicleView?
    var shownView: VehicleView? { view?.annotation === self ? view : nil }
    init(item: MapVehicle) { self.item = item; coordinate = item.coordinate }
}

// MARK: Annotation views

private func hostView<C: View>(_ content: C, in view: UIView) -> UIHostingController<C> {
    let h = UIHostingController(rootView: content)
    h.view.backgroundColor = .clear
    h.view.frame = view.bounds
    if #available(iOS 16.4, *) { h.safeAreaRegions = [] }
    view.addSubview(h.view)
    return h
}

/// A stop. Its dot's centre sits on the coordinate; what hangs under it (time, badges) belongs to the same view,
/// so it can't be covered by another stop's dot. Stops are at the bottom of the stack, a selected one above them.
final class StopView: MKAnnotationView {
    private static let size = CGSize(width: 128, height: 76)
    private static let dotY: CGFloat = 16
    private var host: UIHostingController<StopDotContent>?
    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        frame = CGRect(origin: .zero, size: StopView.size)
        centerOffset = CGPoint(x: 0, y: StopView.size.height / 2 - StopView.dotY)
        displayPriority = .required
        canShowCallout = false
        isEnabled = false // MapKit's own selection is off; taps are handled by the map's recognizer
    }
    required init?(coder: NSCoder) { fatalError() }

    private var targetOpacity: CGFloat = 1

    override func prepareForReuse() {
        super.prepareForReuse()
        host?.view.transform = .identity // a view that faded out comes back whole
        alpha = 1
    }

    /// Scale about the dot (not the middle of the box, so the dot doesn't drift while the badges shrink with it)
    private func shrink(_ s: CGFloat) {
        host?.view.transform = CGAffineTransform(a: s, b: 0, c: 0, d: s, tx: 0, ty: (StopView.dotY - StopView.size.height / 2) * (1 - s))
    }

    /// The same fade and scale as the web map's markers (0.22 s, from 0.6)
    func fade(in appearing: Bool, completion: (() -> Void)? = nil) {
        let target = targetOpacity
        if appearing { alpha = 0; shrink(0.6) }
        UIView.animate(withDuration: 0.22, delay: 0, options: [.allowUserInteraction, .curveEaseOut]) {
            if appearing { self.alpha = target; self.shrink(1) } else { self.alpha = 0; self.shrink(0.6) }
        } completion: { _ in completion?() }
    }

    func configure(_ s: MapStop) {
        let content = StopDotContent(tint: s.tint, filled: s.filled, dot: s.dot, time: s.time, realtime: s.realtime, routes: s.routes, badges: s.badges, selected: s.selected)
        if let host { host.rootView = content } else { host = hostView(content, in: self) }
        alpha = s.opacity
        targetOpacity = s.opacity
        badgeHit = s.badges ? StopView.badgeRect(s.routes) : .zero
        zPriority = s.selected ? MKAnnotationViewZPriority(rawValue: 500) : .min
    }

    /// Only the dot itself takes taps, so the badges and times don't block the map or other stops.
    /// Where the line badges are (estimated from their text), so a tap just beside them still reaches a vehicle.
    private var badgeHit: CGRect = .zero

    /// The dot and the badges themselves take taps; the rest of the box doesn't block the map or other stops.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let dotBox = CGRect(x: StopView.size.width / 2 - 18, y: StopView.dotY - 18, width: 36, height: 36)
        return dotBox.contains(point) || badgeHit.contains(point)
    }

    /// Same numbers as StopBadges (size 10): badge widths from their text, rows 4 pt apart, the first row 25 pt down.
    private static func badgeRect(_ routes: [LineRef]) -> CGRect {
        let base = Array(baseLines(routes).prefix(8))
        guard !base.isEmpty else { return .zero }
        let perRow = base.count > 4 ? (base.count + 1) / 2 : base.count
        let rowsCount = Int((Double(base.count) / Double(perRow)).rounded(.up))
        var widest: CGFloat = 0
        for start in stride(from: 0, to: base.count, by: perRow) {
            let row = base[start..<min(start + perRow, base.count)]
            let w = row.reduce(CGFloat(0)) { $0 + max(14, CGFloat($1.shortName?.count ?? 1) * 6.5 + 8) } + CGFloat(max(row.count - 1, 0)) * 3
            widest = max(widest, w)
        }
        let height = CGFloat(rowsCount) * 14 + CGFloat(max(rowsCount - 1, 0)) * 4
        return CGRect(x: StopView.size.width / 2 - widest / 2 - 4, y: 25 - 4, width: widest + 8, height: height + 8)
    }
}

/// A label: above the stops, under the vehicles. Taps go through it.
final class LabelView: MKAnnotationView {
    private var host: UIHostingController<MapLabelContent>?
    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        displayPriority = .required
        canShowCallout = false
        isEnabled = false
        isUserInteractionEnabled = false
        zPriority = MKAnnotationViewZPriority(rawValue: 400)
    }
    required init?(coder: NSCoder) { fatalError() }

    func configure(_ a: LabelAnnotation) {
        bounds = CGRect(origin: .zero, size: a.size)
        let content = MapLabelContent(content: a.item.content)
        if let host { host.rootView = content; host.view.frame = bounds } else { host = hostView(content, in: self) }
        place(a, animated: false)
    }

    func place(_ a: LabelAnnotation, animated: Bool) {
        let alpha: CGFloat = a.shown ? 1 : 0
        if a.shown, centerOffset != a.offset { centerOffset = a.offset }
        guard self.alpha != alpha else { return }
        if animated { UIView.animate(withDuration: 0.22, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) { self.alpha = alpha } } else { self.alpha = alpha }
    }
}

struct MapLabelContent: View {
    let content: MapLabel.Content

    var body: some View {
        HStack(spacing: 4) {
            switch content {
            case .time(let time, let realtime):
                Text(time)
                if realtime { LiveIcon() }
            case .ride(let line, let minutes):
                StopBadges(routes: [line], size: 10)
                Text(minutes)
            case .walk(let minutes):
                Image(systemName: "figure.walk")
                Text(minutes)
            case .exit(let name): Text(name).foregroundStyle(Color(UIColor.systemBackground))
            }
        }
        .font(.app(size: 11, weight: .semibold)).monospacedDigit()
        .fixedSize()
        // As far round a badge as makes the label's corner run along with its (3 + 2.9, about 6); text stands a little further in
        // (owner, 2026-12-24; the story "Journey label" shows it)
        .frame(minHeight: 14)
        .padding(.leading, isRide ? 3 : 4).padding(.trailing, 4).padding(.vertical, 3)
        .background(isExit ? Color.primary : Theme.surface, in: RoundedRectangle(cornerRadius: 6))
    }

    private var isRide: Bool { if case .ride = content { true } else { false } }
    /// The other way round from the rest: what you look for as you come up
    private var isExit: Bool { if case .exit = content { true } else { false } }
}

/// A vehicle's line disc with its arrow, always above stops; the selected one above the other vehicles (web: z 2000 vs 500,
/// looks: web/src/lib/mapIcons.ts vehicleIcon). Plain layers the GPU moves, scales and fades: there can be a thousand of them,
/// and what they have in common (`VehicleLook`) is applied to all at once, on screen or not.
final class VehicleView: MKAnnotationView {
    private static let unselected = MKAnnotationViewZPriority(rawValue: MKAnnotationViewZPriority.max.rawValue - 1)
    private static let box: CGFloat = 64, dot: CGFloat = 14
    /// Everything, scaled up when selected
    private let body = CALayer()
    private let halo = CALayer(), disc = CALayer(), label = CALayer()
    /// Turns about the disc's middle; the arrow sits on its rim
    private let turner = CALayer(), arrow = CAShapeLayer()
    private var item: MapVehicle?
    private var picked = false
    private var look = VehicleLook()

    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        frame = CGRect(x: 0, y: 0, width: Self.box, height: Self.box)
        zPriority = Self.unselected
        displayPriority = .required
        canShowCallout = false
        isEnabled = false
        let middle = CGPoint(x: Self.box / 2, y: Self.box / 2)
        for l in [body, turner] { l.frame = CGRect(x: 0, y: 0, width: Self.box, height: Self.box) }
        for l in [halo, disc, label] { l.position = middle }
        disc.borderColor = UIColor.white.cgColor
        disc.borderWidth = 2
        turner.addSublayer(arrow)
        for l in [halo, turner, disc, label] { body.addSublayer(l) }
        layer.addSublayer(body)
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (v: VehicleView, _) in v.draw(animated: false) }
    }
    required init?(coder: NSCoder) { fatalError() }

    override func prepareForReuse() {
        super.prepareForReuse()
        layer.removeAllAnimations()
        alpha = 1
        transform = .identity
        // It may have faded out with its last vehicle
        body.removeAllAnimations()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        body.opacity = 1
        CATransaction.commit()
    }

    func configure(_ v: MapVehicle, selected: Bool, look: VehicleLook, animated: Bool) {
        item = v; picked = selected; self.look = look
        zPriority = selected ? .max : Self.unselected
        draw(animated: animated)
    }

    func apply(_ new: VehicleLook, animated: Bool) {
        guard new != look else { return }
        // The arrow follows the map's rotation as it happens, without easing (or spinning the long way round)
        let animated = animated && new.compact != look.compact
        look = new
        draw(animated: animated)
    }

    private var size: CGFloat { (item?.line?.shortName?.count ?? 0) > 3 ? 34 : 28 }
    private var diameter: CGFloat { look.compact ? Self.dot : size }
    private var scale: CGFloat { picked ? (look.compact ? 1.3 : 1.15) : 1 }

    private func draw(animated: Bool) {
        guard let item else { return }
        // No line assigned: a slate grey of its own, so it does not read as one of the line colours
        let color = UIColor(item.line.map { l in l.color.map { Color(hex: $0) } ?? LineCategory.of(l).tint } ?? Color(hex: "#6b727e"))
        let d = diameter
        CATransaction.begin()
        CATransaction.setDisableActions(!animated)
        CATransaction.setAnimationDuration(0.25)
        CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(name: .easeInEaseOut))
        body.transform = CATransform3DMakeScale(scale, scale, 1)
        // The border is drawn inside the edge: 2 pt of white around the disc
        disc.bounds = CGRect(x: 0, y: 0, width: d + 2, height: d + 2)
        disc.cornerRadius = d / 2 + 1
        disc.backgroundColor = color.cgColor
        halo.bounds = CGRect(x: 0, y: 0, width: d + 14, height: d + 14)
        halo.cornerRadius = d / 2 + 7
        halo.backgroundColor = color.withAlphaComponent(look.compact ? 0.3 : 0.25).cgColor
        halo.opacity = picked ? 1 : 0
        halo.transform = CATransform3DMakeScale(picked ? 1 : 0.6, picked ? 1 : 0.6, 1)
        label.opacity = look.compact ? 0 : 1
        let shrunk = d / size
        label.transform = CATransform3DMakeScale(shrunk, shrunk, 1)
        turner.opacity = item.bearing == nil ? 0 : 1
        arrow.position = CGPoint(x: Self.box / 2, y: Self.box / 2 - d / 2 - (look.compact ? 3 : 3.5))
        arrow.transform = CATransform3DMakeScale(look.compact ? 0.8 : 1, look.compact ? 0.8 : 1, 1)
        arrow.fillColor = traitCollection.userInterfaceStyle == .dark ? UIColor.white.cgColor : color.cgColor
        CATransaction.commit()

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if arrow.path == nil { arrow.bounds = CGRect(x: 0, y: 0, width: 10, height: 7); arrow.path = Self.triangle }
        turner.transform = CATransform3DMakeRotation(((item.bearing ?? 0) - look.heading) * .pi / 180, 0, 0, 1)
        let image = Self.labelImage(item.line?.shortName ?? "", color: UIColor(Color(hex: item.line?.textColor ?? "#ffffff")), size: size)
        label.contents = image?.cgImage
        label.contentsScale = image?.scale ?? 1
        label.bounds = CGRect(origin: .zero, size: image?.size ?? .zero)
        CATransaction.commit()
    }

    private static let triangle: CGPath = {
        let p = CGMutablePath()
        p.move(to: CGPoint(x: 5, y: 0)); p.addLine(to: CGPoint(x: 10, y: 7)); p.addLine(to: CGPoint(x: 0, y: 7)); p.closeSubpath()
        return p
    }()

    /// A line's number is drawn once and shared by all its vehicles
    private static var labels: [String: UIImage] = [:]
    private static func labelImage(_ text: String, color: UIColor, size: CGFloat) -> UIImage? {
        guard !text.isEmpty else { return nil }
        let key = "\(text)|\(color)|\(size)"
        if let i = labels[key] { return i }
        func styled(_ points: CGFloat) -> NSAttributedString { NSAttributedString(string: text, attributes: [.font: UIFont.systemFont(ofSize: points, weight: .bold), .foregroundColor: color]) }
        let points: CGFloat = text.count > 3 ? 10 : 12
        let full = styled(points), fit = min(1, max(0.6, (size - 4) / full.size().width))
        let drawn = fit < 1 ? styled(points * fit) : full
        let box = CGSize(width: ceil(drawn.size().width), height: ceil(drawn.size().height))
        let image = UIGraphicsImageRenderer(size: box).image { _ in drawn.draw(at: .zero) }
        labels[key] = image
        return image
    }

    /// Appears and goes like the stops do, never at once
    func fade(in appearing: Bool, completion: (() -> Void)? = nil) {
        let small = CGAffineTransform(scaleX: 0.4, y: 0.4)
        if appearing { body.opacity = 0; body.setAffineTransform(CGAffineTransform(scaleX: scale * 0.4, y: scale * 0.4)) }
        CATransaction.begin()
        CATransaction.setCompletionBlock(completion)
        CATransaction.setAnimationDuration(0.25)
        CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(name: .easeOut))
        func change() {
            body.opacity = appearing ? 1 : 0
            body.setAffineTransform(appearing ? CGAffineTransform(scaleX: scale, y: scale) : small)
        }
        if appearing {
            // The start has to be on screen before it can move on from there
            for (key, from, to) in [("opacity", 0.0, 1.0), ("transform.scale", Double(scale) * 0.4, Double(scale))] {
                let a = CABasicAnimation(keyPath: key)
                a.fromValue = from; a.toValue = to
                body.add(a, forKey: "fade.\(key)")
            }
            CATransaction.setDisableActions(true)
        }
        change()
        CATransaction.commit()
    }

    /// The visible disc (plus its white rim) is under this point.
    func discContains(_ p: CGPoint) -> Bool {
        hypot(p.x - bounds.midX, p.y - bounds.midY) <= diameter / 2 * scale + 1
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        CGRect(x: 10, y: 10, width: 44, height: 44).contains(point)
    }
}

/// The stop marker's content, same on every map.
struct StopDotContent: View {
    let tint: Color
    var filled = false
    var dot: CGFloat = 13
    var time: String?
    var realtime = false
    var routes: [LineRef] = []
    var badges = true
    var selected = false

    var body: some View {
        let d = dot
        VStack(spacing: 0) {
            Group {
                if filled {
                    Circle().fill(tint).frame(width: d, height: d).overlay(Circle().stroke(Color.white, lineWidth: 2))
                } else {
                    Circle().fill(Color.white).frame(width: d, height: d).overlay(Circle().stroke(tint, lineWidth: 2))
                }
            }
            // A slightly larger dot when selected
            .scaleEffect(selected ? 1.3 : 1)
            .animation(.spring(response: 0.2, dampingFraction: 0.8), value: selected)
            .frame(width: 32, height: 32)
            VStack(spacing: 2) {
                // Zoom decides whether badges show: they grow in and fade out instead of appearing in one frame
                // Same grow and fade as a marker appearing (StopView.fade: 0.22 s, from 0.6)
                if !routes.isEmpty {
                    badgeRows.opacity(badges ? 1 : 0).scaleEffect(badges ? 1 : 0.6, anchor: .top)
                        .animation(.easeOut(duration: 0.22), value: badges)
                }
                if let time {
                    HStack(spacing: 3) {
                        Text(time).font(.app(size: 11, weight: .semibold)).monospacedDigit()
                        if realtime { LiveIcon() }
                    }
                    .fixedSize()
                    .padding(.horizontal, 5).padding(.vertical, 2)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 6))
                }
            }
            // Badges start 7 pt above the bottom of the 32 pt dot box: a 4 pt gap to an unselected dot, 2.5 pt to a selected one
            .padding(.top, -7)
        }
        .frame(width: 128, height: 76, alignment: .top)
    }

    private var badgeRows: some View { StopBadges(routes: routes, size: 10) }
}

/// The lines at a stop, with the same clean-up everywhere: variants (56A, 56É…) are left out when the base line (56) is there too.
func baseLines(_ routes: [LineRef]) -> [LineRef] {
    let names = Set(routes.compactMap(\.shortName))
    return routes.filter { r in
        guard let n = r.shortName, let last = n.last, last.isLetter, n.count > 1 else { return true }
        let head = String(n.dropLast())
        return !(head.allSatisfy(\.isNumber) && names.contains(head))
    }
}

/// Line badges for a stop, ordered metro, tram, trolleybus, bus. The full-size ones (the stop card) show as many as fit
/// in `rows` rows, then a grey "…" for the rest; the map's small ones show up to eight.
struct StopBadges: View {
    let routes: [LineRef]
    var size: CGFloat = 10
    var alignment: HorizontalAlignment = .center
    var full = false
    var rows = 2

    var body: some View {
        let sorted = baseLines(routes).sorted(by: lineOrder)
        if full {
            GeometryReader { geo in
                let perRow = max(1, Int((geo.size.width + 4) / 52)) // 48 pt badge + 4 pt gap
                let cap = perRow * rows
                let shown = Array(sorted.prefix(sorted.count <= cap ? cap : cap - 1))
                let more = sorted.count > cap
                VStack(alignment: alignment, spacing: 4) {
                    ForEach(Array(stride(from: 0, to: shown.count, by: perRow)), id: \.self) { start in
                        HStack(spacing: 4) {
                            ForEach(shown[start..<min(start + perRow, shown.count)], id: \.routeId) { r in LineBadge(line: r) }
                            if more && start + perRow >= shown.count {
                                Text("…").font(.app(size: 14, weight: .bold)).foregroundStyle(.white)
                                    .frame(width: 30 * TextScale.factor, height: 24 * TextScale.factor).background(Color.gray, in: BadgeShape())
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: alignment == .leading ? .leading : .center)
            }
            .frame(height: rows == 1 ? 24 : 52)
        } else {
            let shown = Array(sorted.prefix(8))
            let more = sorted.count > shown.count
            let perRow = shown.count > 4 ? (shown.count + 1) / 2 : max(shown.count, 1)
            let rowStarts = Array(stride(from: 0, to: shown.count, by: perRow))
            VStack(alignment: alignment, spacing: 4) {
                ForEach(rowStarts, id: \.self) { start in
                    HStack(spacing: 3) {
                        ForEach(shown[start..<min(start + perRow, shown.count)], id: \.routeId) { r in
                            LineLabel(name: r.shortName ?? "", size: size).fixedSize()
                                .foregroundStyle(Color(hex: r.textColor ?? "#ffffff"))
                                .padding(.horizontal, size * 0.4).frame(minHeight: size * 1.4).frame(minWidth: size * 1.4)
                                .background(Color(hex: r.color ?? "#000000"), in: BadgeShape())
                        }
                        if start == rowStarts.last && more {
                            Text("…").font(.app(size: size, weight: .bold)).fixedSize().foregroundStyle(.white)
                                .padding(.horizontal, size * 0.4).frame(minHeight: size * 1.4).frame(minWidth: size * 1.4)
                                .background(Color.gray, in: BadgeShape())
                        }
                    }
                }
            }
            .fixedSize()
        }
    }
}

// MARK: Controls

/// MapKit's own location and compass buttons, attached to the map through its handle.
struct MapLocationButton: UIViewRepresentable {
    let handle: MapHandle
    func makeUIView(context: Context) -> MKUserTrackingButton { MKUserTrackingButton(mapView: handle.map) }
    func updateUIView(_ b: MKUserTrackingButton, context: Context) { if b.mapView !== handle.map { b.mapView = handle.map } }
}

struct MapCompassButton: UIViewRepresentable {
    let handle: MapHandle
    func makeUIView(context: Context) -> MKCompassButton {
        let b = MKCompassButton(mapView: handle.map)
        b.compassVisibility = .adaptive
        return b
    }
    func updateUIView(_ b: MKCompassButton, context: Context) { if b.mapView !== handle.map { b.mapView = handle.map } }
}
