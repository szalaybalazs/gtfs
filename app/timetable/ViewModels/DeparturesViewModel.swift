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
    /// When fewer are within `hours`, the next ones however far (a day and a half at most): the last train has gone, so tomorrow's.
    var atLeast: Int? = nil
}

@MainActor
@Observable
final class DeparturesViewModel {
    private(set) var departures: [Departure] = []
    private(set) var state: LoadState = .idle
    private(set) var loaded = false
    /// The stops the current `departures` were fetched for (while a new request is in flight they are still the previous ones).
    private(set) var loadedStopIds: [String] = []
    /// When the real times among them were sent; nil: none at hand
    private(set) var updated: Foundation.Date?

    private let client: GraphQLClient
    /// The times refresh this often (the same 10 s as the vehicles).
    static let refreshSeconds: UInt64 = 10

    init(client: GraphQLClient = Network.shared) {
        self.client = client
    }

    /// Loads, then refreshes every 10 s until the task is cancelled (the view goes away or the request changes). Newer
    /// realtime deltas show as soon as the store has them.
    func run(_ request: DeparturesRequest) async {
        guard !request.stopIds.isEmpty else { return }
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.follow(request) }
            while !Task.isCancelled {
                await load(request)
                try? await Task.sleep(nanoseconds: Self.refreshSeconds * 1_000_000_000)
            }
        }
    }

    private func follow(_ r: DeparturesRequest) async {
        guard let updates = Self.updates else { return }
        for await _ in await updates(r.stopIds) {
            guard !Task.isCancelled else { return }
            await showOffline(r)
        }
    }

    /// The offline schedule's rows with the deltas at hand, and the other operators' last answer. False when it can't answer.
    @discardableResult
    private func showOffline(_ r: DeparturesRequest) async -> Bool {
        guard let offline = Self.offline, let part = await offline(r), !Task.isCancelled else { return false }
        updated = part.updated
        var rest = r
        rest.stopIds = part.otherStopIds
        let kept = otherRows?.request == rest ? otherRows!.list
            // Same stops still on screen from the last answer (no gap while switching from the API to the offline part)
            : (loadedStopIds == r.stopIds ? departures.filter { part.otherStopIds.contains($0.stopId) } : [])
        show(part.otherStopIds.isEmpty ? part.departures : Self.merge([part.departures, kept], r), for: r)
        return true
    }

    /// What the offline schedule answered: departures for the stops it has, and the stops it doesn't (other operators).
    struct OfflinePart: Sendable {
        let departures: [Departure]
        let otherStopIds: [String]
        var updated: Foundation.Date? = nil
    }

    /// The offline schedule (set at launch: ScheduleStore in the app, StoredDepartures in the widgets).
    /// Returns nil when the API must answer the whole request.
    /// Never waits for /realtime (see ScheduleStore.departures).
    nonisolated(unsafe) static var offline: (@Sendable (DeparturesRequest) async -> OfflinePart?)?
    /// Newer realtime deltas for these stops, as they arrive (ScheduleStore.watch; set with `offline`).
    nonisolated(unsafe) static var updates: (@Sendable ([String]) async -> AsyncStream<Void>)?

    /// The API's last answers, kept past the view (LastAnswers, set at launch; the widgets have none).
    nonisolated(unsafe) static var lastAnswer: (@Sendable (String) async -> [Departure]?)?
    nonisolated(unsafe) static var saveAnswer: (@Sendable ([Departure], String) async -> Void)?

    /// Only "from now on" requests: what was asked for another time is the timetable's
    private static func key(_ r: DeparturesRequest) -> String? {
        guard r.after == nil else { return nil }
        func n(_ x: Int?) -> String { x.map(String.init) ?? "" }
        return "departures|\(r.stopIds.joined(separator: ","))|\(r.routeIds?.joined(separator: ",") ?? "")|\(r.limit)|\(r.arrivals)|\(n(r.perLine))|\(n(r.hours))|\(n(r.atLeast))"
    }

    /// What the API last said to this request, without the vehicles that have left since
    private static func last(_ r: DeparturesRequest) async -> [Departure]? {
        guard let lastAnswer, let key = key(r), let list = await lastAnswer(key) else { return nil }
        let now = Foundation.Date()
        return list.filter { $0.time >= now }
    }

    private static func save(_ list: [Departure], _ r: DeparturesRequest) async {
        if let saveAnswer, let key = key(r) { await saveAnswer(list, key) }
    }

    /// One departures request in one answer (the widgets, "Earlier"): the offline part plus the API part for other operators'
    /// stops (the offline part alone if that fails); the API for everything when the schedule can't answer.
    nonisolated static func fetch(_ r: DeparturesRequest, client: GraphQLClient) async throws -> [Departure] {
        // One-off: the deltas at hand, not waited for
        guard let offline, let part = await offline(r) else { return try await fetchFromAPI(r, client: client) }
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
            perLine: r.perLine.map { .some($0) } ?? .null,
            atLeast: r.atLeast.map { .some($0) } ?? .null
        ))
        return data.departures.compactMap(Departure.init)
    }

    /// The last good API answer for the other operators' stops of a mixed stop group (kept while a refresh is out or failed).
    private var otherRows: (request: DeparturesRequest, list: [Departure])?

    func load(_ r: DeparturesRequest) async {
        // a retry after a failure keeps the error up, so the page does not swap views every refresh while offline
        if !loaded, state.errorMessage == nil { state = .loading }
        // Offline first: shown at once (/realtime failing keeps the schedule, never the API); other operators' stops
        // (mixed groups) are merged in when the API answers
        if let offline = Self.offline, let part = await offline(r) {
            guard !Task.isCancelled else { return }
            updated = part.updated
            var rest = r
            rest.stopIds = part.otherStopIds
            if !loaded, !rest.stopIds.isEmpty, let list = await Self.last(rest) { otherRows = (rest, list) }
            guard !Task.isCancelled else { return }
            let kept = otherRows?.request == rest ? otherRows!.list
                : (loadedStopIds == r.stopIds ? departures.filter { part.otherStopIds.contains($0.stopId) } : [])
            show(part.otherStopIds.isEmpty ? part.departures : Self.merge([part.departures, kept], r), for: r)
            guard !part.otherStopIds.isEmpty,
                  let list = try? await Self.fetchFromAPI(rest, client: client), !Task.isCancelled else { return }
            otherRows = (rest, list)
            await Self.save(list, rest)
            // Again: newer deltas may have arrived meanwhile
            await showOffline(r)
            return
        }
        if !loaded, let list = await Self.last(r), !list.isEmpty, !Task.isCancelled { show(list, for: r) }
        do {
            let list = try await Self.fetchFromAPI(r, client: client)
            guard !Task.isCancelled else { return }
            show(list, for: r)
            await Self.save(list, r)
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
