//
//  FavoriteViews.swift
//  timetable
//
//  Favourite cards and the add/remove sheet (web/src/components/FavoriteCards.tsx, FavoriteSheet.tsx).
//

import SwiftUI
import Flow
import TimetableAPI

/// How many upcoming departures a favourite row shows.
private let maxTimes = 8

/// Upcoming departures in time order, back-to-back ones of the same line merged: [1] 1', 5'  [2] 7'  [1] 10'.
/// A departure that has left stays for 10 s, but only if it was on screen before it left: an update that still has it in the past doesn't bring it back.
private let leaveSeconds: TimeInterval = 10

private func runs(_ departures: [Departure], now: Foundation.Date, shownBefore: Set<String>) -> [(route: LineRef, times: [Departure])] {
    var out: [(route: LineRef, times: [Departure])] = []
    let upcoming = departures.oncePerTrip()
        .filter { d in
            guard d.route != nil else { return false } // already filtered by line
            if d.departure >= now { return true }
            return shownBefore.contains(d.id) && d.departure >= now.addingTimeInterval(-leaveSeconds)
        }
        .sorted { $0.departure < $1.departure }
        .prefix(maxTimes)
    for d in upcoming {
        if let last = out.last, last.route.routeId == d.route!.routeId { out[out.count - 1].times.append(d) }
        else { out.append((d.route!, [d])) }
    }
    return out
}

/// One time on a single line: "10s", "10'", "2½'", "17:23" (an hour or more away), live mark after it when tracked live.
private struct ShortTime: View {
    let departure: Departure
    let now: Foundation.Date
    @Environment(AppSettings.self) private var settings

    var body: some View {
        let s = departure.departure.timeIntervalSince(now)
        let live = RealtimeStatus(realtime: departure.realtime, delay: departure.delay) != .scheduled
        // The first second after leaving reads "0s", as on the web; then "-1s", "-2s"…
        let gone = Int((-s).rounded(.down))
        let text = s < 0 ? (gone <= 0 ? "0s" : tr("-\(gone)s"))
            : s >= 3600 ? TimeFormat.clock(departure.departure)
            : s <= 59 ? tr("\(Int(max(0, s).rounded(.up)))s")
            : "\(Countdown.upcoming(s).value)'"
        HStack(alignment: .top, spacing: 2) {
            // Numbers roll when they change, as on the departure rows (off with the setting)
            RollingText(value: text, size: 17, weight: .semibold, animated: settings.animateNumbers)
            if live && s >= 0 { LiveIcon(size: 10).foregroundStyle(Theme.secondary).padding(.top, 2) }
        }
        .padding(.horizontal, s >= 3600 ? 4 : 0) // a clock time needs room around it
        .opacity(s < 0 ? 0.45 : 1)
    }
}

/// The one favourites layout, in time order. Side-scrollable when it doesn't fit; times coloured by realtime status.
/// What was on screen last tick (kept outside SwiftUI state, so updating it doesn't redraw anything).
private final class OnScreen { var ids = Set<String>(); var runOf: [String: String] = [:] }

private struct KeyedRun { let key: String; let route: LineRef; let times: [Departure] }

/// A run keeps the key it had while any of its departures is still in it (so its badge stays when the next time is
/// the same line); otherwise it is keyed by its first departure, so a run that leaves goes and the next is a new item.
private func keyed(_ groups: [(route: LineRef, times: [Departure])], before: [String: String]) -> [KeyedRun] {
    var used = Set<String>()
    return groups.map { g in
        let kept = g.times.lazy.compactMap { before[$0.id] }.first { !used.contains($0) && $0.hasPrefix(g.route.routeId + "|") }
        let key = kept ?? "\(g.route.routeId)|\(g.times.first?.id ?? "")"
        used.insert(key)
        return KeyedRun(key: key, route: g.route, times: g.times)
    }
}

private struct LineTimesRow: View {
    let departures: [Departure]
    let pending: Bool
    let fallback: [LineRef]
    @State private var onScreen = OnScreen()

    var body: some View {
        TimelineView(.seconds) { context in
            let groups = runs(departures, now: context.date, shownBefore: onScreen.ids)
            let runs = keyed(groups, before: onScreen.runOf)
            let breaks = dayBreaks(groups.flatMap(\.times), from: context.date, now: context.date)
            let _ = {
                onScreen.ids = Set(groups.flatMap { $0.times.map(\.id) })
                onScreen.runOf = Dictionary(runs.flatMap { r in r.times.map { ($0.id, r.key) } }, uniquingKeysWith: { a, _ in a })
            }()
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    if pending || groups.isEmpty {
                        ForEach(fallback, id: \.routeId) { r in
                            HStack(spacing: 8) {
                                LineBadge(line: r, fit: true)
                                Text(pending ? "…" : "–").font(.app(size: 15)).foregroundStyle(Theme.secondary)
                            }
                        }
                    } else {
                        // A line can appear in several runs (61, 56, 61): key a run by line and occurrence (61#0, 56#0, 61#1), as on the web.
                        // Not by its first departure: that one leaving must not look like a new run (the row would jump).
                        ForEach(Array(runs.enumerated()), id: \.element.key) { i, g in
                            HStack(spacing: 8) {
                                LineBadge(line: g.route, fit: true)
                                // One-line times with the live mark after them; full colour
                                HStack(alignment: .firstTextBaseline, spacing: 8) {
                                    ForEach(Array(g.times.enumerated()), id: \.element.id) { _, d in
                                        // A time that leaves fades out and the ones after it slide left; one that returns fades in and the rest slide right
                                        // The first one of the next day says so ("Tomorrow 05:12")
                                        HStack(alignment: .firstTextBaseline, spacing: 0) {
                                            if let day = breaks[d.id] {
                                                Text(day).font(.app(size: 13, weight: .medium)).foregroundStyle(Theme.secondary).fixedSize()
                                            }
                                            ShortTime(departure: d, now: context.date)
                                        }
                                        .transition(.opacity)
                                    }
                                }
                                .animation(.easeInOut(duration: 0.35), value: g.times.map(\.id))
                            }
                            // One that goes slides out to the left and fades; the rest slide over to fill the gap, one after another
                            .transition(.asymmetric(insertion: .opacity.combined(with: .offset(x: 24)), removal: .opacity.combined(with: .offset(x: -32))))
                            .animation(.easeInOut(duration: 0.35).delay(Double(i) * 0.05), value: runs.map(\.key))
                        }
                    }
                }
                // Runs coming, going and swapping places animate instead of jumping
                .animation(.easeInOut(duration: 0.35), value: pending || groups.isEmpty ? [] : runs.map(\.key))
                .padding(.horizontal, 16)
            }
            .padding(.horizontal, -16)
        }
    }
}

/// A small yellow "Disruption" pill, shown while an alert for these lines / stops is in effect.
private struct DisruptionTag: View {
    let routeIds: [String]
    let stopIds: [String]
    @State private var active = false

    var body: some View {
        Group {
            if active {
                HStack(spacing: 4) {
                    Image(systemName: "exclamationmark.triangle").font(.app(size: 11, weight: .semibold))
                    Text("Disruption").font(.app(size: 12, weight: .semibold))
                }
                .foregroundStyle(AlertStyle.text)
                .padding(.horizontal, 6).frame(height: 20 * TextScale.factor)
                .background(AlertStyle.background, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .fixedSize()
            } else {
                Color.clear.frame(width: 0, height: 0) // something for `.task` to hang on
            }
        }
        .task(id: routeIds + ["|"] + stopIds) {
            guard !routeIds.isEmpty || !stopIds.isEmpty else { active = false; return }
            let routes = Set(routeIds), stops = Set(stopIds)
            // Every current alert, in one request shared by all the cards (no lines, no stops: all of them), and asked
            // again while Home stays open
            await ServiceAlert.follow(routeIds: [], stopIds: []) { all in
                guard let all else { return }
                active = all.contains { a in
                    a.inEffect() && (a.routes.contains { routes.contains($0.routeId) } || a.stopIds.contains { stops.contains($0) })
                }
            }
        }
    }
}

private struct FavoriteCardBody<Content: View>: View {
    let title: String
    let subtitle: String?
    let link: Bool
    var alertsFor: (routeIds: [String], stopIds: [String])? = nil
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 8) {
                        Text(title).font(.app(size: 17, weight: .semibold)).lineLimit(1)
                        if let alertsFor { DisruptionTag(routeIds: alertsFor.routeIds, stopIds: alertsFor.stopIds) }
                    }
                    if let subtitle { Text(subtitle).font(.app(size: 13)).foregroundStyle(Theme.secondary).lineLimit(1) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if link { Chevron() }
            }
            content
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }
}

/// The saved lines: large badges of one width, five to a row on a phone (four on a very narrow one), however many there are (owner,
/// 2026-12-25). A yellow dot on those with a service change now or within a day: what Home's bar above them counts.
private struct LineTilesCard: View {
    let lines: [LineRef]
    let link: Bool
    @State private var changed: Set<String> = []

    var body: some View {
        TileGrid(minimum: 70) {
            ForEach(lines, id: \.routeId) { line in
                let dot = link && changed.contains(line.routeId)
                Group {
                    if link { NavigationLink(value: RouteTarget(line: line)) { RouteTile(line: line) }.buttonStyle(.plain) }
                    else { RouteTile(line: line) }
                }
                .accessibilityValue(dot ? Text("Service changes") : Text(verbatim: ""))
                .overlay(alignment: .topTrailing) {
                    // (an edge in the card's colour: most trams are as yellow)
                    if dot { AlertDot(size: 10).padding(2).background(Theme.surface, in: Circle()).offset(x: 5, y: -5).allowsHitTesting(false).accessibilityHidden(true) }
                }
            }
        }
        .padding(16)
        .task(id: lines.map(\.routeId)) {
            guard link, !lines.isEmpty else { return }
            await ServiceAlert.follow(routeIds: lines.map(\.routeId), stopIds: []) { list in
                guard let list else { return }
                changed = Set(list.filter { $0.startsWithin(ServiceAlert.soon) }.flatMap { $0.routes.map(\.routeId) })
            }
        }
    }
}

/// A favourite as it looks on Home: its next departures. `link` false inside the add sheet.
struct FavoriteCard: View {
    let fav: Favorite
    var link = true
    @State private var model = DeparturesViewModel()
    /// A station favourite: the stop group as the stops snapshot has it now (its current platforms and lines).
    @State private var current: Station?

    private var stopIds: [String] {
        if fav.kind == .station, let current { return current.sortedPlatforms.map(\.stopId) }
        return fav.departureStopIds
    }
    private var routeIds: [String]? { fav.departureRouteIds }
    private var request: DeparturesRequest {
        var r = fav.departuresRequest
        r.stopIds = stopIds
        return r
    }
    private var target: StationTarget { fav.stationTarget }

    var body: some View {
        switch fav.kind {
        case .badges:
            LineTilesCard(lines: (fav.routes ?? []).map(\.line), link: link)
        case .line:
            HFlow(itemSpacing: 8, rowSpacing: 8) {
                ForEach(fav.routes ?? [fav.route].compactMap { $0 }, id: \.routeId) { LineBadge(line: $0.line) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16).padding(.vertical, 12)
        default:
            let title = fav.kind == .lineStop ? (fav.stopName ?? "") : fav.kind == .station ? (current?.name ?? fav.name ?? "") : (fav.name ?? "")
            let towards: String? = {
                if fav.kind == .lineStop {
                    // Older ones have no direction saved: take it from the loaded departures of that line
                    var seen = Set<String>()
                    let derived = model.departures.compactMap(\.headsign).filter { seen.insert($0).inserted }.joined(separator: " / ")
                    let h = fav.headsign ?? derived
                    return h.isEmpty ? nil : tr("towards \(h)")
                }
                let hs = fav.headsigns ?? []
                return hs.isEmpty ? nil : tr("towards \(hs.joined(separator: " / "))")
            }()
            let subtitle = towards ?? (fav.kind == .lines ? tr("\((fav.routes ?? []).count) lines") : nil)
            let fallback = fav.kind == .lineStop ? (fav.route.map { [$0.line] } ?? [])
                : fav.kind == .station && current != nil ? current!.routes : (fav.routes ?? []).map(\.line)
            let card = FavoriteCardBody(title: title, subtitle: subtitle, link: link, alertsFor: (routeIds ?? [], stopIds)) {
                VStack(alignment: .leading, spacing: 0) {
                    LineTimesRow(departures: model.departures, pending: !model.loaded, fallback: fallback)
                    LastDepartureReader(stopIds: stopIds, routeIds: routeIds) { text in
                        Text(text).font(.app(size: 13)).monospacedDigit().foregroundStyle(Theme.secondary).padding(.top, 6)
                    }
                }
            }
            Group {
                if link {
                    // One line from one stop opens the line's page at that stop, as on the web; the rest their stop
                    if fav.kind == .lineStop, let route = fav.route {
                        NavigationLink(value: RouteTarget(line: route.line, stopId: fav.stopId)) { card }.buttonStyle(RowButtonStyle())
                    } else {
                        NavigationLink(value: target) { card }.buttonStyle(RowButtonStyle())
                    }
                } else {
                    card
                }
            }
            .task(id: request) { await model.run(request) }
            .task(id: fav.id) { if fav.kind == .station, let id = fav.stationId { current = await StopsSnapshotStore.shared.station(id) } }
        }
    }
}

/// Bottom sheet asking what to save: each option shows how it will look on Home, and toggles on tap.
struct FavoriteSheet: View {
    let options: [Favorite]
    @Environment(\.dismiss) private var dismiss
    @State private var store = FavoritesStore.shared

    private func title(_ k: Favorite.Kind) -> String {
        switch k {
        case .line, .badges: return tr("Just the line")
        case .lineStop: return tr("This line from this stop")
        case .stop: return tr("This platform")
        case .lines: return tr("These lines from here")
        case .station: return tr("The whole stop, all platforms")
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    // Which tab of Home it goes to
                    if store.tabs.count > 1 { HomeTabs(store: store) }
                    ForEach(options) { option in
                        let saved = store.has(option.id)
                        Button { store.toggle(option) } label: {
                            VStack(spacing: 0) {
                                HStack {
                                    Text(title(option.kind).uppercased()).font(.app(size: 13, weight: .semibold)).foregroundStyle(Theme.secondary)
                                    Spacer()
                                    Label(saved ? tr("Saved") : tr("Add"), systemImage: saved ? "star.fill" : "star")
                                        .font(.app(size: 13, weight: .semibold)).foregroundStyle(saved ? Theme.accent : Theme.secondary)
                                }
                                .padding(.horizontal, 16).padding(.top, 12)
                                FavoriteCard(fav: option, link: false)
                            }
                            .background(Theme.surface)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .squeezeHighlight(saved)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(16)
            }
            .background(Theme.canvas)
            .navigationTitle("Add to favourites")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

/// Star button for a toolbar: opens the sheet; filled when any option is saved.
struct FavoriteButton: View {
    let options: [Favorite]
    /// Filled only when the page itself is saved (the first option), not when one line from here is: on a platform that read as
    /// the platform being a favourite already
    var whole = false
    @State private var store = FavoritesStore.shared
    @State private var sheet = false

    var body: some View {
        if !options.isEmpty {
            let saved = (whole ? Array(options.prefix(1)) : options).contains { store.has($0.id) }
            Button { sheet = true } label: {
                Image(systemName: saved ? "star.fill" : "star").foregroundStyle(saved ? Theme.accent : Color.primary)
            }
            .accessibilityLabel("Favourites")
            .sheet(isPresented: $sheet) { FavoriteSheet(options: options) }
        }
    }
}
