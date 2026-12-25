//
//  Alerts.swift
//  timetable
//
//  Service changes (works, diversions, replacement buses) from BKK: banners on pages, a full list, a detail sheet.
//  Mirrors web/src/components/Alerts.tsx and AlertsPage.tsx.
//

import SwiftUI
import TimetableAPI

struct ServiceAlert: Identifiable, Hashable, Codable {
    let id: String
    let header: String
    let description: String?
    let url: String?
    let start: Foundation.Date?
    let end: Foundation.Date?
    /// When BKK last changed the notice
    let updated: Foundation.Date?
    let routes: [LineRef]
    let stopIds: [String]

    init(_ a: AlertsQuery.Data.Alert) {
        id = a.id; header = a.header; description = a.description; url = a.url
        start = a.start.flatMap(APIDate.parse); end = a.end.flatMap(APIDate.parse)
        updated = a.updated.flatMap(APIDate.parse)
        routes = a.routes.map(\.line)
        stopIds = a.stopIds.compactMap { $0 }
    }

    var planned: Bool { start.map { $0 > Foundation.Date() } ?? false }

    /// BKK's alert links point at the heavy bkk.hu page; the same notice lives on the light BKK Info mobile site.
    var pageURL: URL? {
        guard let url else { return nil }
        if let m = url.firstMatch(of: /bkkinfo(\d+)/) ?? url.firstMatch(of: /[?&#!]i=(\d+)/) {
            let lang = L10n.locale.language.languageCode?.identifier == "hu" ? "" : "en/"
            return URL(string: "https://m.bkkinfo.hu/\(lang)zavarok/\(m.1)")
        }
        return url.hasPrefix("https://") ? URL(string: url) : nil
    }

    /// "Nov 18 05:00 – Nov 23 00:35", "since …", "ongoing"
    var period: String {
        let now = Foundation.Date()
        func w(_ d: Foundation.Date) -> String { Self.when(d) }
        // Long-running notices (months/years) just read "ongoing"
        if let end, end.timeIntervalSince(now) > 120 * 86_400 {
            if let start, start > now { return tr("from \(w(start))") }
            return tr("ongoing")
        }
        if let start {
            if let end { return "\(w(start)) – \(w(end))" }
            return start > now ? tr("from \(w(start))") : tr("since \(w(start))")
        }
        if let end { return tr("until \(w(end))") }
        return tr("ongoing")
    }

    /// "updated 5 min ago" within half an hour, then "updated at 12:04", "… yesterday at 12:04", "… Nov 23 at 12:04"
    func updatedText(now: Foundation.Date = Foundation.Date()) -> String? {
        guard let updated else { return nil }
        let minutes = max(0, Int(now.timeIntervalSince(updated) / 60))
        if minutes < 1 { return tr("updated just now") }
        if minutes < 30 { return tr("updated \(minutes) min ago") }
        var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeFormat.budapest
        let time = TimeFormat.clock(updated)
        if cal.isDate(updated, inSameDayAs: now) { return tr("updated at \(time)") }
        if let yesterday = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(updated, inSameDayAs: yesterday) {
            return tr("updated yesterday at \(time)")
        }
        return tr("updated \(Self.shortDate(updated)) at \(time)")
    }

    private static func shortDate(_ d: Foundation.Date) -> String {
        let f = DateFormatter(); f.locale = L10n.locale; f.timeZone = TimeFormat.budapest; f.dateFormat = "MMM d"
        return f.string(from: d)
    }

    private static func when(_ d: Foundation.Date) -> String {
        var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeFormat.budapest
        let day: String
        if cal.isDateInToday(d) { day = tr("today") }
        else if cal.isDateInTomorrow(d) { day = tr("tomorrow") }
        else { day = shortDate(d) }
        return "\(day) \(TimeFormat.clock(d))"
    }

    /// Ongoing first (most recently started on top), then planned (soonest first).
    static func split(_ alerts: [ServiceAlert]) -> (ongoing: [ServiceAlert], planned: [ServiceAlert]) {
        let t: (ServiceAlert) -> Foundation.Date = { $0.start ?? .distantPast }
        return (alerts.filter { !$0.planned }.sorted { t($0) > t($1) }, alerts.filter(\.planned).sorted { t($0) < t($1) })
    }

    /// Which alerts show on a page, the rest behind the collapsed bar (same rule as web `shownAlerts`): ongoing ones
    /// come first: two show if they are all there is, otherwise only the first. Only planned ones: up to two show.
    static func shown(ongoing: [ServiceAlert], planned: [ServiceAlert]) -> [ServiceAlert] {
        if ongoing.isEmpty { return planned.count <= 2 ? planned : [] }
        return ongoing.count == 2 && planned.isEmpty ? ongoing : Array(ongoing.prefix(1))
    }

    /// A tab's alerts on Home: the ones in force, and the ones that start within a day. Works planned for later stay on the
    /// lines' own pages (owner, 2026-12-18)
    static let soon: TimeInterval = 86_400
    func startsWithin(_ seconds: TimeInterval, _ now: Foundation.Date = Foundation.Date()) -> Bool { start.map { $0 < now.addingTimeInterval(seconds) } ?? true }

    /// Started and not yet over; a missing start or end counts as open (web: `anyInEffect`).
    func inEffect(_ now: Foundation.Date = Foundation.Date()) -> Bool {
        if let start, start > now { return false }
        if let end, end <= now { return false }
        return true
    }

    /// Keeps a page's alerts current for as long as the calling task lives (a `.task`: while the page is on screen): now,
    /// from a copy up to 5 minutes old, then every 10 minutes (web: `useAlerts`). No lines and no stops: every alert.
    /// `show` gets nil when a request failed (what is on screen stays); that one is tried again after a minute.
    @MainActor
    static func follow(routeIds: [String], stopIds: [String], _ show: @MainActor ([ServiceAlert]?) -> Void) async {
        if let known = AlertsCache.shared.known(routeIds: routeIds, stopIds: stopIds) { show(known) }
        while !Task.isCancelled {
            let list = await AlertsCache.shared.alerts(routeIds: routeIds, stopIds: stopIds)
            guard !Task.isCancelled else { return }
            show(list)
            try? await Task.sleep(for: list == nil ? .seconds(60) : AlertsCache.refetch)
        }
    }
}

/// Every current alert, held once and looked up by line or stop: one request for all of them (~32 KB, a few KB compressed), made
/// at most every 5 minutes, whatever pages and cards ask. The last answer is stored too, so a page opens with its alerts
/// in place; the next answer replaces the whole list, which is how the ones that are over go.
@MainActor
final class AlertsCache {
    static let shared = AlertsCache()
    static let fresh: TimeInterval = 5 * 60
    static let refetch: Duration = .seconds(10 * 60)
    private static let keep: TimeInterval = 2 * 86_400

    private struct Stored: Codable { let lang: String; let at: Foundation.Date; let alerts: [ServiceAlert] }
    private static let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("alerts.json")
    private var held: Stored?
    private var read = false
    private var request: (lang: String, task: Task<[ServiceAlert]?, Never>)?

    private static var lang: String { L10n.locale.language.languageCode?.identifier == "hu" ? "hu" : "en" }

    /// What is known now, without waiting; nil: nothing yet. No lines and no stops: every alert.
    func known(routeIds: [String], stopIds: [String]) -> [ServiceAlert]? {
        if !read {
            read = true
            held = (try? Data(contentsOf: Self.file)).flatMap { try? JSONDecoder().decode(Stored.self, from: $0) }
        }
        let now = Foundation.Date()
        guard let held, held.lang == Self.lang, now.timeIntervalSince(held.at) < Self.keep else { return nil }
        let routes = Set(routeIds), stops = Set(stopIds)
        return held.alerts.filter { a in
            (a.end.map { $0 > now } ?? true)
                && (routes.isEmpty && stops.isEmpty || a.routes.contains { routes.contains($0.routeId) } || a.stopIds.contains { stops.contains($0) })
        }
    }

    /// Nil when the request failed (asked again the next time).
    func alerts(routeIds: [String], stopIds: [String]) async -> [ServiceAlert]? {
        let lang = Self.lang
        if let list = known(routeIds: routeIds, stopIds: stopIds), let held, Foundation.Date().timeIntervalSince(held.at) < Self.fresh { return list }
        if request?.lang != lang {
            // Not the caller's child: a page that goes away must not cancel the request others wait for
            request = (lang, Task {
                defer { if request?.lang == lang { request = nil } }
                guard let data = try? await Network.shared.fetch(AlertsQuery(routeIds: .null, stopIds: .null, lang: .some(lang))) else { return nil }
                let new = Stored(lang: lang, at: Foundation.Date(), alerts: data.alerts.map(ServiceAlert.init))
                held = new
                Task.detached(priority: .utility) { try? JSONEncoder().encode(new).write(to: Self.file, options: .atomic) }
                return new.alerts
            })
        }
        guard await request?.task.value != nil else { return nil }
        return known(routeIds: routeIds, stopIds: stopIds)
    }
}

/// The one flat yellow used for alerts (no hatching).
enum AlertStyle {
    static let background = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.247, green: 0.196, blue: 0.063, alpha: 1) : UIColor(red: 1, green: 0.945, blue: 0.651, alpha: 1) })
    static let text = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.965, green: 0.906, blue: 0.765, alpha: 1) : UIColor(red: 0.239, green: 0.18, blue: 0, alpha: 1) })
}

/// Marks what has a service change: a tab of Home, a saved line
struct AlertDot: View {
    var size: CGFloat = 8
    var body: some View { Circle().fill(Color(red: 1, green: 0.76, blue: 0.1)).frame(width: size, height: size) }
}

/// One alert as a yellow banner; tap opens it.
struct AlertCard: View {
    let alert: ServiceAlert
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "exclamationmark.triangle").font(.app(size: 17, weight: .semibold)).padding(.top, 1)
            VStack(alignment: .leading, spacing: 4) {
                if !alert.routes.isEmpty {
                    HFlowBadges(lines: Array(alert.routes.prefix(6)))
                }
                Text(alert.header).font(.app(size: 15, weight: .semibold)).lineLimit(2).multilineTextAlignment(.leading)
                // Counts up while on screen; one line with the period, wrapping only when it doesn't fit
                TimelineView(.periodic(from: .now, by: 30)) { context in
                    Text([alert.planned ? tr("Planned (one)") : nil, alert.period, alert.updatedText(now: context.date)].compactMap { $0 }.joined(separator: " · "))
                        .font(.app(size: 13)).opacity(0.7)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "chevron.right").font(.app(size: 13, weight: .semibold)).opacity(0.5).padding(.top, 4)
        }
        .foregroundStyle(AlertStyle.text)
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(AlertStyle.background, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .contentShape(Rectangle())
    }
}

/// Line badges that wrap onto more lines instead of widening the card or sheet (web: `flex flex-wrap gap-1`).
private struct HFlowBadges: View {
    let lines: [LineRef]
    var large = false
    var body: some View {
        FlowLayout(spacing: large ? 6 : 4) { ForEach(lines, id: \.routeId) { LineBadge(line: $0, large: large, fit: true) } }
    }
}

/// Left-aligned rows that wrap at the proposed width.
struct FlowLayout: Layout {
    var spacing: CGFloat = 4

    private func rows(_ subviews: Subviews, width: CGFloat) -> [[(Int, CGSize)]] {
        var rows: [[(Int, CGSize)]] = [[]]
        var x: CGFloat = 0
        for (i, v) in subviews.enumerated() {
            let size = v.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width { rows.append([]); x = 0 }
            rows[rows.count - 1].append((i, size))
            x += size.width + spacing
        }
        return rows
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        let rows = rows(subviews, width: width)
        let w = rows.map { r in r.reduce(0) { $0 + $1.1.width } + spacing * CGFloat(max(r.count - 1, 0)) }.max() ?? 0
        let h = rows.reduce(0) { $0 + ($1.map(\.1.height).max() ?? 0) } + spacing * CGFloat(max(rows.count - 1, 0))
        return CGSize(width: min(w, width), height: h)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(subviews, width: bounds.width) {
            let h = row.map(\.1.height).max() ?? 0
            var x = bounds.minX
            for (i, size) in row {
                subviews[i].place(at: CGPoint(x: x, y: y + (h - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += h + spacing
        }
    }
}

/// Alerts on a page: the ones `ServiceAlert.shown` picks; the rest go to the full list.
struct AlertsSection: View {
    let routeIds: [String]
    var stopIds: [String] = []
    /// Its own gap to the neighbour above or below it, nothing at all while empty. So it goes beside that neighbour in a spacing-0
    /// stack: in a spaced one an empty section still gets the spacing, and negative padding can't take it back
    var gapAbove: CGFloat = 0
    var gapBelow: CGFloat = 0
    /// Only the alerts that have started or start within this long
    var within: TimeInterval? = nil
    /// Home: nothing open until asked, one bar that says how many of each kind there are, so the departures stay at the top (owner, 2026-12-18)
    var folded = false
    @State private var fetched: [ServiceAlert]?
    /// Until the page's own answer is here, what was last known: the first drawing has them, so nothing is pushed down later
    private var alerts: [ServiceAlert] {
        if routeIds.isEmpty && stopIds.isEmpty { return [] }
        let all = fetched ?? AlertsCache.shared.known(routeIds: routeIds, stopIds: stopIds) ?? []
        return within.map { w in all.filter { $0.startsWithin(w) } } ?? all
    }
    @State private var open: ServiceAlert?
    /// The collapsed bar opens to every alert in place (not the full list)
    @State private var expanded = false

    var body: some View {
        let alerts = alerts
        // A stack, not a Group: with nothing to show a Group has no view for `.task` to hang on, so alerts would never load
        return VStack(spacing: Theme.gap) {
            if !alerts.isEmpty {
                let (ongoing, planned) = ServiceAlert.split(alerts)
                let shown = folded ? [] : ServiceAlert.shown(ongoing: ongoing, planned: planned)
                let shownIds = Set(shown.map(\.id))
                let moreOngoing = ongoing.filter { !shownIds.contains($0.id) }.count
                let morePlanned = planned.filter { !shownIds.contains($0.id) }.count
                let visible = expanded ? ongoing + planned : shown
                Group {
                    ForEach(visible) { a in
                        Button { open = a } label: { AlertCard(alert: a) }.buttonStyle(.plain)
                    }
                    if moreOngoing + morePlanned > 0 {
                        Button { withAnimation(.smooth(duration: 0.3)) { expanded.toggle() } } label: {
                            HStack(spacing: 12) {
                                let counts = [ongoing.isEmpty ? nil : tr("\(ongoing.count) ongoing"), planned.isEmpty ? nil : tr("\(planned.count) planned")].compactMap { $0 }
                                // How many of each kind, no sum (as on the web and Android); both under the title, beside it they cut it short
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(expanded ? tr("Show less") : folded ? tr("Service changes") : [moreOngoing > 0 ? tr("\(moreOngoing) more ongoing") : nil, morePlanned > 0 ? tr("\(morePlanned) planned") : nil]
                                        .compactMap { $0 }.joined(separator: " · "))
                                        .font(.app(size: 17, weight: .semibold)).lineLimit(1)
                                    if folded && !expanded && counts.count > 1 { Text(counts.joined(separator: " · ")).font(.app(size: 13)).opacity(0.7).lineLimit(1) }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                if folded && !expanded && counts.count == 1 { Text(counts[0]).font(.app(size: 13)).opacity(0.7).fixedSize() }
                                Image(systemName: expanded ? "chevron.up" : "chevron.down").font(.app(size: 14, weight: .semibold)).opacity(0.6)
                            }
                            .foregroundStyle(AlertStyle.text)
                            .padding(.horizontal, 16).padding(.vertical, 14)
                            .background(AlertStyle.background, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(.top, alerts.isEmpty ? 0 : gapAbove)
        .padding(.bottom, alerts.isEmpty ? 0 : gapBelow)
        .task(id: routeIds + ["|"] + stopIds) {
            // A page with no lines and no stops has no alerts of its own (not "every alert")
            fetched = nil
            guard !routeIds.isEmpty || !stopIds.isEmpty else { return }
            await ServiceAlert.follow(routeIds: routeIds, stopIds: stopIds) { if let list = $0, list != fetched { fetched = list } }
        }
        .sheet(item: $open) { AlertSheet(alert: $0) }
    }
}

/// Every service change for lines / stops (none given: all of them, the page Settings opens): ongoing, then planned.
struct AlertsListView: View {
    var routeIds: [String] = []
    var stopIds: [String] = []
    @State private var alerts: [ServiceAlert] = []
    @State private var loaded = false
    @State private var open: ServiceAlert?

    var body: some View {
        let (ongoing, planned) = ServiceAlert.split(alerts)
        ScrollView {
            // Every child is a headed group
            VStack(alignment: .leading, spacing: Theme.sectionGap) {
                if !loaded {
                    VStack(spacing: Theme.gap) {
                        ForEach(0..<3, id: \.self) { _ in RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.surface).frame(height: 80) }.skeleton()
                    }
                } else if alerts.isEmpty {
                    Text("No service changes.").foregroundStyle(Theme.secondary).frame(maxWidth: .infinity).padding(24)
                }
                group("Ongoing", ongoing)
                group("Planned", planned)
            }
            .padding(16)
        }
        .background(Theme.canvas)
        .navigationTitle("Service changes")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await ServiceAlert.follow(routeIds: routeIds, stopIds: stopIds) {
                if let list = $0 { alerts = list }
                loaded = true
            }
        }
        .sheet(item: $open) { AlertSheet(alert: $0) }
    }

    @ViewBuilder
    private func group(_ title: LocalizedStringKey, _ list: [ServiceAlert]) -> some View {
        if !list.isEmpty {
            VStack(spacing: 0) {
                SectionTitle(title: title) { Text("\(list.count)").foregroundStyle(Theme.secondary) }
                VStack(spacing: Theme.gap) {
                    ForEach(list) { a in Button { open = a } label: { AlertCard(alert: a) }.buttonStyle(.plain) }
                }
            }
        }
    }
}

/// The change itself: its text, with a way out to BKK's page. Always full height, however short: a lower sheet is see-through on
/// iOS 26, and long notices would open cut off (tried and turned down by the owner, 2026-12-23).
struct AlertSheet: View {
    let alert: ServiceAlert

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                if !alert.routes.isEmpty { HFlowBadges(lines: Array(alert.routes.prefix(10)), large: true).padding(.bottom, 4) }
                Text(alert.header).font(.app(size: 20, weight: .bold)).fixedSize(horizontal: false, vertical: true)
                Text([alert.period, alert.updatedText()].compactMap { $0 }.joined(separator: " · ")).font(.app(size: 15)).foregroundStyle(Theme.secondary)
                Divider().padding(.vertical, 6)
                if let description = alert.description, !description.isEmpty {
                    AlertDescription(text: description)
                } else {
                    Text(tr("No details.")).font(.app(size: 17)).foregroundStyle(Theme.secondary)
                }
                if let url = alert.pageURL {
                    Link(destination: url) { Text("Open in browser").font(.app(size: 17, weight: .semibold)) }.padding(.top, 10)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // Clear of the grabber and of the sheet's round corners (wide on iOS 26)
            .padding(.horizontal, 24).padding(.top, 32).padding(.bottom, 16)
        }
        .scrollBounceBehavior(.basedOnSize)
        // (no "Close": nothing is entered here, a swipe down does it, as on the system's own reading sheets)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }
}
