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

@MainActor
@Observable
final class RoutesViewModel {
    private(set) var routes: [RouteInfo] = []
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

    func load() async {
        state = .loading
        let local = await ScheduleStore.shared.lines()
        // The stored schedule's own list (T-30): what the API would answer, with no request. Lines only the packs have stay
        if let list = await Task.detached(operation: { ScheduleStore.routesList() }).value, !list.isEmpty {
            let ids = Set(list.map(\.id))
            routes = (list + local.filter { !ids.contains($0.routeId) }.map { RouteInfo(line: $0, desc: nil, longName: nil) }).sorted { lineOrder($0.line, $1.line) }
            loaded = true
            listKey = ScheduleFiles.manifest()?.routes?.key
            state = .idle
            return
        }
        // A schedule from before that file: its lines at once (offline too), the API adds their descriptions
        if routes.isEmpty {
            let local = local.sorted(by: lineOrder)
            if !local.isEmpty {
                routes = local.map { RouteInfo(line: $0, desc: nil, longName: nil) }
                loaded = true
            }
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
            routes = (api + routes.filter { !apiIds.contains($0.line.routeId) }).sorted { lineOrder($0.line, $1.line) }
            loaded = true
            state = .idle
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            state = routes.isEmpty ? .failure(error) : .idle
        }
    }
}
