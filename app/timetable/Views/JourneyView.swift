//
//  JourneyView.swift
//  timetable
//
//  One journey: its map and every leg in order (web/src/pages/JourneyPage.tsx).
//

import SwiftUI
import MapKit

/// The journey as it stands: real times, the other vehicles you could take, and where they all are.
@MainActor
@Observable
final class JourneyViewModel {
    private(set) var journey: Journey
    private(set) var options: [Int: [Journey.Ride]] = [:]
    private(set) var updated: Date?
    private(set) var paths: [Int: [CLLocationCoordinate2D]] = [:]
    /// The walks' lines by leg, along Apple Maps' walking routes; a walk without one is drawn straight
    private(set) var walkPaths: [Int: [CLLocationCoordinate2D]] = [:]
    private let map = MapViewModel()
    /// The vehicles of the rides and of the other ways on
    var vehicles: [Vehicle] {
        let trips = Set((journey.rides + options.values.flatMap { $0 }).map { "\($0.tripId)|\($0.serviceDate.filter(\.isNumber))" })
        return map.vehicles.filter { v in v.tripId.map { trips.contains("\($0)|\((v.serviceDate ?? "").filter(\.isNumber))") } ?? false }
    }
    /// Vehicles report for the next hour or so
    private var isNow: Bool { journey.departure.timeIntervalSinceNow < 3600 && journey.arrival > Date() }

    init(_ journey: Journey) { self.journey = journey }

    func run(walkKmh: Double) async {
        if paths.isEmpty { paths = await ScheduleStore.shared.paths(journey) }
        while !Task.isCancelled {
            let stops = await look(walkKmh)
            guard isNow else {
                try? await Task.sleep(for: .seconds(30))
                continue
            }
            for await _ in await ScheduleStore.shared.watch(stops.sorted()) {
                // Other vehicles came into view at stops not listened to yet, or you are there
                if !(await look(walkKmh)).isSubset(of: stops) || !isNow { break }
            }
        }
    }

    /// The walks along the streets: asked once per journey, the ends first known from planning, the changes now
    func walks() async {
        for (i, leg) in journey.legs.enumerated() {
            // A change on the spot has no line worth asking for
            // (nor has a change inside a station: it is no street walk)
            guard case .walk(let w) = leg, walkPaths[i] == nil, w.metres >= 30, w.minS == 0 else { continue }
            if let line = await WalkRouter.shared.path(w), !Task.isCancelled { walkPaths[i] = line }
        }
    }

    private func look(_ walkKmh: Double) async -> Set<String> {
        let before = journey
        let now = await ScheduleStore.shared.now(before, walkKmh: walkKmh)
        guard !Task.isCancelled else { return now.stops }
        // (caught in the meantime: the next look has it)
        if journey == before, now.journey != journey { journey = now.journey }
        if now.options != options { options = now.options }
        if let at = now.updated { updated = at }
        return now.stops
    }

    /// You are on the ride at `at` after all
    func caught(_ at: Int) { journey = journey.caught(at) }

    /// One look at the newest times, for a moment awake in the background
    func refresh(walkKmh: Double) async {
        await ScheduleStore.shared.fetchFresh(await look(walkKmh).sorted(), fresh: false)
        _ = await look(walkKmh)
    }

    /// The vehicles around the rides still ahead
    func follow() async {
        while !Task.isCancelled {
            let ahead = journey.rides.filter { $0.arrival > Date() }
            if isNow, let region = region(ahead.flatMap { r in ([r.from] + r.via + [r.to]).map(\.coordinate) + Self.approach(r.from) }) { await map.loadVehicles(region) }
            try? await Task.sleep(for: .seconds(MapViewModel.refreshSeconds))
        }
    }

    /// Vehicles still on their way to where you board: about 2 km around it
    private static func approach(_ p: JourneyPoint) -> [CLLocationCoordinate2D] {
        [-1.0, 1].map { .init(latitude: p.lat + $0 * 0.02, longitude: p.lon + $0 * 0.025) }
    }

    /// The whole journey in view, with the vehicles coming to it
    var wideRegion: MKCoordinateRegion? { region(shape + vehicles.map(\.coordinate)) }
    var region: MKCoordinateRegion? { region(shape) }
    private var shape: [CLLocationCoordinate2D] {
        (journey.legs.flatMap { leg -> [JourneyPoint] in
            switch leg { case .walk(let w): [w.from, w.to]; case .ride(let r): [r.from] + r.via + [r.to] }
        }.map(\.coordinate) + paths.values.flatMap { $0 })
    }

    private func region(_ points: [CLLocationCoordinate2D]) -> MKCoordinateRegion? {
        guard let a = points.map(\.latitude).min(), let b = points.map(\.latitude).max(), let c = points.map(\.longitude).min(), let d = points.map(\.longitude).max() else { return nil }
        return MKCoordinateRegion(center: .init(latitude: (a + b) / 2, longitude: (c + d) / 2),
                                  span: .init(latitudeDelta: max((b - a) * 1.35, 0.005), longitudeDelta: max((d - c) * 1.35, 0.005)))
    }
}

extension JourneyExit {
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lon) }
}

extension JourneyPoint {
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lon) }
}

struct JourneyView: View {
    @State private var model: JourneyViewModel
    @State private var full = false
    private let active = ActiveJourney.shared
    @Environment(AppSettings.self) private var settings
    @Environment(\.dismiss) private var dismiss

    init(journey: Journey) { _model = State(initialValue: JourneyViewModel(journey)) }

    var body: some View {
        let journey = model.journey
        ScrollView {
            VStack(spacing: 24) {
                JourneyMap(model: model, big: false, onSelect: { _ in full = true }, onMapTap: { full = true })
                    .frame(height: 220)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .accessibilityAddTraits(.isButton)
                if active.model?.journey.id != journey.id, journey.arrival > Date(), let goal = PlannerViewModel.shared.goal(of: journey) {
                    // Back to the list: the journey is in the bar at the bottom now, and this page would only repeat it (owner, 2026-12-18)
                    Button { withAnimation { active.start(journey, to: goal) }; dismiss() } label: {
                        Text("Start journey").font(.app(size: 17, weight: .semibold)).foregroundStyle(.white)
                            .frame(maxWidth: .infinity).padding(.vertical, 14)
                            .background(Color(hex: "#b5179e"), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
                JourneyTimeline(model: model)
            }
            .padding(16)
        }
        .background(Theme.canvas)
        .navigationTitle("\(TimeFormat.clock(journey.departure)) – \(TimeFormat.clock(journey.arrival))")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Text(journeyMinutes(journey.arrival.timeIntervalSince(journey.departure))).font(.app(size: 15, weight: .medium)).foregroundStyle(Theme.secondary)
            }
        }
        .task { await model.run(walkKmh: settings.walkKmh) }
        .task { await model.follow() }
        .task { await model.walks() }
        .journeyFullMap(model, isPresented: $full)
    }
}

extension View {
    /// The journey's map over the whole screen
    func journeyFullMap(_ model: JourneyViewModel, isPresented: Binding<Bool>) -> some View {
        sheet(isPresented: isPresented) {
            NavigationStack {
                JourneyFullMap(model: model)
                    .transitDestinations()
                    .toolbar(.hidden, for: .navigationBar)
                    .fullMapClose { isPresented.wrappedValue = false }
            }
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
        }
    }
}

/// In a started journey: whether the rest can be changed from a ride on, and doing it
struct JourneySwaps {
    let at: (Int) -> Bool
    let pick: (Int) -> Void
}

/// What to do now, how fresh the times are, then every leg in order.
struct JourneyTimeline: View {
    let model: JourneyViewModel
    var swaps: JourneySwaps?

    var body: some View {
        let journey = model.journey
        VStack(spacing: 12) {
            SectionTitle(title: "Details") {
                if let updated = model.updated, journey.rides.contains(where: \.live) {
                    RefreshedAge(updated: updated)
                        .accessibilityElement(children: .combine).accessibilityLabel("Live times")
                }
            }
            .padding(.bottom, -8)
            // Only while choosing: once started, hurrying and risky changes are the bar's and the warnings' to say (owner, 2026-12-18)
            if swaps == nil { HurryNow(journey: journey) }
            Card {
                VStack(spacing: 0) {
                    ForEach(Array(journey.legs.enumerated()), id: \.offset) { i, leg in
                        switch leg {
                        case .walk(let w): WalkRow(started: swaps != nil, walk: w, first: i == 0, last: i == journey.legs.count - 1, arrival: journey.arrival)
                        case .ride(let r): RideRows(ride: r, options: model.options[i] ?? [], brief: brief(i, journey), at: i, swaps: swaps,
                                                    mark: journey.lost(at: i) ? TroubleChip.red : swaps != nil && r == journey.step(Date()).step.ride ? Theme.accent : nil)
                        }
                    }
                }
                .padding(.vertical, 12)
            }
        }
    }
}

/// Only the next vehicle to board lists the others that go there; later ones fold theirs into a line, unless theirs is the
/// one needed now: the change to it is missed, or it is cancelled. (shared/src/planner/usePlanner.ts `othersFolded`)
private func brief(_ i: Int, _ j: Journey) -> Bool {
    guard case .ride(let r) = j.legs[i], !r.cancelled else { return false }
    if i > 0, case .walk(let w) = j.legs[i - 1], let c = w.connection, c.missed { return false }
    let now = Date()
    return j.legs[..<i].contains { if case .ride(let b) = $0 { b.departure > now } else { false } }
}

/// Rides along their line's own path in its colour, walks dotted, and the vehicles you are about to take.
struct JourneyMap: View {
    let model: JourneyViewModel
    let big: Bool
    var selection: MapSelection?
    let onSelect: (MapSelection) -> Void
    var onMapTap: (() -> Void)?
    /// Close enough for the stops passed on the way not to cover the times
    private var close: Bool { span < 0.05 }
    /// The latitudes in view, to about a seventh: where the labels have room depends on it
    @State private var span = 1.0
    private static let spans = (0..<48).map { 0.003 * pow(1.15, Double($0)) }

    var body: some View {
        if let region = big ? model.wideRegion : model.region {
            AppMapView(initialRegion: region, regionID: "\(model.paths.count)", lines: lines, stops: stops,
                       vehicles: model.vehicles.map { MapVehicle(id: $0.id, coordinate: $0.coordinate, bearing: $0.bearing, line: $0.route) },
                       selectedVehicleId: { if case .vehicle(let id)? = selection { id } else { nil } }(),
                       interactive: big, showsUserLocation: true, showsCompass: big,
                       spanSteps: big ? Self.spans : [], onSpan: { if big { span = $0 } },
                       onTapStop: { onSelect($0.selection) }, onTapVehicle: { onSelect($0.selection) }, onTapMap: onMapTap)
        } else { Theme.fill }
    }

    private func color(_ r: Journey.Ride) -> Color { Color.line(r.line.color ?? "#6b7280") }

    private var lines: [MapLine] {
        model.journey.legs.enumerated().map { i, leg -> MapLine in
            switch leg {
            // Along the streets between the ends walked between: a metro platform's exit, not its point (a straight link joins them)
            case .walk(let w):
                let way = model.walkPaths[i] ?? [w.fromExit?.coordinate ?? w.from.coordinate, w.toExit?.coordinate ?? w.to.coordinate]
                return MapLine(id: "\(i)", coordinates: (w.fromExit == nil ? [] : [w.from.coordinate]) + way + (w.toExit == nil ? [] : [w.to.coordinate]), color: .secondary, width: 5, dotted: true)
            case .ride(let r): return MapLine(id: "\(i)", coordinates: model.paths[i] ?? ([r.from] + r.via + [r.to]).map(\.coordinate), color: color(r), width: 5)
            }
        }
    }

    /// What the full map says without a card (owner, 2026-12-23): at each stop you board at when, on what and for how long; at a
    /// change when you get there too ("08:28 → 08:31"), in one label, as its two stops are often side by side; at the end when
    /// you are there.
    private var stops: [MapStop] {
        var out: [MapStop] = []
        let rides = model.journey.rides
        let last: Journey.Walk? = if case .walk(let w)? = model.journey.legs.last { w } else { nil }
        for (i, r) in rides.enumerated() {
            func stop(_ p: JourneyPoint, _ n: Int, _ time: String?, main: Bool = true, ride: MapRideNote? = nil) {
                let sel = MapSelection.station(p.stopId ?? "", stopId: p.stopId)
                out.append(MapStop(id: "\(i)-\(n)", coordinate: p.coordinate, selection: sel, tint: color(r), filled: main, dot: main ? 13 : 7,
                                   time: big ? time : nil, realtime: r.live, ride: big ? ride : nil, selected: selection == sel, tappable: big))
            }
            if big, close { for (n, p) in r.via.enumerated() { stop(p, n + 1, nil, main: false) } }
            let leaves = TimeFormat.clock(r.departure), before = i > 0 ? TimeFormat.clock(rides[i - 1].arrival) : nil
            // (getting off first: the next label lies over its dot where the two stops are one)
            let end = i == rides.count - 1 && (last?.metres ?? 0) >= 100
            stop(r.to, r.via.count + 1, end ? TimeFormat.clock(r.arrival) : nil)
            stop(r.from, 0, before.map { "\($0) → \(leaves)" } ?? leaves, ride: MapRideNote(line: r.line, minutes: max(1, Int((r.arrival.timeIntervalSince(r.departure) / 60).rounded()))))
        }
        if let w = last {
            out.append(MapStop(id: "end", coordinate: w.to.coordinate, selection: .journey, tint: Theme.accent, dot: 16, time: big ? TimeFormat.clock(model.journey.arrival) : nil, tappable: false))
        }
        return big ? apart(out) : out
    }

    /// Labels out of each other's way: under the dot, over it, or a row further, wherever the fewest labels and dots are covered
    private func apart(_ stops: [MapStop]) -> [MapStop] {
        let scale = UIScreen.main.bounds.height * 0.92 / span, text = TextScale.factor
        func at(_ s: MapStop) -> CGPoint { CGPoint(x: s.coordinate.longitude * cos(s.coordinate.latitude * .pi / 180) * scale, y: -s.coordinate.latitude * scale) }
        let dots = stops.filter { $0.dot > 10 }.map { (id: $0.id, at: at($0)) }
        var taken: [CGRect] = [], out = stops
        for (i, s) in stops.enumerated() {
            guard let time = s.time else { continue }
            let p = at(s), size = CGSize(width: (time.count > 5 ? 108 : s.ride == nil ? 50 : 82) * text, height: (s.ride == nil ? 18 : 36) * text)
            let row = 38 * text, over = -(size.height + 18)
            func box(_ lift: CGFloat) -> CGRect { CGRect(x: p.x - size.width / 2, y: p.y + 9 + lift, width: size.width, height: size.height) }
            func cost(_ b: CGRect) -> Int {
                taken.filter { $0.intersects(b) }.count * 10 + dots.filter { $0.id != s.id && b.insetBy(dx: -4, dy: -4).contains($0.at) && hypot($0.at.x - p.x, $0.at.y - p.y) > 8 }.count
            }
            let lift = [0, over, row, over - row, 2 * row, over - 2 * row].min { cost(box($0)) < cost(box($1)) } ?? 0
            out[i].lift = lift
            taken.append(box(lift))
        }
        return out
    }
}

/// The whole screen. The journey itself is on the map (no sheet with it: that is where you came from; owner, 2026-12-23); a stop
/// or vehicle tapped has its card, a tap beside them closes it.
private struct JourneyFullMap: View {
    let model: JourneyViewModel
    @State private var selection: MapSelection?

    var body: some View {
        JourneyMap(model: model, big: true, selection: selection, onSelect: { selection = $0 }, onMapTap: { selection = nil })
            .ignoresSafeArea(edges: .bottom)
            .mapCardSheet(selection: $selection) { card($0) }
    }

    @ViewBuilder private func card(_ selection: MapSelection) -> some View {
        switch selection {
        case .journey: EmptyView()
        case .vehicle(let id):
            if let v = model.vehicles.first(where: { $0.id == id }) { VehicleCard(vehicle: v) }
        case .station(let id, let stopId):
            let time = model.journey.rides.lazy.compactMap { r -> (at: Date, status: RealtimeStatus)? in
                r.from.stopId == stopId ? (r.departure, r.status) : r.to.stopId == stopId ? (r.arrival, r.arrivalStatus) : nil
            }.first
            StopCard(stationId: id, stopId: stopId, fallbackName: model.journey.rides.lazy.flatMap { [$0.from] + $0.via + [$0.to] }.first { $0.stopId == stopId }?.name, time: time)
        }
    }
}

private enum JourneyColumns {
    static var time: CGFloat { 52 * TextScale.factor }
    static let line: CGFloat = 28
}

/// A time, the line or dots beside it, then the row's own content.
private struct JourneyRow<Mark: View, Content: View>: View {
    var time: Date?
    var status = RealtimeStatus.scheduled
    /// The timetable's time, crossed out beside a real one that differs
    var planned: Date?
    @ViewBuilder var mark: Mark
    @ViewBuilder var content: Content

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .trailing, spacing: 0) {
                Text(time.map(TimeFormat.clock) ?? "").font(.app(size: 15, weight: .semibold)).foregroundStyle(Theme.color(status))
                if let planned, status == .late || status == .early {
                    Text(TimeFormat.clock(planned)).font(.app(size: 12)).strikethrough().foregroundStyle(Theme.secondary)
                }
            }
            .monospacedDigit()
            .frame(width: JourneyColumns.time, alignment: .trailing)
            mark.frame(width: JourneyColumns.line).frame(maxHeight: .infinity)
            content.frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.trailing, 16)
        .fixedSize(horizontal: false, vertical: true)
    }
}

private struct WalkRow: View {
    var started = false
    let walk: Journey.Walk
    let first: Bool
    let last: Bool
    let arrival: Date

    var body: some View {
        // (none at a platform of the stop picked: the ride's own first or last row is the end)
        let there = walk.role != .transfer && walk.metres == 0 && walk.seconds == 0
        if first, !there { end(walk.start, walk.from.name ?? tr("My location")) }
        // A change on the same platform still says how much time there is
        if walk.seconds >= 30 || walk.role == .transfer {
            JourneyRow {
                VStack(spacing: 5) { ForEach(0..<5, id: \.self) { _ in Circle().fill(Theme.secondary.opacity(0.5)).frame(width: 4, height: 4) } }.padding(.vertical, 6)
            } content: {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Image(systemName: walk.seconds < 30 ? "arrow.triangle.2.circlepath" : "figure.walk").frame(width: 18)
                        Text(walk.seconds < 30 ? tr("Change here") : ([tr("\(minutes(walk.seconds)) min walk"), "\(walk.metres) m"] + exits).joined(separator: " · "))
                    }
                    .font(.app(size: 15, weight: .medium)).foregroundStyle(Theme.secondary)
                    if let c = walk.connection, walk.role == .transfer { spare(c) }
                }
                .padding(.vertical, 8)
            }
        }
        if last, !there { end(arrival, walk.to.name ?? tr("Destination")) }
    }

    private func minutes(_ s: Int) -> Int { max(1, Int((Double(s) / 60).rounded())) }

    /// The metro exits the walk uses: "Exit C" where it leaves a platform, "Entrance A" where it goes down to one (the same
    /// letters name both), "by lift" for a lift; nothing for an exit without a letter
    private var exits: [String] {
        [walk.fromExit.flatMap { $0.lift ? tr("Exit by lift") : $0.label.isEmpty ? nil : tr("Exit \($0.label)") },
         walk.toExit.flatMap { $0.lift ? tr("Entrance by lift") : $0.label.isEmpty ? nil : tr("Entrance \($0.label)") }].compactMap { $0 }
    }

    /// A solid chip says what it is, the sentence beside it is ordinary text: coloured text was hard to read (owner, style C)
    private func flagged(_ word: String, risky: Bool, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            TroubleChip(word: word, risky: risky)
            Text(text).font(.app(size: 15)).foregroundStyle(Color.primary).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.top, 2)
    }

    @ViewBuilder private func spare(_ c: Journey.Connection) -> some View {
        if Double(c.availableS) < walk.leastS(1.3) {
            flagged(tr("Missed"), risky: false, tr("You won’t make this change"))
        } else if c.isRisky, !started {
            flagged(tr("Risky"), risky: true, c.ifMissed.map { tr("Miss it and you arrive at \(TimeFormat.clock($0))") } ?? tr("Risky change"))
        } else {
            Text(tr("\(c.marginS / 60) min to spare")).font(.app(size: 13)).foregroundStyle(Theme.secondary)
        }
    }

    private func end(_ time: Date, _ name: String) -> some View {
        JourneyRow(time: time) {
            Circle().fill(Theme.accent).frame(width: 12, height: 12)
        } content: { Text(name).font(.app(size: 17, weight: .semibold)).padding(.vertical, 8) }
    }
}

private struct RideRows: View {
    let ride: Journey.Ride
    let options: [Journey.Ride]
    /// The other vehicles folded into one line
    let brief: Bool
    /// Its place in the legs
    let at: Int
    let swaps: JourneySwaps?
    /// The border of its badge: the vehicle to take now, or one that can't be caught
    let mark: Color?
    @State private var open = false
    @State private var othersOpen = false

    private var color: Color { Color.line(ride.line.color ?? "#6b7280") }

    var body: some View {
        stop(ride.from, ride.departure, ride.scheduledDeparture, ride.status, top: true)
        JourneyRow { color.frame(width: 6) } content: {
            NavigationLink(value: target(ride)) {
                HStack(spacing: 8) {
                    LineBadge(line: ride.line).squeezeHighlight(mark != nil, color: mark ?? .clear, radius: 5, gap: 1)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(ride.headsign ?? "").font(.app(size: 15, weight: .medium)).lineLimit(2).multilineTextAlignment(.leading)
                        if ride.cancelled {
                            Text("Cancelled").font(.app(size: 13, weight: .semibold)).foregroundStyle(Theme.late)
                        } else if ride.live {
                            HStack(spacing: 4) { LiveIcon(size: 11); Text(punctuality) }
                                .font(.app(size: 13, weight: .medium)).foregroundStyle(Theme.color(ride.status))
                        }
                    }
                    Spacer(minLength: 4)
                    Chevron()
                }
                .padding(.vertical, 6).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        if let swaps, swaps.at(at) {
            JourneyRow { color.frame(width: 6) } content: {
                Button { swaps.pick(at) } label: {
                    Text("Other ways on").font(.app(size: 13, weight: .semibold)).foregroundStyle(Theme.accent).lineLimit(1)
                        .padding(.horizontal, 12).padding(.vertical, 7).background(Theme.fill, in: Capsule()).contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .padding(.vertical, 6)
            }
        }
        JourneyRow { color.frame(width: 6) } content: {
            Button { withAnimation(.easeInOut(duration: 0.2)) { open.toggle() } } label: {
                HStack(spacing: 4) {
                    Text(tr("\(ride.via.count + 1) stops") + " · " + journeyMinutes(from: ride.departure, to: ride.arrival))
                    if !ride.via.isEmpty { Image(systemName: "chevron.down").font(.app(size: 11, weight: .bold)).rotationEffect(.degrees(open ? 180 : 0)) }
                }
                .font(.app(size: 13)).foregroundStyle(Theme.secondary).padding(.vertical, 6).contentShape(Rectangle())
            }
            .buttonStyle(.plain).disabled(ride.via.isEmpty)
        }
        if open {
            ForEach(Array(ride.via.enumerated()), id: \.offset) { _, p in
                JourneyRow {
                    ZStack { color.frame(width: 6); Circle().fill(Theme.surface).frame(width: 4, height: 4) }
                } content: { Text(p.name ?? "").font(.app(size: 15)).padding(.vertical, 5) }
            }
        }
        if !options.isEmpty {
            JourneyRow { color.frame(width: 6) } content: { others.padding(.vertical, 6) }
        }
        stop(ride.to, ride.arrival, ride.scheduledArrival, ride.arrivalStatus, top: false)
    }

    private var punctuality: String {
        let m = Int((Double(abs(ride.delay)) / 60).rounded())
        return ride.status == .onTime ? tr("On time") : ride.delay > 0 ? tr("\(m) min late") : tr("\(m) min early")
    }

    private func target(_ r: Journey.Ride) -> TripTarget {
        TripTarget(tripId: r.tripId, serviceDate: r.serviceDate, from: r.from.stopId, to: r.to.stopId, route: r.line, headsign: r.headsign)
    }

    /// What else goes there: you may be at the stop sooner than planned, or miss this one
    private var others: some View {
        VStack(alignment: .leading, spacing: 8) {
            if brief {
                Button { withAnimation(.easeInOut(duration: 0.2)) { othersOpen.toggle() } } label: {
                    HStack(spacing: 4) {
                        Text(tr("These go there too") + " · \(options.count)")
                        Image(systemName: "chevron.down").font(.app(size: 11, weight: .bold)).rotationEffect(.degrees(othersOpen ? 180 : 0))
                    }
                    .font(.app(size: 13)).foregroundStyle(Theme.secondary).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            } else {
                Text("These go there too").font(.app(size: 13)).foregroundStyle(Theme.secondary)
            }
            ForEach(brief && !othersOpen ? [] : options, id: \.self) { o in
                NavigationLink(value: target(o)) {
                    HStack(spacing: 8) {
                        LineBadge(line: o.line)
                        HStack(spacing: 3) {
                            Text(TimeFormat.clock(o.departure)).foregroundStyle(Theme.color(o.status))
                            if o.live { LiveIcon(size: 11).foregroundStyle(Theme.color(o.status)) }
                        }
                        .font(.app(size: 15, weight: .medium)).monospacedDigit()
                        Spacer(minLength: 0)
                        // When this one gets you to the destination; not when it reaches this ride's last stop (a change, not where you go)
                        if let there = o.destinationArrival {
                            Image(systemName: "arrow.right").font(.app(size: 11, weight: .bold)).foregroundStyle(Theme.secondary)
                            Text(tr("arrive \(TimeFormat.clock(there))")).font(.app(size: 15, weight: .medium)).monospacedDigit().lineLimit(1)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func stop(_ p: JourneyPoint, _ time: Date, _ planned: Date, _ status: RealtimeStatus, top: Bool) -> some View {
        JourneyRow(time: time, status: status, planned: planned) {
            ZStack {
                VStack(spacing: 0) { (top ? Color.clear : color); (top ? color : Color.clear) }.frame(width: 6)
                Circle().fill(Theme.surface).overlay(Circle().strokeBorder(color, lineWidth: 3)).frame(width: 14, height: 14)
            }
        } content: {
            NavigationLink(value: StationTarget(stationId: p.stopId ?? "", from: p.stopId)) {
                Text(p.name ?? "").font(.app(size: 17, weight: .semibold)).multilineTextAlignment(.leading).padding(.vertical, 8).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }
}
