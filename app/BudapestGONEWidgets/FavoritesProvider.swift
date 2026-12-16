//
//  FavoritesProvider.swift
//  BudapestGONEWidgets
//
//  Fetches the departures once and hands WidgetKit a timeline with an entry every minute for half an hour;
//  the times are counted from each entry's date, so they tick down without more network use.
//

import WidgetKit

/// One favourite with its fetched departures.
struct FavoriteData {
    let id: String
    let title: String
    let subtitle: String?
    /// Badges to show when there are no departures.
    let lines: [LineRef]
    let departures: [Departure]
    let url: URL
    /// The list was cut at the request's limit: nothing is known after this time
    var knownUntil: Date? = nil
}

struct FavoritesEntry: TimelineEntry {
    let date: Date
    let favorites: [FavoriteData]
    /// The user has nothing to show (no favourites with stops).
    let noFavorites: Bool
}

struct FavoritesProvider: AppIntentTimelineProvider {
    static let entryCount = 30
    static let refreshMinutes = 15

    func placeholder(in context: Context) -> FavoritesEntry { Self.sample(Date()) }

    func snapshot(for configuration: SelectFavoriteIntent, in context: Context) async -> FavoritesEntry {
        if context.isPreview { return Self.sample(Date()) }
        let entry = await Self.load(configuration.picked, count: 2, at: Date())
        return entry.noFavorites ? Self.sample(Date()) : entry
    }

    func timeline(for configuration: SelectFavoriteIntent, in context: Context) async -> Timeline<FavoritesEntry> {
        await Self.timeline(configuration.picked, count: 2)
    }

    /// `picked`: favourite ids; what is missing to `count` is filled from the start of the user's list
    static func timeline(_ picked: [String], count: Int) async -> Timeline<FavoritesEntry> {
        let now = Date()
        let base = await load(picked, count: count, at: now)
        // Now, then every full minute
        let nextMinute = Date(timeIntervalSinceReferenceDate: (now.timeIntervalSinceReferenceDate / 60).rounded(.down) * 60 + 60)
        // Not past what was fetched: the widget would claim "No departures"
        let horizon = base.favorites.compactMap(\.knownUntil).min()
        let entries = [base] + (0..<Self.entryCount).compactMap { i in
            let date = nextMinute.addingTimeInterval(Double(i) * 60)
            if let horizon, date > horizon { return nil }
            return FavoritesEntry(date: date, favorites: base.favorites, noFavorites: base.noFavorites)
        }
        let failed = !base.noFavorites && base.favorites.allSatisfy { $0.departures.isEmpty }
        // Nothing loaded: try again sooner
        var refresh = now.addingTimeInterval(Double(failed ? 5 : Self.refreshMinutes) * 60)
        // A short list runs out sooner (at least 5 minutes apart, for WidgetKit's budget)
        if let horizon { refresh = min(refresh, max(horizon, now.addingTimeInterval(5 * 60))) }
        return Timeline(entries: entries, policy: .after(refresh))
    }

    static func load(_ picked: [String], count: Int, at date: Date) async -> FavoritesEntry {
        let saved = FavoritesStore.widgetFavorites()
        var chosen = picked.compactMap { id in saved.first { $0.id == id } }
        for f in saved where chosen.count < count && !chosen.contains(where: { $0.id == f.id }) { chosen.append(f) }
        guard !chosen.isEmpty else { return FavoritesEntry(date: date, favorites: [], noFavorites: true) }
        let data = await withTaskGroup(of: (Int, FavoriteData).self) { group in
            for (i, f) in chosen.enumerated() { group.addTask { (i, await Self.fetch(f, longer: true)) } }
            var out: [(Int, FavoriteData)] = []
            for await r in group { out.append(r) }
            return out.sorted { $0.0 < $1.0 }.map(\.1)
        }
        return FavoritesEntry(date: date, favorites: data, noFavorites: false)
    }

    private static func fetch(_ f: Favorite, longer: Bool) async -> FavoriteData {
        // Enough departures to last the timeline (the server caps the window at 6 hours)
        var request = f.makeRequest(longer: longer)
        request.limit = f.kind == .stop || f.kind == .station ? 100 : 40
        // From the stored schedule (the API for stops it doesn't cover); an old schedule only when the API fails
        var found = try? await DeparturesViewModel.fetch(request, client: Network.shared)
        if found == nil { found = await StoredDepartures.shared.departures(request, evenOld: true)?.departures }
        let list = found ?? []
        let lines = f.kind == .lineStop ? (f.route.map { [$0.line] } ?? []) : (f.routes ?? []).map(\.line)
        let sorted = list.filter { $0.route != nil }.sorted { $0.departure < $1.departure }
        return FavoriteData(
            id: f.id, title: f.widgetTitle, subtitle: f.widgetSubtitle, lines: lines,
            departures: sorted.oncePerTrip(), url: f.stationTarget.url,
            knownUntil: list.count >= request.limit ? list.map(\.departure).max() : nil)
    }

    /// Made-up departures for the gallery, placeholder and an empty home screen.
    static func sample(_ now: Date) -> FavoritesEntry {
        let m2 = LineRef(routeId: "M2", shortName: "M2", color: "#E41F18", textColor: "#FFFFFF", type: "SUBWAY")
        let t4 = LineRef(routeId: "4", shortName: "4", color: "#FFD800", textColor: "#000000", type: "TRAM")
        let b9 = LineRef(routeId: "9", shortName: "9", color: "#009EE3", textColor: "#FFFFFF", type: "BUS")
        func dep(_ line: LineRef, _ head: String, _ minutes: Double, live: Bool) -> Departure {
            let t = now.addingTimeInterval(minutes * 60)
            return Departure(tripId: "\(line.routeId)-\(minutes)", serviceDate: "", stopId: "s", headsign: head, arrival: t, departure: t,
                             arrivalDelay: nil, departureDelay: nil, realtime: live, wheelchairAccessible: false, bikesAllowed: false,
                             frontDoor: false, onRequest: false, terminates: false, route: line)
        }
        let list = [dep(m2, "Örs vezér tere", 2, live: true), dep(t4, "Móricz Zsigmond körtér", 4, live: true), dep(b9, "Bosnyák tér", 6, live: false),
                    dep(m2, "Örs vezér tere", 8, live: true), dep(t4, "Móricz Zsigmond körtér", 11, live: true), dep(b9, "Bosnyák tér", 16, live: false),
                    dep(m2, "Örs vezér tere", 14, live: true), dep(t4, "Móricz Zsigmond körtér", 18, live: false), dep(b9, "Bosnyák tér", 26, live: false)]
        let one = FavoriteData(id: "a", title: "Deák Ferenc tér", subtitle: nil, lines: [m2, t4, b9], departures: list, url: URL(string: "\(SharedDefaults.urlScheme)://")!)
        let two = FavoriteData(id: "b", title: "Blaha Lujza tér", subtitle: nil, lines: [t4, b9], departures: list.reversed(), url: one.url)
        return FavoritesEntry(date: now, favorites: [one, two], noFavorites: false)
    }
}

private extension SelectFavoriteIntent {
    var picked: [String] { [favorite, secondFavorite].compactMap { $0?.id } }
}

/// The small widget's: the same, for one favourite.
struct FavoriteProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> FavoritesEntry { FavoritesProvider.sample(Date()) }

    func snapshot(for configuration: SelectOneFavoriteIntent, in context: Context) async -> FavoritesEntry {
        if context.isPreview { return FavoritesProvider.sample(Date()) }
        let entry = await FavoritesProvider.load([configuration.favorite?.id].compactMap { $0 }, count: 1, at: Date())
        return entry.noFavorites ? FavoritesProvider.sample(Date()) : entry
    }

    func timeline(for configuration: SelectOneFavoriteIntent, in context: Context) async -> Timeline<FavoritesEntry> {
        await FavoritesProvider.timeline([configuration.favorite?.id].compactMap { $0 }, count: 1)
    }
}
