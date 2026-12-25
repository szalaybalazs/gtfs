//
//  RouteDetailsView.swift
//  timetable
//
//  One line: title and marks, direction switch, and its stops along a coloured line;
//  tapping a stop opens that stop's departures for the line (web/src/pages/RouteDetailsPage.tsx).
//

import SwiftUI

struct RouteDetailsView: View {
    let id: String
    let shortName: String?
    let line: LineRef?
    /// Opened at this stop (a saved line-from-stop) rather than at the nearest one
    let startStop: String?
    @Environment(AppSettings.self) private var settings
    @State private var model: RouteDetailsViewModel
    @State private var departures = DeparturesViewModel()
    @State private var tracker = DepartureTracker()
    /// Each "More" reaches another 90 minutes further.
    @State private var more = 0
    /// A chosen start time (nil = now), as on the stop page
    @State private var reference: Foundation.Date?
    /// "Earlier": the list starts at this (earlier) departure, as on the stop page
    @State private var earlier: Foundation.Date?
    @State private var earlierNone = false
    @State private var timeSheet = false
    @State private var timetableOn = false
    @State private var visited = false
    /// The chosen stop's group, for "Stops here" and the map
    @State private var group = StationViewModel()

    init(id: String, shortName: String? = nil, line: LineRef? = nil, stop: String? = nil) {
        self.id = id
        self.shortName = shortName
        self.line = line
        self.startStop = stop
        _model = State(initialValue: RouteCache.model(for: id))
    }

    private var request: DeparturesRequest? {
        model.stop.map { DeparturesRequest(stopIds: [$0.stopId], routeIds: [id], limit: 60 * (1 + more), after: earlier ?? reference, hours: min(6, Int((Double(90 * (1 + more)) / 60).rounded(.up))), atLeast: 20) }
    }

    private var favoriteOptions: [Favorite] {
        guard let l = model.route?.line ?? line else { return [] }
        var out: [Favorite] = []
        if let stop = model.stop, let d = model.direction {
            out.append(Favorite.lineStop(route: l, stopId: stop.stopId, stationId: stop.stopId, stopName: stop.name, headsign: d.headsign))
        }
        return out + [Favorite.line(l)]
    }

    private var color: Color { Color.mapLine((model.route?.line.color ?? line?.color) ?? "#6b7280") }

    var body: some View {
        ScrollView {
            VStack(spacing: Theme.gap) {
                if let message = model.state.errorMessage, model.route == nil {
                    ErrorView(message: message) { await model.load(); await model.chooseNearest() }
                } else if let route = model.route {
                    header(route)
                    VStack(spacing: 0) {
                        AlertsSection(routeIds: [route.line.routeId], gapBelow: Theme.gap)
                        if let direction = model.direction, let stop = model.stop {
                            VStack(spacing: 8) {
                                stopPicker(direction, stop: stop)
                                directionRow(direction)
                            }
                        }
                    }
                    if let stop = model.stop, model.direction != nil {
                        departuresSection(stop: stop).headedSection()
                        stopGroup(stop)
                    }
                } else {
                    // Same layout as the loaded page, greyed out and shimmering until the data arrives
                    let placeholder = Self.placeholder
                    header(placeholder).skeleton()
                    VStack(spacing: 8) {
                        stopPicker(placeholder.directions[0], stop: placeholder.directions[0].stops[0]).skeleton()
                        directionRow(placeholder.directions[0]).skeleton()
                    }
                    VStack(spacing: 0) {
                        SectionTitle("Departures")
                        Card { SkeletonDepartureRows(count: 5) }
                    }
                    .headedSection()
                }
            }
            .padding(16)
        }
        .background(Theme.canvas)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                if let l = model.route?.line ?? line { LineBadge(line: l, large: true, onBlack: true) } else { Text(shortName ?? id).font(.headline) }
            }
            ToolbarItem(placement: .topBarTrailing) {
                FavoriteButton(options: favoriteOptions)
            }
        }
        .task {
            await model.ensureLoaded()
            // Once per visit; coming back from a trip keeps the stop
            if visited { await model.chooseNearest() }
            else if let startStop { visited = true; model.open(at: startStop) }
            else { visited = true; await model.visit() }
        }
        .task(id: request) { if let r = request { await departures.run(r) } }
        .task(id: model.stop?.stopId) { if let id = model.stop?.stopId { await group.load(id: id) } }
        // "Earlier" belongs to the stop it was asked at
        .onChange(of: model.stop?.stopId) { earlier = nil; earlierNone = false }
    }

    /// The chosen stop among its group's: "Stops here" (each opens that stop), its number and the map, as under a stop's own
    /// page (web: StationStops).
    @ViewBuilder private func stopGroup(_ stop: RouteDirection.StopRef) -> some View {
        // The group loaded for the stop chosen before stays out until this one's arrives
        if let station = group.station, station.platforms.contains(where: { $0.stopId == stop.stopId }) {
            // Arrival-only platforms are left out, unless it is the chosen one
            let listed = station.sortedPlatforms.filter { !$0.routes.isEmpty && (!$0.isTerminus || $0.stopId == stop.stopId) }
            if !listed.isEmpty {
                VStack(spacing: 0) {
                    SectionTitle("Stops here")
                    Card {
                        RowList(data: listed, id: \.stopId) { platform in
                            NavigationLink(value: StationTarget(stationId: station.stationId, from: platform.stopId)) {
                                PlatformRow(platform: platform, highlighted: platform.stopId == stop.stopId)
                            }
                            .buttonStyle(RowButtonStyle())
                        }
                    }
                }
                .headedSection()
                if let chosen = listed.first(where: { $0.stopId == stop.stopId }) { StopDetailsSection(platform: chosen) }
                PlatformMiniMap(stationId: station.stationId, platforms: listed, current: stop.stopId)
            }
        }
    }

    /// What the page looks like before its data: same shapes, made-up text.
    private static let placeholder = RouteDetail(
        line: LineRef(routeId: "", shortName: nil, color: nil, textColor: nil, type: nil),
        title: "Line title goes here for now", flags: [],
        directions: [RouteDirection(directionId: 0, headsign: "Destination stop name",
                                    stops: (0..<12).map { RouteDirection.StopRef(stopId: "ph\($0)", name: "Stop name placeholder \($0)") })])

    private func header(_ route: RouteDetail) -> some View {
        Card {
            VStack(alignment: .leading, spacing: 6) {
                Text(route.title).font(.app(size: 24, weight: .bold))
                if !model.hint.isEmpty { Text(model.hint).font(.app(size: 15)).foregroundStyle(Theme.secondary) }
                let shown = route.flags.filter { settings.shows($0) }
                if !shown.isEmpty {
                    HStack(spacing: 8) {
                        ForEach(shown) { m in
                            Image(systemName: m.symbol).font(.app(size: 18)).foregroundStyle(Theme.secondary).accessibilityLabel(m.title)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
        }
    }

    /// Which stop to show: a menu of this direction's stops (not the last one), and a button back to the nearest.
    private func stopPicker(_ d: RouteDirection, stop: RouteDirection.StopRef) -> some View {
        HStack(spacing: 8) {
            Menu {
                ForEach(d.stops.dropLast()) { s in
                    Button { withAnimation { model.pick(s.stopId) } } label: {
                        if s.stopId == stop.stopId { Label(s.name, systemImage: "checkmark") } else { Text(s.name) }
                    }
                }
            } label: {
                HStack(spacing: 12) {
                    Text("Stop").foregroundStyle(Theme.secondary).frame(width: 72 * TextScale.factor, alignment: .leading)
                    Text(stop.name).fontWeight(.medium).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    Image("icon_updown").resizable().scaledToFit().frame(width: 18, height: 18).foregroundStyle(Theme.secondary)
                }
                .foregroundStyle(.primary)
                .padding(.horizontal, 16)
                .routeControl()
            }
            Button { Task { await model.useNearest() } } label: {
                // Solid while locating (web: LocationIcon filled)
                Image(model.locating ? "icon_location_solid" : "icon_location").resizable().scaledToFit().frame(width: 20, height: 20)
                    .foregroundStyle(Theme.accent)
                    .frame(width: RouteControl.height)
                    .routeControl()
            }
            .accessibilityLabel("Nearest stop")
        }
    }

    /// This line's departures at the chosen stop: the next 90 minutes, or the next 5 when fewer leave by then (a train that goes
    /// every two hours, or the last one has gone).
    private func departuresSection(stop: RouteDirection.StopRef) -> some View {
        VStack(spacing: 0) {
            SectionTitle(title: "Departures", timetableNote: timetableOn) { viewSwitch }
            Card {
                if timetableOn, let line = model.route?.line {
                    StopTimetable(sources: [TimetableSource(line: line, stopId: stop.stopId)])
                        .id(stop.stopId)
                        .transition(.opacity)
                } else {
                timeControls
                Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                if !departures.loaded, departures.state.errorMessage == nil {
                    SkeletonDepartureRows(count: 5)
                } else if let message = departures.state.errorMessage, departures.departures.isEmpty {
                    ErrorView(message: message) { if let r = request { await departures.load(r) } }
                } else {
                    TimelineView(.periodic(from: .wholeSecond, by: reference != nil ? 3600 : 1)) { tick in
                        // (a stack of its own: the timeline's leaves gaps between them)
                        VStack(spacing: 0) {
                            let now = reference ?? tick.date
                            let end = now.addingTimeInterval(Double(90 * (1 + more)) * 60)
                            // Switching stop / direction: keep the previous rows up until the new ones answer (a moment later), so the card doesn't collapse and refill
                            let current = departures.loadedStopIds == [stop.stopId]
                            // Only this direction: not arrivals ending here, nor trips headed for the other direction's destinations
                            let opposite = Set(model.otherDirection?.headsigns ?? []).subtracting(model.direction?.headsigns ?? [])
                            let all = tracker.visible(departures.departures, now: now, reference: earlier ?? reference).filter { !$0.terminates && !opposite.contains($0.headsign ?? "") && (!current || $0.stopId == stop.stopId) }
                            // Rows brought back by "Earlier" come on top of the count
                            let before = earlier == nil ? 0 : all.prefix { $0.time < now }.count
                            let list = Array(all.prefix(max(all.prefix { $0.time <= end }.count, 5 * (1 + more) + before)))
                            let breaks = dayBreaks(list, from: earlier ?? now, now: tick.date)
                            if list.isEmpty {
                                Text("No departures").foregroundStyle(Theme.secondary).frame(maxWidth: .infinity).padding(24)
                            } else {
                                RowList(data: list, id: \.id) { d in
                                    if let b = breaks[d.id] { DayBanner(title: b) }
                                    NavigationLink(value: TripTarget(tripId: d.tripId, serviceDate: d.serviceDate, from: d.stopId, route: d.route, headsign: d.headsign)) {
                                        DepartureRow(departure: d, now: now, fixed: reference != nil)
                                    }
                                    .buttonStyle(RowButtonStyle())
                                }
                                // "Show more" and "Earlier": the new rows slide in rather than appear in one frame
                                .animation(.smooth(duration: 0.35), value: "\(list.first?.id ?? "")|\(list.count)")

                            }
                            if reference == nil && earlier == nil { LastDepartureRow(stopIds: [stop.stopId], routeIds: [id]) }
                            // (fewer than were asked for at least: all there is in the next 36 hours)
                            if all.count > list.count || (departures.departures.count >= 20 && 90 * (1 + more) < 360) {
                            Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                            Button { more += 1 } label: {
                                Text("Show more").font(.app(size: 15, weight: .medium)).foregroundStyle(Theme.accent)
                                    .frame(maxWidth: .infinity).padding(.vertical, 12)
                            }
                            .buttonStyle(RowButtonStyle())
                            }
                        }
                    }
                }
                }
            }
            .sheet(isPresented: $timeSheet) {
                TimePickerSheet(initial: reference ?? Foundation.Date()) { choice in
                    earlier = nil; earlierNone = false
                    reference = choice.map { Foundation.Date(timeIntervalSince1970: ($0.timeIntervalSince1970 / 60).rounded(.down) * 60) }
                }
            }
            if timetableOn {
                TimetableLegend().padding(.top, 12).transition(.opacity)
            }
        }
        .animation(.smooth(duration: 0.3), value: timetableOn)
    }

    private var timeControls: some View {
        HStack {
            TimeChoiceButton(reference: reference) { timeSheet = true }
            Spacer(minLength: 0)
            if !earlierNone { EarlierButton { await loadEarlier() } }
        }
        .padding(.horizontal, 16)
        .frame(height: stopCardHeaderHeight)
    }

    /// Finds this line's last departure from the stop before what is on screen and starts the list there: one more row per tap.
    private func loadEarlier() async {
        guard let stop = model.stop?.stopId else { return }
        let start = earlier ?? reference ?? Foundation.Date(timeIntervalSince1970: (Foundation.Date().timeIntervalSince1970 / 60).rounded(.down) * 60)
        let found = await EarlierDeparture.find(stopIds: [stop], routeIds: [id], before: start, arrivals: false)
        // The stop was changed while it was looked for
        guard stop == model.stop?.stopId else { return }
        switch found {
        case .at(let time): earlier = time
        case .none: earlierNone = true
        case .failed: break
        }
    }

    /// Timetable or time order, as on the station page; the dot slides under the chosen icon.
    private var viewSwitch: some View {
        let modes: [(timetable: Bool, icon: String, label: LocalizedStringKey)] = [
            (true, "icon_gridone", "Timetable"),
            (false, "icon_menu", "Timeline"),
        ]
        return HStack(spacing: 4) {
            ForEach(modes, id: \.icon) { mode in
                Button {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) { timetableOn = mode.timetable }
                } label: {
                    Image(mode.icon).resizable().scaledToFit().frame(width: 20, height: 20)
                        .foregroundStyle(timetableOn == mode.timetable ? Theme.accent : Theme.secondary.opacity(0.7))
                        .frame(width: 32, height: 32)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(mode.label)
                .accessibilityAddTraits(timetableOn == mode.timetable ? .isSelected : [])
            }
        }
        .overlay(alignment: .bottomLeading) {
            Circle().fill(Theme.accent).frame(width: 4, height: 4).offset(x: timetableOn ? 14 : 50, y: 2)
        }
    }

    /// "Towards X" with a swap button, like the web.
    private func directionRow(_ d: RouteDirection) -> some View {
        Button {
            withAnimation { model.swapDirection() }
        } label: {
            HStack(spacing: 12) {
                Text("Towards").foregroundStyle(Theme.secondary).frame(width: 72 * TextScale.factor, alignment: .leading)
                Text(d.headsign).fontWeight(.medium).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                if model.otherDirection != nil {
                    Image("icon_swap").resizable().scaledToFit().frame(width: 20, height: 20).accessibilityLabel("Swap direction")
                }
            }
            .padding(.horizontal, 16)
            .routeControl()
        }
        .buttonStyle(.plain)
        .disabled(model.otherDirection == nil)
    }
}

/// The direction row, the stop picker and the nearest-stop button share one look: 48 pt tall, surface, 16 pt corners
/// (they used to size themselves from their text and icon, so the square button stood a little taller than the rows).
enum RouteControl { static let height: CGFloat = 48 }

private extension View {
    func routeControl() -> some View {
        frame(height: RouteControl.height)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}
