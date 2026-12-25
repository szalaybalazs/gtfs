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
    var isNamed: Bool { lift || !label.isEmpty || name != nil }
    /// "Exit C", "Exit: Sütő utca", "Exit by lift", or just "Exit" (usePlanner.ts `exitName`)
    func title(entering: Bool) -> String {
        if lift { return entering ? tr("Entrance by lift") : tr("Exit by lift") }
        if !label.isEmpty { return entering ? tr("Entrance \(label)") : tr("Exit \(label)") }
        if let name { return entering ? tr("Entrance: \(name)") : tr("Exit: \(name)") }
        return entering ? tr("Entrance") : tr("Exit")
    }
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lon) }
}

extension JourneyPoint {
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lon) }
}

struct JourneyView: View {
    @State private var model: JourneyViewModel
    @State private var full = false
    @State private var replacing = false
    private let active = ActiveJourney.shared
    @Environment(AppSettings.self) private var settings
    @Environment(\.dismiss) private var dismiss

    init(journey: Journey) { _model = State(initialValue: JourneyViewModel(journey)) }

    var body: some View {
        let journey = model.journey
        ScrollView {
            VStack(spacing: Theme.gap) {
                JourneyMap(model: model, big: false, onSelect: { _ in full = true }, onMapTap: { full = true })
                    .frame(height: 220)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .accessibilityAddTraits(.isButton)
                if active.model?.journey.id != journey.id, journey.arrival > Date(), let goal = PlannerViewModel.shared.goal(of: journey) {
                    // Back to the list: the journey is in the bar at the bottom now, and this page would only repeat it (owner, 2026-12-18)
                    // (from the vehicle you are on it is easily pressed with another one still running: asked then; owner, 2026-12-23)
                    let start = { withAnimation { active.start(journey, to: goal) }; dismiss() }
                    Button { if active.model != nil, journey.rides.first?.caught == true { replacing = true } else { start() } } label: {
                        Text("Start journey").font(.app(size: 17, weight: .semibold)).foregroundStyle(.white)
                            .frame(maxWidth: .infinity).padding(.vertical, 14)
                            .background(Color(hex: "#b5179e"), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .confirmationDialog("Another journey is under way. Start this one instead?", isPresented: $replacing, titleVisibility: .visible) {
                        Button("Start journey", action: start)
                    }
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
    /// Where to stand on the metro, once the schedule is read
    @State private var metro: MetroDoors?

    var body: some View {
        let journey = model.journey
        VStack(spacing: 0) {
            SectionTitle(title: "Details") {
                if let updated = model.updated, journey.rides.contains(where: \.live) {
                    RefreshedAge(updated: updated)
                        .accessibilityElement(children: .combine).accessibilityLabel("Live times")
                }
            }
            VStack(spacing: Theme.gap) {
                // Only while choosing: once started, hurrying and risky changes are the bar's and the warnings' to say (owner, 2026-12-18)
                if swaps == nil { HurryNow(journey: journey) }
                Card {
                    VStack(spacing: 0) {
                        ForEach(Array(journey.legs.enumerated()), id: \.offset) { i, leg in
                            switch leg {
                            case .walk(let w): WalkRow(started: swaps != nil, walk: w, first: i == 0, last: i == journey.legs.count - 1, arrival: journey.arrival)
                            case .ride(let r): RideRows(ride: r, options: model.options[i] ?? [], brief: brief(i, journey), at: i, swaps: swaps,
                                                        mark: journey.lost(at: i) ? TroubleChip.red : nil, next: journey.nextLine(after: i), metro: metro)
                            }
                        }
                    }
                    .padding(.vertical, 12)
                }
            }
        }
        .headedSection()
        .task { metro = await ScheduleStore.shared.metroDoors() }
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

private extension Journey {
    /// The line of the ride after the one at `i`
    func nextLine(after i: Int) -> LineRef? { legs[(i + 1)...].lazy.compactMap { if case .ride(let r) = $0 { r.line } else { nil } }.first }
}

/// Rides along their line's own path in its colour, walks dotted, and the vehicles you are about to take.
struct JourneyMap: View {
    let model: JourneyViewModel
    let big: Bool
    var selection: MapSelection?
    let onSelect: (MapSelection) -> Void
    var onMapTap: (() -> Void)?
    /// Close enough for the stops passed on the way not to cover the times
    @State private var close = false
    /// Closer still: metro exits, with their names
    @State private var near = false

    var body: some View {
        if let region = big ? model.wideRegion : model.region {
            AppMapView(initialRegion: region, regionID: "\(model.paths.count)", lines: inside + lines, stops: stops, labels: big ? labels : [],
                       vehicles: model.vehicles.map { MapVehicle(id: $0.id, coordinate: $0.coordinate, bearing: $0.bearing, line: $0.route) },
                       selectedVehicleId: { if case .vehicle(let id)? = selection { id } else { nil } }(),
                       interactive: big, showsUserLocation: true, showsCompass: big,
                       onNear: { near = $0 }, spanSteps: [0.05], onSpan: { close = $0 < 0.05 },
                       onTapStop: { onSelect($0.selection) }, onTapVehicle: { onSelect($0.selection) }, onTapMap: onMapTap)
        } else { Theme.fill }
    }

    private func color(_ r: Journey.Ride) -> Color { Color.mapLine(r.line.color ?? "#6b7280") }

    private var lines: [MapLine] {
        model.journey.legs.enumerated().map { i, leg -> MapLine in
            switch leg {
            // Along the streets between the ends walked between: a metro platform's exit, not its point (`inside` joins them)
            case .walk(let w):
                let way = model.walkPaths[i] ?? [w.fromExit?.coordinate ?? w.from.coordinate, w.toExit?.coordinate ?? w.to.coordinate]
                return MapLine(id: "\(i)", coordinates: way, color: .secondary, width: 5, dotted: true)
            case .ride(let r): return MapLine(id: "\(i)", coordinates: model.paths[i] ?? ([r.from] + r.via + [r.to]).map(\.coordinate), color: color(r), width: 5)
            }
        }
    }

    private var walks: [(at: Int, walk: Journey.Walk)] { model.journey.legs.enumerated().compactMap { i, leg in if case .walk(let w) = leg { (i, w) } else { nil } } }

    /// Inside a metro station, from the platform to the exit: faint, no street goes there
    private var inside: [MapLine] {
        walks.flatMap { i, w in
            [("out", w.from, w.fromExit), ("in", w.to, w.toExit)].compactMap { end, platform, exit in
                exit.map { MapLine(id: "\(i)-\(end)", coordinates: [platform.coordinate, $0.coordinate], color: .secondary.opacity(0.4), width: 3) }
            }
        }
    }

    /// The metro exits it goes through, by name (owner, 2026-12-23: the exit was named, but not on the map)
    private var exits: [MapLabel] {
        walks.flatMap { i, w in
            [("out", w.fromExit, false), ("in", w.toExit, true)].compactMap { (end, exit, entering) -> MapLabel? in
                exit.map { e in
                    return MapLabel(id: "\(i)-\(end)", content: .exit(e.title(entering: entering)), path: [e.coordinate], sides: entering ? [.right, .left, .below, .above] : [.left, .right, .below, .above], near: true)
                }
            }
        }
    }

    private var stops: [MapStop] {
        var out: [MapStop] = []
        if near { for (i, w) in walks {
            for (end, exit) in [("out", w.fromExit), ("in", w.toExit)] {
                if let exit { out.append(MapStop(id: "\(i)-\(end)", coordinate: exit.coordinate, selection: .journey, tint: .primary, filled: false, dot: 11, tappable: false)) }
            }
        } }
        for (i, r) in model.journey.rides.enumerated() {
            func stop(_ p: JourneyPoint, _ n: Int, main: Bool = true) {
                let sel = MapSelection.station(p.stopId ?? "", stopId: p.stopId)
                out.append(MapStop(id: "\(i)-\(n)", coordinate: p.coordinate, selection: sel, tint: color(r), filled: main, dot: main ? 13 : 7,
                                   selected: selection == sel, tappable: big))
            }
            if big, close { for (n, p) in r.via.enumerated() { stop(p, n + 1, main: false) } }
            stop(r.from, 0)
            stop(r.to, r.via.count + 1)
        }
        if case .walk(let w)? = model.journey.legs.last {
            out.append(MapStop(id: "end", coordinate: w.to.coordinate, selection: .journey, tint: Theme.accent, dot: 16, tappable: false))
        }
        return out
    }

    /// What the full map says without a card (owner, 2026-12-23), as far as there is room: when at every stop, the line and the
    /// minutes on each ride, the minutes of each walk. First when you set off and arrive, then the rides, the times at the changes
    /// (once their ride is long enough to look at), the walks last.
    private var labels: [MapLabel] {
        let j = model.journey, ways = lines
        func minutes(_ s: TimeInterval) -> String { tr("\(max(1, Int((s / 60).rounded()))) min") }
        var ends: [MapLabel] = [], rides: [MapLabel] = [], times: [MapLabel] = [], walks: [MapLabel] = []
        for (i, leg) in j.legs.enumerated() {
            let way = ways[i].parts.first ?? []
            switch leg {
            case .ride(let r):
                var on = MapLabel(id: "\(i)-on", content: .time(TimeFormat.clock(r.departure), realtime: r.live), path: [r.from.coordinate])
                if ends.isEmpty { ends.append(on) } else { on.needs = "\(i)-ride"; times.append(on) }
                rides.append(MapLabel(id: "\(i)-ride", content: .ride(r.line, minutes(r.arrival.timeIntervalSince(r.departure))), path: way))
                // (to the left first: at a change in one place the next vehicle's time is on the right)
                times.append(MapLabel(id: "\(i)-off", content: .time(TimeFormat.clock(r.arrival), realtime: r.live), path: [r.to.coordinate], sides: [.left, .right, .below, .above], needs: "\(i)-ride"))
            case .walk(let w):
                if w.seconds >= 30, way.count > 1 { walks.append(MapLabel(id: "\(i)-walk", content: .walk(minutes(Double(w.seconds))), path: way)) }
            }
        }
        if case .walk(let w)? = j.legs.last { ends.append(MapLabel(id: "end", content: .time(TimeFormat.clock(j.arrival), realtime: false), path: [w.to.coordinate])) }
        return ends + exits + rides + times + walks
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
        [walk.fromExit.flatMap { $0.isNamed ? $0.title(entering: false) : nil }, walk.toExit.flatMap { $0.isNamed ? $0.title(entering: true) : nil }].compactMap { $0 }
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

/// A ride's stops between, opened and closed by the chevron: the line is pulled out into a string as the list grows, then a drip
/// runs down it and fills it, and each stop appears as it is reached; closing, it thins again and lets go (owner, 2026-12-23).
private struct ViaStops: View {
    let stops: [JourneyPoint]
    let color: Color
    let open: Bool
    /// The rows are made when first opened
    @State private var made = false
    @State private var full: CGFloat = 0
    @State private var grown = false
    @State private var filled = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 0) {
            if made {
                VStack(spacing: 0) {
                    ForEach(Array(stops.enumerated()), id: \.offset) { i, p in
                        JourneyRow {
                            Circle().fill(Theme.surface).frame(width: 4, height: 4).modifier(RowArrival(shown: grown, order: i, count: stops.count, dot: true))
                        } content: {
                            Text(p.name ?? "").font(.app(size: 15)).padding(.vertical, 5).modifier(RowArrival(shown: grown, order: i, count: stops.count))
                        }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                    let first = full == 0
                    full = height
                    if first, open { pull() }
                }
            }
        }
        .frame(height: grown ? full : 0, alignment: .top)
        .background(alignment: .topLeading) {
            StrungLine(filled: filled ? 1 : 0, closing: !open).fill(color).frame(width: 6).padding(.leading, JourneyColumns.time + (JourneyColumns.line - 6) / 2)
        }
        .clipped()
        .accessibilityHidden(!open)
        .onChange(of: open) {
            if !open { release() } else if made { pull() } else { made = true }
        }
    }

    private func pull() {
        withAnimation(reduceMotion ? nil : .smooth(duration: RowArrival.pull)) { grown = true }
        // (1 - (1 - t)²: `RowArrival` counts with it)
        withAnimation(reduceMotion ? nil : .timingCurve(1 / 3, 2 / 3, 2 / 3, 1, duration: RowArrival.fill(stops.count)).delay(RowArrival.fillAfter)) { filled = true }
    }

    private func release() {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.16)) { filled = false }
        withAnimation(reduceMotion ? nil : .smooth(duration: 0.28)) { grown = false }
    }
}

/// A line full for `filled` of its height, then a string that widens again to join the line below; closing, the neck
/// thickens as the two ends near each other, so they melt together (trip.ts `strungLine`).
private struct StrungLine: Shape {
    var filled: CGFloat
    var closing = false
    var animatableData: CGFloat { get { filled } set { filled = newValue } }

    func path(in r: CGRect) -> Path {
        guard r.height > 0 else { return Path() }
        let h = r.maxY, s = r.minY + r.height * filled, gap = max(0, h - s), t = min(closing ? 28 : 18, gap / 2), l = r.minX, w = r.maxX
        let x = min(1, gap / 110), neck = closing ? 3 - 2 * x * x * (3 - 2 * x) : 1, k = t * (closing ? 0.4 : 0.55), a = r.midX - neck, b = r.midX + neck
        var p = Path()
        p.move(to: CGPoint(x: l, y: r.minY))
        p.addLine(to: CGPoint(x: w, y: r.minY))
        p.addLine(to: CGPoint(x: w, y: s))
        p.addCurve(to: CGPoint(x: b, y: s + t), control1: CGPoint(x: w, y: s + t * 0.6), control2: CGPoint(x: b, y: s + k))
        p.addLine(to: CGPoint(x: b, y: h - t))
        p.addCurve(to: CGPoint(x: w, y: h), control1: CGPoint(x: b, y: h - k), control2: CGPoint(x: w, y: h - t * 0.6))
        p.addLine(to: CGPoint(x: l, y: h))
        p.addCurve(to: CGPoint(x: a, y: h - t), control1: CGPoint(x: l, y: h - t * 0.6), control2: CGPoint(x: a, y: h - k))
        p.addLine(to: CGPoint(x: a, y: s + t))
        p.addCurve(to: CGPoint(x: l, y: s), control1: CGPoint(x: a, y: s + k), control2: CGPoint(x: l, y: s + t * 0.6))
        p.closeSubpath()
        return p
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
    /// The border of its badge: a vehicle that can't be caught
    let mark: Color?
    /// The line changed to where this ride ends; nil: on foot from there
    let next: LineRef?
    let metro: MetroDoors?
    @State private var open = false
    @State private var othersOpen = false

    private var color: Color { Color(hex: ride.line.color ?? "#6b7280") }
    /// The line's colour running down beside the rows
    private var bar: some View { color.frame(width: 6) }

    var body: some View {
        stop(ride.from, ride.departure, ride.scheduledDeparture, ride.status, top: true)
        JourneyRow { bar } content: {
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
        // On the metro: where to stand on the train for the way out or the change
        if let from = ride.from.stopId, let to = ride.to.stopId, let doors = metro?.plan(from: from, to: to, next: next.map { $0.shortName ?? "" }) {
            JourneyRow { bar } content: {
                MetroTrain(plan: doors).padding(.vertical, 8)
            }
        }
        if let swaps, swaps.at(at) {
            JourneyRow { bar } content: {
                Button { swaps.pick(at) } label: {
                    Text("Other ways on").font(.app(size: 13, weight: .semibold)).foregroundStyle(Theme.accent).lineLimit(1)
                        .padding(.horizontal, 12).padding(.vertical, 7).background(Theme.fill, in: Capsule()).contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .padding(.vertical, 6)
            }
        }
        JourneyRow { bar } content: {
            Button { withAnimation(.easeInOut(duration: 0.2)) { open.toggle() } } label: {
                HStack(spacing: 4) {
                    Text(tr("\(ride.via.count + 1) stops") + " · " + journeyMinutes(from: ride.departure, to: ride.arrival))
                    if !ride.via.isEmpty { Image(systemName: "chevron.down").font(.app(size: 11, weight: .bold)).rotationEffect(.degrees(open ? 180 : 0)) }
                }
                .font(.app(size: 13)).foregroundStyle(Theme.secondary).padding(.vertical, 6).contentShape(Rectangle())
            }
            .buttonStyle(.plain).disabled(ride.via.isEmpty)
        }
        ViaStops(stops: ride.via, color: color, open: open)
        if !options.isEmpty {
            JourneyRow { bar } content: { others.padding(.vertical, 6) }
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
                VStack(spacing: 0) { if top { Color.clear }; bar; if !top { Color.clear } }.frame(width: 6)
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
