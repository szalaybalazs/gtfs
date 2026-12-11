//
//  StoredDepartures.swift
//  BudapestGONEWidgets
//
//  Departures for the widgets from the schedule the app stored (ScheduleFiles), with the /realtime deltas of that moment.
//  A widget process has some 30 MB: only the routes that serve the stops are decoded, one request after another, and nothing
//  is kept.
//

import Foundation

actor StoredDepartures {
    static let shared = StoredDepartures()

    /// A schedule the app hasn't compared with the server's for this long may be outdated: the API is asked first.
    private static let trusted: TimeInterval = 2 * 86_400

    /// As `ScheduleStore.departures`: the stops the schedule covers, and which are left to the API; nil when it can't help.
    func departures(_ r: DeparturesRequest, evenOld: Bool = false) async -> DeparturesViewModel.OfflinePart? {
        if !evenOld, Date().timeIntervalSince(ScheduleFiles.checked ?? .distantPast) > Self.trusted { return nil }
        guard let m = ScheduleFiles.manifest() else { return nil }
        let ids = Set(r.stopIds)
        var packs: [String] = [], live = Set<String>()
        for key in m.packFiles {
            guard let d = ScheduleFiles.data(key), let has = try? ScheduleDecoder.stops(ids, in: d) else { return nil }
            if has.found.isEmpty { continue }
            packs.append(key)
            if has.realtime { live.formUnion(has.found) }
        }
        guard !packs.isEmpty else { return nil }
        let rt = live.isEmpty ? nil : await ScheduleFiles.fetchRealtime(Array(live.sorted().prefix(60)))
        // Decoded only now, and gone when this returns: nothing is held while waiting, where the next request could start
        return Self.compute(m, packs, rt ?? .empty, r)
    }

    private static func compute(_ m: ScheduleManifest, _ packs: [String], _ rt: ScheduleRealtime, _ r: DeparturesRequest) -> DeparturesViewModel.OfflinePart? {
        var tables = ScheduleTables()
        for key in packs {
            guard let d = ScheduleFiles.data(key), (try? ScheduleDecoder.decodePack(d, into: &tables, only: Set(r.stopIds))) != nil else { return nil }
        }
        let data = ScheduleData(version: m.version, builtAt: m.builtAt, tables: tables)
        let covered = data.covers(r.stopIds, at: r.after ?? Date())
        guard !covered.isEmpty else { return nil }
        var q = r
        q.stopIds = covered
        let book = RouteBook(meta: tables.meta, scheduleRouteIds: tables.routes.map(\.routeId))
        // (The widget shows no destinations, so a live-only trip's needs no name)
        let list = ScheduleEngine.departures(data, book: book, rt: rt, request: q) { _ in nil }
        return DeparturesViewModel.OfflinePart(departures: list, otherStopIds: r.stopIds.filter { !covered.contains($0) })
    }
}
