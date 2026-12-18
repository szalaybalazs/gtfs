//
//  TripView.swift
//  timetable
//
//  One vehicle's run: where it is, when it reaches each stop (web/src/pages/TripPage.tsx).
//

import SwiftUI
import CoreLocation

// The marker and the line's fade cut come from the vehicle's reported position (snapped onto the nearest stop-to-stop leg); no
// extrapolation. A step back of a stop or less is ignored (`TripViewModel.steady`), as on the web.
struct TripView: View {
    let target: TripTarget
    @State private var model = TripViewModel()

    /// 400 m in degrees of latitude: legs are straight lines between stops, so curved ones need the room.
    private static let maxOff = 400.0 / 111_000

    /// The vehicle's fix projected onto the nearest stop-to-stop leg: the stop it is heading for and how far along the leg it is (0...1).
    static func snap(_ v: TripVehicle?, _ stops: [TripStop], near hint: Int) -> (next: Int, progress: Double)? {
        guard let v, let lat = v.latitude, let lon = v.longitude, stops.count > 1 else { return nil }
        let k = cos(lat * .pi / 180)
        var best: (next: Int, progress: Double, d: Double)?
        // Only legs near where the timetable says the trip is, so a loop or out-and-back route can't jump to its other leg
        let lo = max(1, hint - 2), hi = min(stops.count - 1, max(hint, 1) + 2)
        guard lo <= hi else { return nil }
        for i in lo...hi {
            guard let aLat = stops[i - 1].lat, let aLon = stops[i - 1].lon, let bLat = stops[i].lat, let bLon = stops[i].lon else { continue }
            let dx = (bLon - aLon) * k, dy = bLat - aLat
            let len2 = dx * dx + dy * dy
            let t = len2 > 0 ? min(1, max(0, ((lon - aLon) * k * dx + (lat - aLat) * dy) / len2)) : 0
            let ex = (lon - aLon) * k - t * dx, ey = (lat - aLat) - t * dy
            let d = ex * ex + ey * ey
            if best == nil || d < best!.d { best = (i, t, d) }
        }
        // Far from every leg (a vehicle still on its way to the line): not on this run
        return best.flatMap { $0.d <= maxOff * maxOff ? ($0.next, $0.progress) : nil }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                if model.trip != nil || (!model.loaded && model.state.errorMessage == nil) {
                    TripHeader(model: model, route: target.route, headsign: target.headsign, tripId: target.tripId, serviceDate: target.serviceDate)
                }
                TripBody(target: target, model: model)
            }
            .padding(16)
        }
        .background(Theme.canvas)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                ReminderButton(options: reminder)
                FollowButton(target: target, trip: model.trip)
            }
        }
        .task { await model.run(target) }
        .refreshable { await FreshRequest.$on.withValue(true) { await model.load(tripId: target.tripId, serviceDate: target.serviceDate) } }
    }

    /// This trip's departure from the stop you came from, while it is still to come
    private var reminder: [ReminderOption] {
        guard let trip = model.trip, let s = trip.stops.first(where: { $0.stopId == target.from }), s.departure > Date() else { return [] }
        let d = Departure(tripId: trip.tripId, serviceDate: trip.serviceDate, stopId: s.stopId, headsign: trip.headsign ?? trip.stops.last?.name, arrival: s.arrival, departure: s.departure,
                          arrivalDelay: s.arrivalDelay, departureDelay: s.departureDelay, realtime: s.realtime, wheelchairAccessible: false, bikesAllowed: false, frontDoor: false, onRequest: false, terminates: false, route: trip.route)
        return [ReminderOption(departure: d, stop: s.name, lat: s.lat, lon: s.lon)]
    }

    /// The stops folded away, the first one too: with more than 10 behind the vehicle, all but the last two before it. In the
    /// map's sheet (`card`) all but the last one: the low sheet has room for a few rows, and the next stop is what matters.
    static func fold(_ stops: [TripStop], vehicle: TripVehicle?, now: Date, card: Bool) -> ClosedRange<Int>? {
        let next = TripPhase(stops, vehicle: vehicle, now: now).nextIndex
        if card { return next > 2 ? 0...(next - 2) : nil }
        return next > 10 ? 0...(next - 3) : nil
    }

    /// "34 min · 12.4 km · 23 stops": the distance follows the route shape when there is one (`pathMetres`, measured once by
    /// the model), else straight lines between stops (marked ~).
    static func stats(_ stops: [TripStop], pathMetres: Double?) -> String? {
        guard stops.count >= 2, let a = stops.first, let b = stops.last else { return nil }
        let minutes = Int((b.arrival.timeIntervalSince(a.departure) / 60).rounded())
        let stopPoints = stops.compactMap { s in s.lat.flatMap { la in s.lon.map { CLLocationCoordinate2D(latitude: la, longitude: $0) } } }
        let metres = pathMetres ?? zip(stopPoints, stopPoints.dropFirst()).reduce(0) { $0 + Geo.distance($1.0, $1.1) }
        guard metres > 0 else { return tr("\(minutes) min · \(stops.count) stops") }
        let km = (pathMetres != nil ? "" : "~") + String(format: "%.1f km", metres / 1000)
        return tr("\(minutes) min · \(km) · \(stops.count) stops")
    }
}

/// Puts the trip on the lock screen and in the Dynamic Island; once there, its menu picks the stop to get off at.
struct FollowButton: View {
    let target: TripTarget
    let trip: Trip?
    @State private var follower = TripFollower.shared

    var body: some View {
        if let trip, trip.stops.last.map({ $0.arrival > Date() }) ?? false {
            if follower.follows(target) {
                Menu {
                    Picker("Get off at", selection: Binding(get: { follower.followed?.to ?? trip.stops.last?.stopId ?? "" }, set: { id in Task { await follower.getOff(at: id, trip) } })) {
                        ForEach(ahead(trip)) { Text($0.name).tag($0.stopId) }
                    }
                    .pickerStyle(.menu)
                    Button("Stop following", systemImage: "xmark", role: .destructive) { Task { await follower.stop() } }
                } label: { Image(systemName: "platter.filled.top.iphone").foregroundStyle(Theme.accent) }
                    .accessibilityLabel("Following")
            } else if TripFollower.canFollow(trip, from: target.from, to: target.to) {
                Button { Task { await follower.start(trip, from: target.from, to: target.to) } } label: {
                    Image(systemName: "platter.filled.top.iphone").foregroundStyle(Color.primary)
                }
                .accessibilityLabel("Follow on the lock screen")
                .alert("Live Activities are off for this app. Turn them on in Settings.", isPresented: Binding(get: { follower.refused }, set: { if !$0 { follower.dismissRefusal() } })) { Button("OK") {} }
            }
        }
    }

    /// The stops after the one you board at (or the one it is leaving now)
    private func ahead(_ trip: Trip) -> [TripStop] {
        let from = trip.stops.firstIndex { $0.stopId == target.from } ?? 0
        return trip.stops.enumerated().filter { $0.offset > from && $0.element.arrival > Date() }.map(\.element)
    }
}

/// Everything under the trip's header card: on its page and in the map's sheet pulled up.
struct TripBody: View {
    let target: TripTarget
    let model: TripViewModel
    /// In the map's sheet, where one body serves every vehicle tapped
    var card = false
    /// These stops of this trip are folded away (nil: none). Decided once, when the trip first loads (the vehicle moving on
    /// doesn't fold more); a tap opens them for good (`EarlierStops`). Another trip (another vehicle tapped on the map) is decided anew.
    @State private var fold: (trip: String, stops: ClosedRange<Int>?)?
    /// The moment the list is drawn for: moved on only when something in it changes (see `keepTime`)
    @State private var now = Date()

    var body: some View {
        Group {
            // The model still holds the last vehicle's trip for a moment after another one is tapped
            let trip = model.trip.flatMap { $0.tripId == target.tripId ? $0 : nil }
            if let message = model.state.errorMessage, trip == nil {
                headed { ErrorView(message: message) { await model.load(tripId: target.tripId, serviceDate: target.serviceDate) } }
            } else if let trip {
                content(trip, now: now)
                    .task(id: trip.tripId) { await keepTime() }
            } else if model.loaded {
                headed { Text("This trip is no longer available.").foregroundStyle(Theme.secondary).padding(24) }
            } else {
                headed { SkeletonStopList(count: 8) }
            }
        }
        .onChange(of: model.trip?.tripId, initial: true) { _, id in
            guard let id, fold?.trip != id, let trip = model.trip else { return }
            fold = (id, TripView.fold(trip.stops, vehicle: model.vehicle, now: Date(), card: card))
        }
    }

    /// Looks every second, but redraws only when the vehicle or the trip has moved on: the rows show clock times, and drawing
    /// a long trip again each second took frames from a sheet being dragged.
    private func keepTime() async {
        while !Task.isCancelled {
            if let stops = model.trip?.stops {
                let t = Date()
                if TripPhase(stops, vehicle: model.vehicle, now: t, steady: model) != TripPhase(stops, vehicle: model.vehicle, now: now, steady: model) { now = t }
            }
            try? await Task.sleep(for: .seconds(1))
        }
    }

    /// In the map's sheet the heading is always there, whatever is under it
    @ViewBuilder private func headed<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(spacing: 0) {
            if card || !model.loaded { SectionTitle("Stops") }
            content()
        }
    }

    private func content(_ trip: Trip, now: Date) -> some View {
        let stops = trip.stops
        let phase = TripPhase(stops, vehicle: model.vehicle, now: now, steady: model)
        let started = phase.started, finished = phase.finished, fix = phase.fix
        let nextIndex = phase.nextIndex
        let reference = stops.first { $0.stopId == target.from }
        let color = Color(hex: trip.route?.color ?? "#6b7280")
        // Seconds only when the data has them (like the web)
        let hasSeconds = stops.contains { TimeFormat.hasSeconds($0.arrival) || TimeFormat.hasSeconds($0.departure) }
        // Stops behind the vehicle are folded (see `TripView.fold`), never the one you came from
        // (Before it is decided, the current position stands in for it so the first frame is already folded.)
        let folded = fold?.trip == trip.tripId ? fold!.stops : TripView.fold(stops, vehicle: model.vehicle, now: now, card: card)
        let fromIndex = stops.firstIndex { $0.stopId == target.from }
        // (nor the one the vehicle last left: the fold is decided once and from a slightly different reading of where the
        // vehicle is, and with that stop folded the vehicle and the line's change of shade had no row to be drawn in)
        func couldFold(_ i: Int) -> Bool { i != fromIndex && (nextIndex < 0 || i < nextIndex - 1) && folded?.contains(i) ?? false }
        // (and never one or two stops: "1 earlier stop" took a row to hide a row; owner, 2026-12-18)
        let enough = stops.indices.filter(couldFold).count >= 3
        func isFolded(_ i: Int) -> Bool { enough && couldFold(i) }
        // How far along the vehicle is between the stop it left and the next one, 0...1; the line is faded up to that point
        let p: Double = fix?.progress ?? 0
        func greyTo(_ i: Int) -> CGFloat {
            if finished { return 48 }
            if !started { return 0 }
            if i < nextIndex - 1 { return 48 }
            if i == nextIndex - 1 { return min(48, 24 + 48 * p) }
            if i == nextIndex { return max(0, 48 * p - 24) }
            return 0
        }
        func run(_ i: Int) -> Int { var n = 0; while isFolded(i + n) { n += 1 }; return n }
        func row(_ i: Int, arrival: RowArrival = .init()) -> TripStopRow {
            TripStopRow(
                stop: stops[i], trip: trip, first: i == 0, last: i == stops.count - 1,
                passed: nextIndex == -1 || i < nextIndex,
                highlighted: stops[i].stopId == target.from,
                color: color, referenceTime: reference?.departure, showSeconds: hasSeconds, greyTo: greyTo(i),
                vehicle: started && !finished && i == nextIndex ? VehicleMark(line: trip.route, color: color, progress: p) : nil,
                arrival: arrival
            )
        }
        return VStack(spacing: 24) {
            VStack(spacing: 0) {
                // (in the map's sheet under the stops: above them they would fill the low sheet)
                if !card, let r = trip.route { AlertsSection(routeIds: [r.routeId], gapBelow: 24) }
                SectionTitle("Stops")
                Card {
                    VStack(spacing: 0) {
                        ForEach(Array(stops.enumerated()), id: \.element.id) { i, stop in
                            if isFolded(i) {
                                if !isFolded(i - 1) {
                                    let n = run(i)
                                    EarlierStops(count: n, color: color, indented: reference != nil, atTop: i == 0) { shown in
                                        ForEach(i..<(i + n), id: \.self) { k in row(k, arrival: .init(shown: shown, order: i + n - 1 - k)) }
                                    }
                                    .id(trip.tripId)
                                }
                            } else {
                                row(i).zIndex(started && !finished && i == nextIndex ? 1 : 0)
                            }
                        }
                    }
                    .padding(.vertical, 8)
                }
            }
            if card, let r = trip.route { AlertsSection(routeIds: [r.routeId]) }
            if let stats = model.stats {
                VStack(spacing: 0) {
                    SectionTitle("Trip details")
                    Card {
                        Text(stats).font(.app(size: 15, weight: .medium)).monospacedDigit()
                            .frame(maxWidth: .infinity, alignment: .leading).padding(16)
                    }
                }
            }
            if !model.path.isEmpty || stops.contains(where: { $0.lat != nil }) {
                VStack(spacing: 0) {
                    SectionTitle("Map")
                    TripMiniMap(trip: trip, vehicle: model.vehicle, path: model.path, box: model.box, color: color)
                }
            }
        }
    }
}

/// How a row that was folded away comes in: its line is there at once, the rest slides down into place, one row after another.
private struct RowArrival: ViewModifier {
    var shown = true
    /// 0: first to come
    var order = 0
    /// The first stop's dot: it stays where it is (EarlierStops draws a small one that grows into its place)
    var grows = false

    func body(content: Content) -> some View {
        // Only these two wait: the row itself moves with the list
        // Each a little sooner after the one before than that one was: a long list neither takes long nor ends with a dozen
        // rows arriving at once (trip.ts `stopInWait`)
        content.animation(.smooth(duration: 0.36).delay(0.04 + 0.32 * (1 - exp(-Double(order) / 5)))) {
            $0.opacity(shown ? 1 : 0).offset(y: shown || grows ? 0 : -12)
        }
    }
}

private struct TripStopRow: View {
    let stop: TripStop
    let trip: Trip
    let first: Bool
    let last: Bool
    let passed: Bool
    let highlighted: Bool
    let color: Color
    let referenceTime: Date?
    var showSeconds = false
    /// The line is faded from the top of the row down to here (0...48); the rest is in colour.
    var greyTo: CGFloat = 0
    var vehicle: VehicleMark? = nil
    var arrival = RowArrival()

    var body: some View {
        let s = stop
        // At the last stop only the arrival matters; elsewhere the departure is the main time
        let main = last ? s.arrival : s.departure
        let delay = last ? (s.arrivalDelay ?? s.departureDelay) : (s.departureDelay ?? s.arrivalDelay)
        let status = RealtimeStatus(realtime: s.realtime, delay: delay)
        let waits = !last && !first && s.departure.timeIntervalSince(s.arrival) >= 60
        // Minutes to or from the selected stop, always positive; blank on the stop itself
        let relative = referenceTime == nil || highlighted ? nil : Int((abs(main.timeIntervalSince(referenceTime!)) / 60).rounded())
        TransitLink(value: StationTarget(
            stationId: s.stationId ?? s.stopId, from: s.stopId, reference: s.arrival, trip: trip.tripId
        )) {
            HStack(spacing: 0) {
                if referenceTime != nil {
                    Text(relative.map { "\($0)'" } ?? "")
                        .font(.app(size: 13, design: .monospaced)).foregroundStyle(Theme.secondary)
                        .frame(width: 34 * TextScale.factor, alignment: .trailing)
                        .padding(.leading, 8)
                        .opacity(passed ? 0.45 : 1)
                        .modifier(arrival)
                }
                ZStack {
                    let top: CGFloat = first ? 24 : 0, bottom: CGFloat = last ? 24 : 48
                    let cut = min(max(greyTo, top), bottom)
                    VStack(spacing: 0) {
                        Color.clear.frame(height: top)
                        // (the line starts round at the first stop: it is seen before the stop's dot comes in over it)
                        color.opacity(0.45).frame(height: cut - top).clipShape(UnevenRoundedRectangle(topLeadingRadius: first ? 4 : 0, topTrailingRadius: first ? 4 : 0))
                        color.frame(height: bottom - cut).clipShape(UnevenRoundedRectangle(topLeadingRadius: first && cut <= top ? 4 : 0, topTrailingRadius: first && cut <= top ? 4 : 0))
                        Color.clear.frame(height: 48 - bottom)
                    }
                    .frame(width: 8)
                    // A passed stop's ring is paler, the dot itself stays solid: see-through, the line's end showed inside the first one
                    Circle().fill(Theme.surface)
                        .overlay(Circle().strokeBorder(highlighted ? Color.primary : color, lineWidth: 2).opacity(passed ? 0.45 : 1))
                        .frame(width: highlighted ? 16 : 10, height: highlighted ? 16 : 10)
                        .modifier(RowArrival(shown: arrival.shown, order: first ? 0 : arrival.order, grows: first))
                }
                .frame(width: 28, height: 48)
                .overlay(alignment: .top) {
                    // Above this stop, by how far the vehicle is from the previous one
                    if let vehicle { vehicle.offset(y: 48 * vehicle.progress - 38) }
                }
                .padding(.trailing, 6)
                Text(s.name).font(.app(size: 17, weight: highlighted ? .bold : .regular)).lineLimit(1)
                    // (rows have one height, the vehicle moves by it: at a larger text size a long name shrinks back, at most to the default size)
                    .minimumScaleFactor(min(1, 1 / TextScale.factor))
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.trailing, 8)
                    .opacity(passed ? 0.45 : 1)
                    .modifier(arrival)
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    // Where it waits: when it really arrives, when it was due to leave (struck), when it really leaves; never the
                    // arrival it was due at as well (owner, 2026-12-18; trip.ts `stopTimes`)
                    if waits { Text(TimeFormat.clock(s.arrival)).font(.app(size: 12)).opacity(0.75) }
                    if status == .late || status == .early, let delay {
                        Text(TimeFormat.clock(main.addingTimeInterval(-Double(delay))))
                            .font(.app(size: 12)).strikethrough().foregroundStyle(Theme.secondary)
                    }
                    Text(TimeFormat.clock(main)).font(.app(size: 16, weight: status == .scheduled ? .regular : .semibold))
                    if showSeconds { Text(":" + TimeFormat.seconds(main)).font(.app(size: 11)).opacity(0.7).padding(.leading, -4) }
                    if status != .scheduled { LiveIcon(size: 14).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 } }
                }
                .monospacedDigit()
                // (the times never wrap: the name gives way)
                .lineLimit(1).fixedSize()
                .foregroundStyle(Theme.color(status))
                .padding(.trailing, 12)
                .opacity(passed ? 0.45 : 1)
                .modifier(arrival)
                Chevron().opacity(passed ? 0.45 : 1).modifier(arrival)
            }
            .padding(.trailing, 12)
            // Without the minutes column the line keeps off the card's edge (web: pl-3)
            .padding(.leading, referenceTime == nil ? 12 : 0)
            .background(highlighted ? Theme.accent.opacity(0.08) : Color.clear)
        }
        .buttonStyle(RowButtonStyle())
    }
}

/// The vehicle on the stop list: its pictogram on a white disc in the line's colour.
struct VehicleMark: View {
    let line: LineRef?
    let color: Color
    /// 0 = just left the previous stop, 1 = at this one.
    let progress: Double

    var body: some View {
        ZStack {
            Circle().fill(Theme.surface)
            if let line { ModeIcon(category: LineCategory.of(line), size: 22, flat: color) }
        }
        .frame(width: 28, height: 28)
        .accessibilityLabel(tr("Vehicle"))
    }
}

/// "12 earlier stops", and those stops once it is tapped. They are made then; the list grows downwards with its line, and
/// the stops slide in along it, the one nearest the vehicle first.
private struct EarlierStops<Rows: View>: View {
    let count: Int
    let color: Color
    let indented: Bool
    /// At the top of the list its line fades in from nothing; under a stop that stays shown it joins that stop's
    let atTop: Bool
    @ViewBuilder let rows: (_ shown: Bool) -> Rows
    @State private var opened = false
    @State private var grown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private static var closedHeight: CGFloat { 44 }
    private static var rowHeight: CGFloat { 48 }

    var body: some View {
        ZStack(alignment: .top) {
            if opened {
                VStack(spacing: 0) { rows(grown || reduceMotion) }
                    .frame(height: grown ? Self.rowHeight * CGFloat(count) : Self.closedHeight, alignment: .bottom)
                    .clipped()
                    // The line's upper end, while the rows come: the same drip the closed fold shows, in the same place, drawn back
                    // as they arrive. One line all the way: the fold's own is gone at once (two over each other were darker)
                    .mask {
                        HStack(spacing: 0) {
                            Rectangle().frame(width: lineX - 4)
                            VStack(spacing: 0) {
                                Drip().frame(width: 8, height: atTop && !grown ? Self.closedHeight : 0)
                                Rectangle()
                            }
                            .frame(width: 16)
                            Rectangle()
                        }
                    }
                    .onAppear { withAnimation(reduceMotion ? nil : .smooth(duration: 0.5)) { grown = true } }
            }
            if !grown { button.transition(.opacity.animation(.easeOut(duration: 0.15))) }
            // The first stop's dot, small at the drip's point, growing down into its place as the line widens (owner, 2026-12-18).
            // Its own: the first stop's row is the last to come out from under the top edge, and the mask would cut its dot.
            // It goes once the row's dot has come in under it
            if atTop && opened {
                Circle().fill(Theme.surface).overlay(Circle().strokeBorder(color, lineWidth: 2).opacity(0.45))
                    .opacity(grown ? 0 : 1).animation(.linear(duration: 0.12).delay(0.5), value: grown)
                    .frame(width: 10, height: 10)
                    .scaleEffect(grown ? 1 : 0.3)
                    .offset(x: lineX - 1, y: grown ? 19 : 0)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .allowsHitTesting(false)
            }
        }
    }

    /// Where the line's 8 points start in a row
    private var lineX: CGFloat { (indented ? 8 + 34 * TextScale.factor : 12) + 10 }

    private var button: some View {
        Button { opened = true } label: {
            HStack(spacing: 0) {
                if indented { Color.clear.frame(width: 34 * TextScale.factor).padding(.leading, 8) }
                // At the top of the list the line begins as a drip: a point that widens to the line (owner, 2026-12-18)
                Group { if atTop { Drip().fill(color.opacity(0.45)) } else { color.opacity(0.45) } }
                    .frame(width: 8, height: Self.closedHeight)
                    .opacity(opened ? 0 : 1)
                    .frame(width: 28)
                    .padding(.trailing, 6)
                HStack(spacing: 5) {
                    Image(systemName: "chevron.up").font(.app(size: 11, weight: .semibold))
                    Text(tr("\(count) earlier stops")).font(.app(size: 15, weight: .medium))
                }
                .foregroundStyle(Theme.accent)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.trailing, 12)
            .padding(.leading, indented ? 0 : 12)
            .contentShape(Rectangle())
        }
        // (no pressed look: the row's grey showed through the drip and stayed over it as the stops came; the list opening
        // at once is the answer to the touch)
        .buttonStyle(Still())
    }
}

private struct Still: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label }
}

/// A line's beginning: a round point at the top that widens to the full width at the bottom, quickly at first
private struct Drip: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        guard r.height > 0 else { return p }
        let tip = min(1.2, r.width / 2), h = r.height
        p.move(to: CGPoint(x: r.midX - tip, y: r.minY + tip))
        p.addArc(center: CGPoint(x: r.midX, y: r.minY + tip), radius: tip, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: false)
        p.addCurve(to: CGPoint(x: r.maxX, y: r.maxY), control1: CGPoint(x: r.midX + tip, y: r.minY + h * 0.55), control2: CGPoint(x: r.maxX, y: r.minY + h * 0.6))
        p.addLine(to: CGPoint(x: r.minX, y: r.maxY))
        p.addCurve(to: CGPoint(x: r.midX - tip, y: r.minY + tip), control1: CGPoint(x: r.minX, y: r.minY + h * 0.6), control2: CGPoint(x: r.midX - tip, y: r.minY + h * 0.55))
        p.closeSubpath()
        return p
    }
}
