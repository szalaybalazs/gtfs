//
//  RoutesViewModel.swift
//  timetable
//
//  Every line in one request (a few hundred small rows), like the web Routes page.
//

import Foundation
import Observation
import TimetableAPI

/// A line with its description, for the Routes list.
struct RouteInfo: Identifiable, Hashable {
    let line: LineRef
    let desc: String?
    let longName: String?
    /// From the stored list only; nil: not known
    var marks: [Marker]? = nil
    var id: String { line.routeId }
}

/// Replacement buses count as part of the tram / metro they replace.
func replacesCategory(_ line: LineRef) -> LineCategory? {
    let id = line.routeId.prefix(2).uppercased()
    return id == "VP" ? .tram : id == "MP" ? .metro : nil
}

/// The Routes page worked out from its lines, once, off the main thread: the view only draws it.
struct RoutesPage {
    struct Section: Identifiable {
        let category: LineCategory
        let lines: [LineRef], replacements: [LineRef]
        /// The type's own badge colour when most of its lines share one (metro: every line differs, so its pictogram colour)
        let chip: String
        var id: LineCategory { category }
    }
    var routes: [RouteInfo] = []
    var sections: [Section] = []
    /// Yellow, red, blue, green: the metro lines' own colours, in line order
    var metro: [String] = []

    init() {}
    init(_ unordered: [RouteInfo]) {
        // (the order's keys once per line, not at every comparison)
        routes = unordered.map { ($0, LineCategory.of($0.line).rawValue) }
            .sorted { a, b in a.1 != b.1 ? a.1 < b.1 : compareText(a.0.line.shortName, b.0.line.shortName) == .orderedAscending }.map(\.0)
        var lines: [LineCategory: [LineRef]] = [:], replacements: [LineCategory: [LineRef]] = [:]
        for r in routes { if let c = replacesCategory(r.line) { replacements[c, default: []].append(r.line) } else { lines[LineCategory.of(r.line), default: []].append(r.line) } }
        sections = LineCategory.allCases.compactMap { c in
            let own = lines[c] ?? [], other = replacements[c] ?? []
            guard !own.isEmpty || !other.isEmpty else { return nil }
            var counts: [String: Int] = [:]
            for l in own { if let col = l.color { counts[col, default: 0] += 1 } }
            let top = counts.max { $0.value < $1.value }
            let shared = top.map { Double($0.value) / Double(counts.values.reduce(0, +)) > 0.6 } ?? false
            return Section(category: c, lines: own, replacements: other, chip: shared ? "#" + top!.key.replacingOccurrences(of: "#", with: "") : c.tintHex)
        }
        metro = (lines[.metro] ?? []).compactMap(\.color)
    }
}

@MainActor
@Observable
final class RoutesViewModel {
    /// One for the app: made ready soon after launch (`warm`), so the tab opens with its lines in place
    static let shared = RoutesViewModel()
    private(set) var page = RoutesPage()
    var routes: [RouteInfo] { page.routes }
    private(set) var state: LoadState = .idle
    private(set) var loaded = false
    /// The stored list the rows are from: another one after an import brings its new lines (nil: from the packs and the API)
    @ObservationIgnored private var listKey: String?
    var current: Bool { loaded && listKey == ScheduleFiles.manifest()?.routes?.key && (listKey != nil || routes.contains { $0.desc != nil }) }

    private let client: GraphQLClient

    init(client: GraphQLClient = Network.shared) {
        self.client = client
    }

    /// The stored list, read once per version of the schedule
    private static var stored: (key: String?, list: [String: RouteInfo])?
    static func stored(_ id: String) -> RouteInfo? {
        let key = ScheduleFiles.manifest()?.routes?.key
        if stored == nil || stored?.key != key { stored = (key, Dictionary((ScheduleStore.routesList() ?? []).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })) }
        return stored?.list[id]
    }

    func warm() async { if !current, !state.isLoading { await load() } }

    /// Sorted and grouped off the main thread, then shown
    private func show(_ list: [RouteInfo]) async {
        let page = await Task.detached(priority: .userInitiated) { RoutesPage(list) }.value
        self.page = page
        loaded = true
    }

    func load() async {
        state = .loading
        // The stored schedule's own list (T-30): what the API would answer, with no request. Lines only the packs have stay
        if let list = await Task.detached(operation: { ScheduleStore.routesList() }).value, !list.isEmpty {
            // At once: the schedule itself, whose own lines are added below, is still being decoded just after launch
            if routes.isEmpty { await show(list) }
            let ids = Set(list.map(\.id)), known = Set(routes.map(\.id))
            let more = await ScheduleStore.shared.lines().filter { !ids.contains($0.routeId) }.map { RouteInfo(line: $0, desc: nil, longName: nil) }
            if known != ids.union(more.map(\.id)) || listKey != nil { await show(list + more) }
            listKey = ScheduleFiles.manifest()?.routes?.key
            state = .idle
            return
        }
        let local = await ScheduleStore.shared.lines()
        // A schedule from before that file: its lines at once (offline too), the API adds their descriptions
        if routes.isEmpty {
            if !local.isEmpty { await show(local.map { RouteInfo(line: $0, desc: nil, longName: nil) }) }
        }
        do {
            let data = try await client.fetch(RoutesQuery(limit: .some(1000), page: .some(0)))
            guard !Task.isCancelled else { return }
            let api = data.routes.data.map {
                RouteInfo(line: LineRef(routeId: $0.routeId, shortName: $0.shortName, color: $0.color, textColor: $0.textColor, type: $0.type?.rawValue),
                          desc: $0.desc, longName: $0.longName)
            }
            // The API lists BKK's lines only: lines the offline schedule alone has (HÉV) stay
            let apiIds = Set(api.map(\.line.routeId))
            await show(api + routes.filter { !apiIds.contains($0.line.routeId) })
            state = .idle
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            state = routes.isEmpty ? .failure(error) : .idle
        }
    }
}
