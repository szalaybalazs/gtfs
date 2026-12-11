//
//  StationDetailView.swift
//  timetable
//
//  A stop group (or one of its platforms): departures as a Lines board or a Timeline,
//  then the platforms (web/src/pages/StationPage.tsx).
//

import SwiftUI
import Flow
import TimetableAPI
import MapKit

struct StationDetailView: View {
    let target: StationTarget
    /// Inside the map's sheet: everything under the header card (the sheet holds that)
    var embedded = false

    @Environment(AppSettings.self) private var settings
    @Environment(\.cardPageHidden) private var pageHidden
    @State private var stationModel = StationViewModel()
    @State private var departuresModel = DeparturesViewModel()
    @State private var tracker = DepartureTracker()
    @State private var retry = 0
    @State private var chooseTime: Bool
    @State private var picked: Foundation.Date
    @State private var showArrivals = false
    @State private var more = 0
    /// "⋯ Earlier": the list starts at this (earlier) departure.
    @State private var earlier: Foundation.Date?
    @State private var earlierBusy = false
    @State private var earlierNone = false
    @State private var earlierFlash = false
    @State private var timeSheet = false
    @State private var showTimetable = false

    init(target: StationTarget, embedded: Bool = false) {
        self.target = target
        self.embedded = embedded
        _chooseTime = State(initialValue: target.reference != nil)
        _picked = State(initialValue: target.reference ?? Foundation.Date())
    }

    private var station: Station? { stationModel.station }
    private var multi: Bool { !target.lines.isEmpty }

    private func serves(_ p: Platform) -> Bool {
        !multi || p.routes.contains { target.lines.contains($0.routeId) }
    }

    private var platforms: [Platform] { (station?.sortedPlatforms ?? []).filter(serves) }
    private var fromPlatform: Platform? { station?.platforms.first { $0.stopId == target.from } }

    /// A terminus platform: nothing departs, so arrivals always show.
    private var terminus: Bool { fromPlatform?.isTerminus ?? false }
    private var arrivals: Bool { terminus || showArrivals }

    /// The reference time ("count from here"); nil = now.
    private var reference: Foundation.Date? { chooseTime ? Self.minute(picked) : nil }

    /// A whole stop group can be a board; one platform or chosen lines is a plain list.
    /// A group served by one line always shows the full Timeline (a board would cap it at 4 per line).
    private var singleLine: Bool { (station?.routes.count ?? 0) <= 1 }
    private var canBoard: Bool { target.from == nil && !multi && !singleLine }
    private var board: Bool { canBoard && settings.departuresView == .lines }
    private var shown: Int { (target.from != nil ? 10 : 20) + more * 20 }

    private var request: DeparturesRequest {
        let ids = target.from.map { [$0] } ?? platforms.map(\.stopId)
        return DeparturesRequest(
            stopIds: ids,
            routeIds: multi ? target.lines : nil,
            limit: board ? 300 : shown + 5,
            after: earlier ?? reference,
            // A single platform always asks for arrivals (we may not know it's a terminus yet); rows that end here are dropped unless wanted
            arrivals: arrivals || target.from != nil,
            perLine: board ? 4 : nil,
            // "Show more" also looks further ahead (the server's default is 3 hours, its most 6)
            hours: more > 0 ? min(6, 3 + more) : nil,
            atLeast: 10
        )
    }

    private static func minute(_ d: Foundation.Date) -> Foundation.Date {
        Foundation.Date(timeIntervalSince1970: (d.timeIntervalSince1970 / 60).rounded(.down) * 60)
    }

    var body: some View {
        Group {
            if embedded {
                sections
            } else {
                ScrollView { sections.padding(16) }
                    .background(Theme.canvas)
                    .navigationTitle(fromPlatform?.name ?? station?.name ?? "")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { 
                        ToolbarItemGroup(placement: .topBarTrailing) {
                            ReminderButton(options: reminderOptions)
                            FavoriteButton(options: favoriteOptions)
                        }
                    }
                    .refreshable { await FreshRequest.$on.withValue(true) { await departuresModel.load(request) } }
            }
        }
        .task(id: "\(target.stationId)|\(retry)") { await stationModel.load(id: target.stationId) }
        // Re-runs (and cancels the old refresh loop) whenever what is asked for changes
        .task(id: request) {
            guard station != nil || target.from != nil else { return }
            await departuresModel.run(request)
        }
    }

    private var reminderOptions: [ReminderOption] {
        departuresModel.departures.filter { !$0.terminates && $0.departure > Date() }.oncePerTrip().prefix(12).map { d in
            let p = station?.platforms.first { $0.stopId == d.stopId }
            return ReminderOption(departure: d, stop: p?.name ?? station?.name ?? "", lat: p?.lat, lon: p?.lon)
        }
    }

    private var sections: some View {
        VStack(spacing: 24) {
            if let message = stationModel.state.errorMessage, station == nil {
                ErrorView(message: message) { retry += 1 }
            } else if let station {
                if !embedded { header(station) }
                VStack(spacing: 0) {
                    AlertsSection(routeIds: multi ? target.lines : (fromPlatform?.routes ?? station.routes).map(\.routeId),
                                  stopIds: fromPlatform.map { [$0.stopId] } ?? platforms.map(\.stopId), gapBelow: 24)
                        .modifier(CardReveal())
                    departuresSection
                }
                platformsSection
                if let p = fromPlatform {
                    VStack(spacing: 0) {
                        SectionTitle("Stop details")
                        Card {
                            Text("#" + (p.code.flatMap { $0.isEmpty ? nil : $0 } ?? p.stopId))
                                .font(.system(size: 15, weight: .medium, design: .monospaced))
                                .frame(maxWidth: .infinity, alignment: .leading).padding(16)
                        }
                    }
                }
                PlatformMiniMap(stationId: station.stationId, platforms: platforms, current: target.from)
            } else {
                if !embedded {
                    Card { VStack(alignment: .leading, spacing: 8) { SkeletonBar(width: 220, height: 24); SkeletonBar(width: 140) }
                        .frame(maxWidth: .infinity, alignment: .leading).padding(16) }.skeleton()
                }
                VStack(spacing: 0) {
                    SectionTitle("Departures", cardTitle: true)
                    Card { SkeletonDepartureRows(count: 6) }
                }
            }
        }
        .preference(key: TimetableShownKey.self, value: timetableOn)
    }

    /// What the star can save here (web: StationPage favoriteOptions).
    private var favoriteOptions: [Favorite] {
        guard let station else { return [] }
        if multi {
            let selected = station.routes.filter { target.lines.contains($0.routeId) }
            guard !selected.isEmpty else { return [] }
            return [Favorite.lines(selected, stationId: station.stationId,
                                   stopIds: fromPlatform.map { [$0.stopId] } ?? platforms.map(\.stopId),
                                   from: fromPlatform?.stopId, name: fromPlatform?.name ?? station.name,
                                   headsigns: fromPlatform?.headsigns ?? [])]
        }
        guard let stop = fromPlatform ?? (platforms.count == 1 ? platforms[0] : nil) else {
            // A whole stop group: saved as itself (opens this page as it is, no line filter); its card follows the group's current lines
            guard !station.routes.isEmpty else { return [] }
            return [Favorite.station(station, platforms: platforms)]
        }
        return [Favorite.stop(stop, stationId: station.stationId)] + stop.routes.map {
            Favorite.lineStop(route: $0, stopId: stop.stopId, stationId: station.stationId, stopName: stop.name ?? stop.stopId, headsign: stop.headsigns.isEmpty ? nil : stop.headsigns.joined(separator: " / "))
        }
    }

    // MARK: Sections

    private func header(_ station: Station) -> some View {
        Group {
            if let platform = fromPlatform {
                StopHeader(name: platform.name ?? station.name, headsigns: platform.headsigns,
                           routes: platform.routes.filter { !multi || target.lines.contains($0.routeId) }, recolor: timetableOn)
            } else if multi {
                StopHeader(name: station.name, note: tr("Selected lines"),
                           routes: station.routes.filter { target.lines.contains($0.routeId) }, recolor: timetableOn)
            } else {
                StopHeader(name: station.name, note: tr("\(platforms.count) stops here"), routes: station.routes, compact: true)
            }
        }
    }

    private var departuresSection: some View {
        VStack(spacing: 0) {
            SectionTitle(title: "Departures", timetableNote: timetableOn, cardTitle: true) {
                if canBoard || canTimetable { viewSwitch }
            }
            Card {
                if timetableOn {
                    StopTimetable(sources: timetableSources).transition(.opacity)
                } else {
                timeControls
                Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                if !departuresModel.loaded, departuresModel.state.errorMessage == nil {
                    SkeletonDepartureRows(count: 5)
                } else if let message = departuresModel.state.errorMessage, departuresModel.departures.isEmpty {
                    ErrorView(message: message) { await departuresModel.load(request) }
                } else {
                    // A second-resolution clock drives the countdowns; a chosen time stays fixed
                    TimelineView(.periodic(from: .now, by: pageHidden || reference != nil ? 3600 : 1)) { context in
                        departureRows(now: reference ?? context.date, clock: context.date)
                    }
                }
                }
            }
            if timetableOn { TimetableLegend().padding(.top, 12).transition(.opacity) }
        }
        .animation(.smooth(duration: 0.3), value: timetableOn)
    }

    /// A timetable needs one concrete stop (several platforms would mix directions): the chosen one, or the only one.
    private var timetableSources: [TimetableSource] {
        guard let p = fromPlatform ?? (platforms.count == 1 ? platforms[0] : nil) else { return [] }
        return p.routes.filter { !multi || target.lines.contains($0.routeId) }.map { TimetableSource(line: $0, stopId: p.stopId) }
    }
    private var canTimetable: Bool { (target.from != nil || multi) && !timetableSources.isEmpty }
    private var timetableOn: Bool { showTimetable && canTimetable }

    /// Plain Mynaui icons by the heading, left to right: timetable (grid-one), time order (menu), lines board (square-half), as on the web.
    /// The chosen view is accent-coloured with a dot under it that slides across.
    private var viewSwitch: some View {
        enum Mode: Hashable { case board, timeline, timetable }
        var modes: [(Mode, String, LocalizedStringKey)] = []
        if canTimetable { modes.append((.timetable, "icon_gridone", "Timetable")) }
        modes.append((.timeline, "icon_menu", "Timeline"))
        if canBoard { modes.append((.board, "icon_squarehalf", "Lines view")) }
        let current: Mode = timetableOn ? .timetable : (board ? .board : .timeline)
        let index = modes.firstIndex { $0.0 == current } ?? 0
        return HStack(spacing: 4) {
            ForEach(modes, id: \.0) { mode, symbol, title in
                Button {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
                        showTimetable = mode == .timetable
                        if mode == .board { settings.departuresView = .lines }
                        if mode == .timeline { settings.departuresView = .timeline }
                    }
                } label: {
                    Image(symbol).resizable().scaledToFit().frame(width: 20, height: 20)
                        .foregroundStyle(mode == current ? Theme.accent : Theme.secondary.opacity(0.7))
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(title)
            }
        }
        .overlay(alignment: .bottomLeading) {
            Circle().fill(Theme.accent).frame(width: 4, height: 4)
                .offset(x: 14 + CGFloat(index) * 36, y: 2)
        }
    }

    /// One compact row: time picker on the left, chips on the right (web: AfterFilter).
    private var timeControls: some View {
        HStack(spacing: 6) {
            TimeChoiceButton(reference: reference) { timeSheet = true }
            Spacer(minLength: 0)
            if !terminus {
                Button { showArrivals.toggle() } label: {
                    chip("Arrivals", on: showArrivals)
                }
                .buttonStyle(.plain)
            }
            if !board && !earlierNone {
                // A one-shot: lights up while loading, then fades back (Arrivals is the toggle beside it)
                Button {
                    earlierFlash = true
                    Task {
                        await loadEarlier()
                        withAnimation(.easeOut(duration: 0.6)) { earlierFlash = false }
                    }
                } label: {
                    // Not a toggle, so no pill at rest: it only flashes one while loading
                    Text("Earlier")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(earlierFlash ? Color.white : Theme.accent)
                        .padding(.horizontal, 10).padding(.vertical, 2)
                        .background(Theme.accent.opacity(earlierFlash ? 1 : 0), in: Capsule())
                }
                .buttonStyle(.plain)
                // No .disabled here: it dims the label while loading, which flickered against the flash (loadEarlier ignores taps while busy)
            }
        }
        .padding(.horizontal, 16)
        .frame(height: stopCardHeaderHeight)
        .sheet(isPresented: $timeSheet) {
            TimePickerSheet(initial: chooseTime ? picked : Foundation.Date()) { choice in
                earlier = nil; earlierNone = false
                if let choice { picked = choice; chooseTime = true } else { chooseTime = false }
            }
        }
    }

    private func chip(_ title: LocalizedStringKey, on: Bool) -> some View {
        Text(title)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(on ? Color.white : Color.primary)
            .padding(.horizontal, 10).padding(.vertical, 2)
            .background(on ? Theme.accent : Theme.fill, in: Capsule())
    }


    /// Finds the last departure before what is on screen and starts the list there: one more row per tap.
    private func loadEarlier() async {
        let ids = request.stopIds
        guard !earlierBusy, !ids.isEmpty else { return }
        earlierBusy = true
        defer { earlierBusy = false }
        let start = earlier ?? reference ?? Self.minute(Foundation.Date())
        let edge = start.addingTimeInterval(-60)
        for minutes in [15, 60, 180] {
            let from = edge.addingTimeInterval(-Double(minutes) * 60)
            guard let list = try? await DeparturesViewModel.fetch(DeparturesRequest(
                stopIds: ids, routeIds: request.routeIds, limit: 200, after: from, arrivals: true,
                hours: (minutes + 59) / 60), client: Network.shared) else { return }
            let before = list.map(\.departure).filter { $0 < edge }
            if let last = before.max() { earlier = last; return }
        }
        earlierNone = true
    }

    @ViewBuilder
    private func departureRows(now: Foundation.Date, clock: Foundation.Date) -> some View {
        let fixed = reference != nil
        let all = distinctDepartures()
        let visible = tracker.visible(all, now: now, reference: earlier ?? reference)
        if visible.isEmpty {
            Text("No departures").foregroundStyle(Theme.secondary).frame(maxWidth: .infinity).padding(24)
        } else if board {
            // Lines that only go again the next day are at the bottom, under its banner
            let rows = LineBoardGrouping.rows(visible).map { row in (row: row, day: dayBreak(before: now, at: row.list[0].time, now: clock)) }
            let sorted = rows.filter { $0.day == nil } + rows.filter { $0.day != nil }
            let firstLater = sorted.first { $0.day != nil }?.row.key
            // In the map's sheet only rows near the screen are built: hundreds of them stalled pulling it up
            RowList(data: sorted, id: \.row.key, lazy: embedded) { item in
                let row = item.row
                if let day = item.day, row.key == firstLater { DayBanner(title: day) }
                TransitLink(value: StationTarget(
                    stationId: target.stationId, from: row.list[0].stopId,
                    lines: row.list[0].route.map { [$0.routeId] } ?? [], reference: reference
                )) {
                    LineBoardRow(list: row.list, now: now, fixed: fixed)
                }
                .buttonStyle(RowButtonStyle())
            }
        } else {
            // Rows still counting down after leaving don't use up a slot
            let leaving = fixed ? 0 : visible.filter { $0.time < now }.count
            let breaks = dayBreaks(visible, from: earlier ?? now, now: clock)
            // Not lazy, even in the map's sheet: the list is capped (20 a page), and lazy rows don't animate in
            let rows = Array(visible.prefix(shown + leaving))
            // Rare departures (trains) and the next day's in hours, the rest in minutes
            let sparse = Countdown.sparse(rows.map(\.time), now: now)
            let nextDay = rows.first { breaks[$0.id] != nil }?.time
            RowList(data: rows, id: \.id) { d in
                if let b = breaks[d.id] { DayBanner(title: b) }
                TransitLink(value: TripTarget(tripId: d.tripId, serviceDate: d.serviceDate, from: d.stopId, route: d.route, headsign: d.headsign)) {
                    DepartureRow(departure: d, now: now, fixed: fixed, mine: d.tripId == target.trip,
                                 hours: sparse || nextDay.map { d.time >= $0 } == true)
                }
                .buttonStyle(RowButtonStyle())
            }
            // "Show more" and "Earlier": new rows slide in (at the end, or at the top) rather than appear in one frame
            .animation(.smooth(duration: 0.35), value: "\(visible.first?.id ?? "")|\(min(visible.count, shown + leaving))")
            if !fixed && earlier == nil { LastDepartureRow(stopIds: request.stopIds, routeIds: request.routeIds) }
            // Always offered (later departures), until it is looking as far ahead as the server allows and has nothing more
            if all.count >= shown || more < 3 {
                Rectangle().fill(Theme.separator).frame(height: 1 / UIScreen.main.scale)
                Button { more += 1 } label: {
                    Text("Show more").font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.accent)
                        .frame(maxWidth: .infinity).padding(.vertical, 12)
                }
                .buttonStyle(RowButtonStyle())
            }
        }
    }

    /// Arrivals only when wanted; a trip calling at two platforms of the group shows once (its first stop here).
    private func distinctDepartures() -> [Departure] {
        departuresModel.departures.filter { arrivals || !$0.terminates }.oncePerTrip()
    }

    @ViewBuilder
    private var platformsSection: some View {
        // Arrival-only platforms only when you came from a trip (or are looking at one)
        let listed = platforms.filter { !$0.isTerminus || target.trip != nil || $0.stopId == target.from }
        if !listed.isEmpty {
            VStack(spacing: 0) {
                SectionTitle("Stops here")
                Card {
                    RowList(data: listed, id: \.stopId) { platform in
                        TransitLink(value: StationTarget(stationId: target.stationId, from: platform.stopId, lines: target.lines, reference: reference)) {
                            PlatformRow(platform: platform, highlighted: platform.stopId == target.from)
                        }
                        .buttonStyle(RowButtonStyle())
                    }
                }
            }
        }
    }
}

/// The group's platforms drawn like on the main map, the selected one highlighted
private struct PlatformMiniMap: View {
    let stationId: String
    let platforms: [Platform]
    let current: String?
    @State private var full = false

    var body: some View {
        let placed = platforms.filter { $0.lat != nil && $0.lon != nil }
        if !placed.isEmpty {
            let lats = placed.map { $0.lat! }, lons = placed.map { $0.lon! }
            let region = MKCoordinateRegion(
                center: CLLocationCoordinate2D(latitude: (lats.min()! + lats.max()!) / 2, longitude: (lons.min()! + lons.max()!) / 2),
                span: MKCoordinateSpan(latitudeDelta: lats.max()! - lats.min()! + 0.002, longitudeDelta: lons.max()! - lons.min()! + 0.002))
            let stops = placed.map { p in
                let routes = p.routes.sorted(by: lineOrder)
                return MapStop(id: p.stopId, coordinate: CLLocationCoordinate2D(latitude: p.lat!, longitude: p.lon!),
                               selection: .station(stationId, stopId: p.stopId), tint: stopPinTint(routes: routes, fallback: LineCategory.other.tint),
                               dot: 13, routes: routes, selected: p.stopId == current, tappable: false)
            }
            VStack(spacing: 0) {
                SectionTitle("Map")
                AppMapView(initialRegion: region, regionID: "\(current ?? "")|\(placed.map(\.stopId).joined(separator: ","))",
                           stops: stops, interactive: false)
                    .frame(height: 220)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .allowsHitTesting(false)
                    // Tapping the small map opens the same map, free to move, as a bottom sheet (as the trip's map does)
                    .overlay { Color.clear.contentShape(Rectangle()).onTapGesture { full = true } }
                    .accessibilityLabel(tr("Map"))
                    .accessibilityAddTraits(.isButton)
            }
            .sheet(isPresented: $full) {
                NavigationStack {
                    AppMapView(initialRegion: region, regionID: "full|\(current ?? "")", stops: stops, interactive: true)
                        .ignoresSafeArea(edges: .bottom)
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

struct PlatformRow: View {
    let platform: Platform
    var highlighted = false

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(platform.headsigns.isEmpty ? tr("Terminus · arrivals only") : tr("towards \(platform.headsigns.joined(separator: " / "))"))
                    .font(.system(size: 15, weight: highlighted ? .bold : .medium)).lineLimit(2)
                LineBadges(lines: platform.routes)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Chevron()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
}

/// The clock button opening `TimePickerSheet`: "Now", "14:05", "Tomorrow 14:05" or "Sat 6 Dec 14:05" (no "From": the row is narrow).
struct TimeChoiceButton: View {
    let reference: Foundation.Date?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: "clock")
                // The weekday matters when planning ahead. One label, laid out first; only when the row is really too
                // narrow does it shrink a little (no second, shorter label: that showed first and then switched)
                Text(label("EEE d MMM")).lineLimit(1).minimumScaleFactor(0.8)
                    .monospacedDigit()
            }
            .layoutPriority(1)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(reference != nil ? Theme.accent : Color.primary)
        }
        .buttonStyle(.plain)
    }

    private func label(_ format: String) -> String {
        guard let at = reference else { return tr("Now") }
        var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeFormat.budapest
        let time = TimeFormat.clock(at)
        if cal.isDateInToday(at) { return time }
        if cal.isDateInTomorrow(at) { return tr("Tomorrow") + " " + time }
        let f = DateFormatter(); f.locale = L10n.locale; f.timeZone = TimeFormat.budapest; f.setLocalizedDateFormatFromTemplate(format)
        return f.string(from: at) + " " + time
    }
}

/// Day presets (today + 6 days) and a calendar for any other day, then hour and minute wheels.
/// Toolbar as in a native sheet: "Now" clears the chosen time, "Done" applies it.
struct TimePickerSheet: View {
    let initial: Foundation.Date
    /// false for the stop timetable: it only needs the day
    var showsTime = true
    let done: (Foundation.Date?) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var time: Foundation.Date

    init(initial: Foundation.Date, showsTime: Bool = true, done: @escaping (Foundation.Date?) -> Void) {
        self.initial = initial
        self.showsTime = showsTime
        self.done = done
        _time = State(initialValue: initial)
    }

    private var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeFormat.budapest; return c }

    private func dayLabel(_ d: Foundation.Date) -> String {
        if calendar.isDateInToday(d) { return tr("Today") }
        if calendar.isDateInTomorrow(d) { return tr("Tomorrow") }
        let f = DateFormatter(); f.locale = L10n.locale; f.timeZone = TimeFormat.budapest; f.dateFormat = "EEE d"
        return f.string(from: d)
    }

    private func day(_ i: Int) -> Foundation.Date {
        calendar.date(byAdding: .day, value: i, to: Foundation.Date()) ?? Foundation.Date()
    }

    @State private var height: CGFloat = 420

    var body: some View {
        VStack(spacing: 16) {
            // Changes apply as they're made, so closing the sheet any way keeps them; Now goes back to the live clock
            HStack {
                Button { done(nil); dismiss() } label: {
                    Text("Now").font(.system(size: 17))
                }
                Spacer()
                Button { dismiss() } label: {
                    Text("Done").font(.system(size: 17))
                }
            }
            .buttonStyle(.plain).foregroundStyle(Theme.accent)
            // Hours and minutes turn independently, as in the system's own time wheels
            if showsTime {
                DatePicker("", selection: $time, displayedComponents: .hourAndMinute)
                    .datePickerStyle(.wheel).labelsHidden()
                    .environment(\.timeZone, TimeFormat.budapest)
            }
            let custom = !(0..<3).contains { calendar.isDate(day($0), inSameDayAs: time) }
            HStack(spacing: 8) {
                ForEach(0..<3, id: \.self) { i in
                    let d = day(i)
                    // A day picked in the calendar row takes the third pill's place
                    let other = custom && i == 2
                    let on = other || calendar.isDate(d, inSameDayAs: time)
                    Button { time = move(time, toDayOf: d) } label: {
                        Text(other ? tr("Other day") : dayLabel(d)).font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(on ? Color.white : Color.primary)
                            .frame(maxWidth: .infinity).padding(.vertical, 10)
                            .background(on ? Theme.accent : Theme.fill, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            DatePicker("Day", selection: Binding(get: { time }, set: { time = move(time, toDayOf: $0) }),
                       displayedComponents: .date)
                .environment(\.timeZone, TimeFormat.budapest)
                .padding(.horizontal, 16).padding(.vertical, 8)
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .padding(.horizontal, 16).padding(.top, 20).padding(.bottom, 12)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Color(.systemGroupedBackground))
        .tint(Theme.accent)
        .onChange(of: time) { _, t in done(t) }
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.visible)
    }

    private func move(_ t: Foundation.Date, toDayOf day: Foundation.Date) -> Foundation.Date {
        let hm = calendar.dateComponents([.hour, .minute], from: t)
        var d = calendar.dateComponents([.year, .month, .day], from: day)
        d.hour = hm.hour; d.minute = hm.minute
        return calendar.date(from: d) ?? t
    }
}
