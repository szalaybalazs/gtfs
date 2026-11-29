//
//  NearbyAim.swift
//  timetable
//
//  "Point at the stop you want": a heading, an angle and a range make a cone; the Nearby tab then only lists
//  platforms inside it. Geometry, the compass, and the small map with the draggable cone.
//

import SwiftUI
import MapKit
import CoreLocation
import CoreMotion

/// The cone: where you stand, which way you face. Width is fixed, range is the Nearby setting; relevance falls off with distance.
struct AimCone: Equatable {
    var heading: Double = 0      // degrees clockwise from north
    var angle = 70.0             // full width in degrees (the Width setting)
    static let widths: [(degrees: Double, name: LocalizedStringKey)] = [(45, "Narrow"), (70, "Normal"), (100, "Wide")]
    var range = 500.0            // metres

    func contains(_ point: CLLocationCoordinate2D, from here: CLLocationCoordinate2D) -> Bool {
        let d = Geo.distance(here, point)
        if d > range { return false }
        return abs(Geo.angleDiff(Geo.bearing(here, point), heading)) <= angle / 2
    }

    /// The cone drawn as bands from you outwards, each fainter than the last: a solid shape that fades with distance.
    static let bands = 18
    func band(_ i: Int, from here: CLLocationCoordinate2D) -> [CLLocationCoordinate2D] {
        let r0 = range * Double(i) / Double(Self.bands), r1 = range * Double(i + 1) / Double(Self.bands)
        let steps = 16
        var pts: [CLLocationCoordinate2D] = []
        for k in 0...steps {
            let b = heading - angle / 2 + angle * Double(k) / Double(steps)
            pts.append(Geo.destination(here, bearing: b, metres: r1))
        }
        if i == 0 { pts.append(here) }
        else {
            for k in stride(from: steps, through: 0, by: -1) {
                let b = heading - angle / 2 + angle * Double(k) / Double(steps)
                pts.append(Geo.destination(here, bearing: b, metres: r0))
            }
        }
        return pts
    }
    static func opacity(_ i: Int) -> Double { 0.5 * pow(1 - Double(i) / Double(bands), 1.6) + 0.03 }
}

enum Geo {
    static func distance(_ a: CLLocationCoordinate2D, _ b: CLLocationCoordinate2D) -> Double {
        CLLocation(latitude: a.latitude, longitude: a.longitude).distance(from: CLLocation(latitude: b.latitude, longitude: b.longitude))
    }
    /// Degrees clockwise from north, 0..<360.
    static func bearing(_ a: CLLocationCoordinate2D, _ b: CLLocationCoordinate2D) -> Double {
        let la = a.latitude * .pi / 180, lb = b.latitude * .pi / 180, dl = (b.longitude - a.longitude) * .pi / 180
        let y = sin(dl) * cos(lb), x = cos(la) * sin(lb) - sin(la) * cos(lb) * cos(dl)
        return (atan2(y, x) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360)
    }
    /// Signed difference a - b in -180...180.
    static func angleDiff(_ a: Double, _ b: Double) -> Double {
        var d = (a - b).truncatingRemainder(dividingBy: 360)
        if d > 180 { d -= 360 } else if d < -180 { d += 360 }
        return d
    }
    static func destination(_ a: CLLocationCoordinate2D, bearing: Double, metres: Double) -> CLLocationCoordinate2D {
        let r = 6_371_000.0, br = bearing * .pi / 180, dr = metres / r
        let la = a.latitude * .pi / 180, lo = a.longitude * .pi / 180
        let lb = asin(sin(la) * cos(dr) + cos(la) * sin(dr) * cos(br))
        let lm = lo + atan2(sin(br) * sin(dr) * cos(la), cos(dr) - sin(la) * sin(lb))
        return CLLocationCoordinate2D(latitude: lb * 180 / .pi, longitude: lm * 180 / .pi)
    }
}

/// The phone's compass, live while started (true north when the phone knows it). No compass in the Simulator.
@MainActor
@Observable
final class HeadingTracker: NSObject, CLLocationManagerDelegate {
    private(set) var heading: Double?
    private let manager = CLLocationManager()
    var available: Bool { CLLocationManager.headingAvailable() }

    func start() {
        guard available else { return }
        manager.delegate = self
        manager.headingFilter = 1
        manager.startUpdatingHeading()
    }
    func stop() { manager.stopUpdatingHeading() }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateHeading h: CLHeading) {
        let v = h.trueHeading >= 0 ? h.trueHeading : h.magneticHeading
        Task { @MainActor in self.heading = v }
    }
}

/// A platform to draw and to filter by.
struct AimSpot: Identifiable, Hashable {
    let stopId: String
    let name: String
    let lat: Double
    let lon: Double
    var id: String { stopId }
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lon) }
}

/// A small map: you low in it, the map turned so the way you point is up, the cone fading away from you.
/// The cone is drawn over the map pointing up (it never turns on screen); only the camera turns, eased over 0.12 s,
/// so the compass's steps don't show and nothing is re-laid out per frame.
struct AimMap: View {
    let here: CLLocationCoordinate2D
    let spots: [AimSpot]
    /// Which stops count as inside (the throttled heading the list uses)
    let cone: AimCone
    /// Where the map points: the compass, or the cone's when frozen
    let heading: Double
    /// Not frozen: follow the 60 Hz motion heading (kept here, so only the map updates at that rate)
    let live: Bool
    @State private var position: MapCameraPosition = .automatic
    @State private var shown: Double = 0
    @State private var motion = MotionHeading()
    /// Camera distance per metre of range, adjusted once so the whole cone fits (narrow or wide)
    @State private var factor = 4.0
    /// The range in points on the map as it is now
    @State private var radius: CGFloat?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private func camera(_ h: Double) -> MapCameraPosition {
        .camera(MapCamera(centerCoordinate: here, distance: cone.range * factor, heading: h, pitch: 0))
    }

    private var target: Double { live ? (motion.heading ?? heading) : heading }

    private func turn(to h: Double) {
        // Kept continuous (359 -> 361, not 359 -> 1) so the camera turns the short way
        shown += Geo.angleDiff(h, shown)
        // Motion arrives at 60 Hz already smooth: set directly; the slower compass gets a short ease
        if reduceMotion || (live && motion.heading != nil) { position = camera(shown) }
        else { withAnimation(.easeOut(duration: 0.12)) { position = camera(shown) } }
    }

    var body: some View {
        GeometryReader { geo in
            // You sit at three quarters down: the map is twice that tall, centred on you, and clipped
            let y = geo.size.height * 0.75
            MapReader { proxy in
                Map(position: $position, interactionModes: []) {
                    ForEach(spots) { s in
                        let inside = cone.contains(s.coordinate, from: here)
                        Annotation("", coordinate: s.coordinate, anchor: .center) {
                            Circle().fill(inside ? Theme.accent : Color.gray.opacity(0.5)).frame(width: inside ? 9 : 6, height: inside ? 9 : 6)
                        }
                    }
                    Annotation("", coordinate: here, anchor: .center) {
                        Circle().fill(Color.blue).frame(width: 14, height: 14).overlay(Circle().stroke(Color.white, lineWidth: 2.5))
                    }
                }
                .mapStyle(.standard(elevation: .flat, emphasis: .muted, pointsOfInterest: .excludingAll, showsTraffic: false))
                // The cone's length on screen is measured when the camera moves (asked during layout, the map may not answer)
                .onMapCameraChange(frequency: .continuous) { _ in
                    guard let a = proxy.convert(here, to: .local),
                          let b = proxy.convert(Geo.destination(here, bearing: 0, metres: cone.range), to: .local) else { return }
                    let r = hypot(b.x - a.x, b.y - a.y)
                    guard r > 1, abs(r - (radius ?? 0)) > 0.5 else { return }
                    radius = r
                    refit(r, fit(y, geo.size.width))
                }
                .onChange(of: cone.angle) { _, _ in if let radius { refit(radius, fit(y, geo.size.width)) } }
                // Drawn from the first frame, at the size it is being fitted to until measured
                .overlay { ConeBands(radius: radius ?? fit(y, geo.size.width), angle: cone.angle).allowsHitTesting(false) }
            }
            .frame(width: geo.size.width, height: y * 2)
            .frame(width: geo.size.width, height: geo.size.height, alignment: .top)
            .clipped()
        }
        .allowsHitTesting(false)
        .onAppear { shown = heading; position = camera(heading); if live { motion.start() } }
        .onChange(of: live) { _, on in if on { motion.start() } else { motion.stop() } }
        .onDisappear { motion.stop() }
        .onChange(of: target) { _, h in turn(to: h) }
        .onChange(of: cone.range) { _, _ in radius = nil; position = camera(shown) }
    }

    /// The longest cone that fits: below the top edge, and its full width within the map's
    private func fit(_ y: CGFloat, _ width: CGFloat) -> CGFloat {
        min(y * 0.92, width / 2 * 0.95 / sin(cone.angle / 2 * .pi / 180))
    }

    /// Scale is linear in camera distance: one correction lands the cone at the size that fits
    private func refit(_ r: CGFloat, _ fit: CGFloat) {
        guard r > 1, fit > 1, abs(r - fit) / fit > 0.05 else { return }
        factor *= Double(r / fit)
        position = camera(shown)
    }
}

/// The phone's heading from device motion (gyro-fused, 60 Hz) while the aim map is on screen; nil until it has one.
/// True north when available, else magnetic. `CMDeviceMotion.heading` is the same convention as CLHeading.
@MainActor
@Observable
final class MotionHeading {
    private(set) var heading: Double?
    @ObservationIgnored private let manager = CMMotionManager()

    func start() {
        guard manager.isDeviceMotionAvailable, !manager.isDeviceMotionActive else { return }
        let frames = CMMotionManager.availableAttitudeReferenceFrames()
        let frame: CMAttitudeReferenceFrame = frames.contains(.xTrueNorthZVertical) ? .xTrueNorthZVertical : .xMagneticNorthZVertical
        guard frames.contains(frame) else { return }
        manager.deviceMotionUpdateInterval = 1.0 / 60
        manager.showsDeviceMovementDisplay = true   // the system's calibration prompt when the compass needs it
        manager.startDeviceMotionUpdates(using: frame, to: .main) { [weak self] m, _ in
            MainActor.assumeIsolated {
                guard let self, let m, m.heading >= 0 else { return }
                if let h = self.heading, abs(Geo.angleDiff(m.heading, h)) < 0.2 { return }
                self.heading = m.heading
            }
        }
    }

    func stop() { manager.stopDeviceMotionUpdates(); heading = nil }
}

/// The cone as bands from the centre upwards, each fainter than the last.
private struct ConeBands: View {
    let radius: CGFloat
    let angle: Double
    var body: some View {
        Canvas { ctx, size in
            let c = CGPoint(x: size.width / 2, y: size.height / 2)
            let half = angle / 2
            for i in 0..<AimCone.bands {
                let r0 = radius * CGFloat(i) / CGFloat(AimCone.bands), r1 = radius * CGFloat(i + 1) / CGFloat(AimCone.bands)
                var p = Path()
                p.addArc(center: c, radius: r1, startAngle: .degrees(-90 - half), endAngle: .degrees(-90 + half), clockwise: false)
                p.addArc(center: c, radius: r0, startAngle: .degrees(-90 + half), endAngle: .degrees(-90 - half), clockwise: true)
                p.closeSubpath()
                ctx.fill(p, with: .color(Theme.accent.opacity(AimCone.opacity(i))))
            }
        }
    }
}
