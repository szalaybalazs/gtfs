//
//  DeparturesViewModel.swift
//  timetable
//

import Foundation
import Observation
import TimetableAPI

struct DeparturesRequest: Hashable {
    var stopIds: [String]
    var routeIds: [String]? = nil
    var limit: Int
    var after: Foundation.Date? = nil
    var arrivals = false
    var perLine: Int? = nil
    /// How far ahead to look (the server's default is 3, its most 6).
    var hours: Int? = nil
}

@MainActor
@Observable
final class DeparturesViewModel {
    private(set) var departures: [Departure] = []
    private(set) var state: LoadState = .idle
    private(set) var loaded = false
    /// The stops the current `departures` were fetched for (while a new request is in flight they are still the previous ones).
    private(set) var loadedStopIds: [String] = []

    private let client: GraphQLClient
    /// The times refresh this often (the same 10 s as the vehicles).
    static let refreshSeconds: UInt64 = 10

    init(client: GraphQLClient = Network.shared) {
        self.client = client
    }

    /// Loads, then refreshes every 30 s until the task is cancelled (the view goes away or the request changes).
    func run(_ request: DeparturesRequest) async {
        guard !request.stopIds.isEmpty else { return }
        while !Task.isCancelled {
            await load(request)
            try? await Task.sleep(nanoseconds: Self.refreshSeconds * 1_000_000_000)
        }
    }

    /// What the offline schedule answered: departures for the stops it has, and the stops it doesn't (other operators).
    struct OfflinePart: Sendable {
        let departures: [Departure]
        let otherStopIds: [String]
        /// Newer /realtime deltas were asked for: when this finishes, ask again with `ask` false and show that.
        var pending: Task<Void, Never>? = nil
    }

    /// The offline schedule (set by the app at launch; the widgets, a separate process without it, leave it nil).
    /// Returns nil when the API must answer the whole request.
    /// Never waits for /realtime (see ScheduleStore.departures); the Bool is `ask` (false: no new /realtime request).
    nonisolated(unsafe) static var offline: (@Sendable (DeparturesRequest, Bool) async -> OfflinePart?)?

    /// One departures request in one answer (the widgets, "Earlier"): the offline part plus the API part for other operators'
    /// stops (the offline part alone if that fails); the API for everything when the schedule can't answer.
    nonisolated static func fetch(_ r: DeparturesRequest, client: GraphQLClient) async throws -> [Departure] {
        // One-off: the deltas at hand, not waited for
        guard let offline, let part = await offline(r, true) else { return try await fetchFromAPI(r, client: client) }
        guard !part.otherStopIds.isEmpty else { return part.departures }
        var rest = r
        rest.stopIds = part.otherStopIds
        guard let other = try? await fetchFromAPI(rest, client: client) else { return part.departures }
        return merge([part.departures, other], r)
    }

    /// Merges lists cut by the same rules (cutting their union again by `limit` / `perLine` gives what one query would).
    /// A row in both counts once; ties are ordered by trip, as the engine does, so rows keep their places between refreshes.
    nonisolated static func merge(_ lists: [[Departure]], _ r: DeparturesRequest) -> [Departure] {
        var seenIds = Set<String>(), all: [Departure] = []
        for list in lists { for d in list where seenIds.insert(d.id).inserted { all.append(d) } }
        all.sort { $0.departure != $1.departure ? $0.departure < $1.departure : $0.tripId < $1.tripId }
        let perLine = r.perLine.map { min(max(1, $0), 10) }
        let limit = min(max(1, r.limit), perLine != nil ? 400 : 200)
        var perKey: [String: Int] = [:], out: [Departure] = []
        for d in all {
            if out.count >= limit { break }
            if let perLine {
                // Headsigns are already cleaned ([Elsőajtós] removed) by both the API and the engine
                let key = "\(d.route?.routeId ?? "")|\(d.headsign ?? "")"
                perKey[key, default: 0] += 1
                if perKey[key]! > perLine { continue }
            }
            out.append(d)
        }
        return out
    }

    /// The GraphQL `departures` query.
    nonisolated static func fetchFromAPI(_ r: DeparturesRequest, client: GraphQLClient) async throws -> [Departure] {
        let data = try await client.fetch(DeparturesQuery(
            stopIds: r.stopIds,
            routeIds: r.routeIds.map { .some($0) } ?? .null,
            limit: .some(r.limit),
            hours: r.hours.map { .some($0) } ?? .null,
            after: r.after.map { .some(APIDate.format($0)) } ?? .null,
            arrivals: .some(r.arrivals),
            perLine: r.perLine.map { .some($0) } ?? .null
        ))
        return data.departures.compactMap(Departure.init)
    }

    /// The last good API answer for the other operators' stops of a mixed stop group (kept while a refresh is out or failed).
    private var otherRows: (request: DeparturesRequest, list: [Departure])?

    func load(_ r: DeparturesRequest) async {
        // a retry after a failure keeps the error up, so the page does not swap views every refresh while offline
        if !loaded, state.errorMessage == nil { state = .loading }
        // Offline first: shown at once; other operators' stops (mixed groups) are merged in when the API answers
        // The schedule's rows show at once with the deltas at hand; newer deltas, when asked for, replace them as they come
        // (rows move, leave or join, animated by the lists). /realtime failing keeps the schedule (never the API).
        if let offline = Self.offline, let part = await offline(r, true) {
            guard !Task.isCancelled else { return }
            var rest = r
            rest.stopIds = part.otherStopIds
            var kept = otherRows?.request == rest ? otherRows!.list
                // Same stops still on screen from the last answer (no gap while switching from the API to the offline part)
                : (loadedStopIds == r.stopIds ? departures.filter { part.otherStopIds.contains($0.stopId) } : [])
            var local = part.departures
            let shown = { [unowned self] in self.show(part.otherStopIds.isEmpty ? local : Self.merge([local, kept], r), for: r) }
            shown()
            // Other operators' stops from the API, alongside (not after) the realtime wait
            let client = client
            let other: Task<[Departure]?, Never>? = part.otherStopIds.isEmpty ? nil : Task { try? await Self.fetchFromAPI(rest, client: client) }
            if let pending = part.pending {
                await pending.value
                guard !Task.isCancelled else { other?.cancel(); return }
                if let again = await offline(r, false) { local = again.departures; shown() }
            }
            guard let other else { return }
            guard let list = await other.value, !Task.isCancelled else { return }   // failed: the offline part stays
            otherRows = (rest, list)
            kept = list
            shown()
            return
        }
        do {
            let list = try await Self.fetchFromAPI(r, client: client)
            guard !Task.isCancelled else { return }
            show(list, for: r)
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            // Keep the old list on a failed refresh
            if !loaded { departures = [] }
            state = .failure(error)
        }
    }

    private func show(_ list: [Departure], for r: DeparturesRequest) {
        departures = list
        loadedStopIds = r.stopIds
        loaded = true
        state = .idle
    }
}
