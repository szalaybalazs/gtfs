//
//  Favorites.swift
//  timetable
//
//  Favourites and Home's tabs in UserDefaults, same JSON shape as the web app (shared/src/favorites.ts; keep them in step).
//

import Foundation
import Observation
import SwiftUI
import WidgetKit

/// A route as the web stores it in favourites.
struct FavRoute: Codable, Hashable {
    var routeId: String
    var shortName: String?
    var color: String?
    var textColor: String?
    var type: String?

    init(_ line: LineRef) {
        routeId = line.routeId; shortName = line.shortName; color = line.color; textColor = line.textColor; type = line.type
    }

    var line: LineRef { LineRef(routeId: routeId, shortName: shortName, color: color, textColor: textColor, type: type) }
}

/// One favourite; the other fields depend on `kind` (all optional here, so anything the web wrote decodes). "badges" is the
/// "Lines" card, a set of line badges (at most one per tab); "line" only what a star button offers (it goes into that card)
/// and how single lines were saved before. "station" is a whole stop group as itself (no line list):
/// it opens the plain stop group page, and its card follows the group's current platforms and lines.
struct Favorite: Codable, Hashable, Identifiable {
    enum Kind: String, Codable { case line, badges, lineStop, stop, lines, station }

    var kind: Kind
    var id: String
    var route: FavRoute?
    var routes: [FavRoute]?
    var stopId: String?
    var stationId: String?
    var stopName: String?
    var name: String?
    var headsign: String?
    var headsigns: [String]?
    var stopIds: [String]?
    var from: String?
    /// The Home tab it is on; absent or unknown means the first one
    var tab: String?

    /// The id the web derives from the content (so both apps agree on duplicates).
    static func makeId(_ f: Favorite) -> String {
        switch f.kind {
        case .line: return "line:\(f.route?.routeId ?? "")"
        case .badges: return "badges:\(f.tab ?? "")"
        case .lineStop: return "lineStop:\(f.route?.routeId ?? ""):\(f.stopId ?? "")"
        case .lines: return "lines:\((f.routes ?? []).map(\.routeId).sorted().joined(separator: ",")):\(f.from ?? f.stationId ?? "")"
        case .stop: return "stop:\(f.stopId ?? "")"
        case .station: return "station:\(f.stationId ?? "")"
        }
    }

    static func line(_ r: LineRef) -> Favorite {
        var f = Favorite(kind: .line, id: "", route: FavRoute(r)); f.id = makeId(f); return f
    }

    static func lineStop(route: LineRef, stopId: String, stationId: String, stopName: String, headsign: String?) -> Favorite {
        var f = Favorite(kind: .lineStop, id: "", route: FavRoute(route), stopId: stopId, stationId: stationId, stopName: stopName, headsign: headsign)
        f.id = makeId(f); return f
    }

    static func stop(_ p: Platform, stationId: String) -> Favorite {
        var f = Favorite(kind: .stop, id: "", routes: p.routes.map(FavRoute.init), stopId: p.stopId, stationId: stationId, name: p.name ?? p.stopId, headsigns: p.headsigns)
        f.id = makeId(f); return f
    }

    /// A whole stop group, saved as itself (web: kind "station"); its platforms and lines are kept only as a fallback.
    static func station(_ s: Station, platforms: [Platform]) -> Favorite {
        var f = Favorite(kind: .station, id: "", routes: s.routes.map(FavRoute.init), stationId: s.stationId, name: s.name, stopIds: platforms.map(\.stopId))
        f.id = makeId(f); return f
    }

    static func lines(_ routes: [LineRef], stationId: String, stopIds: [String], from: String?, name: String, headsigns: [String]) -> Favorite {
        var f = Favorite(kind: .lines, id: "", routes: routes.map(FavRoute.init), stationId: stationId, name: name, headsigns: headsigns, stopIds: stopIds, from: from)
        f.id = makeId(f); return f
    }
}

/// A tab on Home. The first one always exists and may have no name of its own ('').
struct FavoriteTab: Codable, Hashable, Identifiable {
    static let main = FavoriteTab(id: "main", name: "")
    var id: String
    var name: String
    var title: String { name.isEmpty ? tr("Home") : name }
}

@MainActor
@Observable
final class FavoritesStore {
    static let shared = FavoritesStore()
    nonisolated private static let key = "favorites-v2"

    private let defaults: UserDefaults
    /// In Home's order, all tabs together
    private(set) var favorites: [Favorite] = []
    private(set) var tabs: [FavoriteTab] = [.main]
    /// The tab Home is on
    private(set) var tab = FavoriteTab.main.id
    nonisolated private static let tabsKey = "favorite-tabs-v1"
    nonisolated private static let tabKey = "home-tab"
    /// Home is in edit mode (kept here for `TabByPlace`)
    @ObservationIgnored var editing = false
    @ObservationIgnored var pickedAt: Date {
        get { defaults.object(forKey: "home-tab-picked") as? Date ?? .distantPast }
        set { defaults.set(newValue, forKey: "home-tab-picked") }
    }

    /// Favourites live in the App Group defaults so the widgets can read them. `legacy` is where older versions
    /// kept them: copied over once, when the group has none yet.
    init(defaults: UserDefaults = SharedDefaults.suite, legacy: UserDefaults? = .standard) {
        self.defaults = defaults
        if let legacy, legacy !== defaults, defaults.string(forKey: Self.key) == nil, let old = legacy.string(forKey: Self.key) {
            defaults.set(old, forKey: Self.key)
        }
        Self.foldersToTabs(defaults)
        let saved = defaults.string(forKey: Self.tabsKey).flatMap { try? JSONDecoder().decode([FavoriteTab].self, from: Data($0.utf8)) } ?? []
        tabs = saved.isEmpty ? [.main] : saved
        favorites = Self.tidy(Self.read(from: defaults), tabs)
        let last = defaults.string(forKey: Self.tabKey)
        tab = tabs.first { $0.id == last }?.id ?? tabs[0].id
    }

    /// The folders Home had before its tabs become tabs, once.
    private static func foldersToTabs(_ defaults: UserDefaults) {
        struct Folder: Decodable { let id: String; let name: String }
        guard let data = defaults.data(forKey: "favorite-folders-v1") else { return }
        defaults.removeObject(forKey: "favorite-folders-v1")
        guard let folders = try? JSONDecoder().decode([Folder].self, from: data), !folders.isEmpty,
              defaults.string(forKey: tabsKey) == nil, let text = defaults.string(forKey: key),
              let tabs = try? encoder.encode([.main] + folders.map { FavoriteTab(id: $0.id, name: $0.name) }) else { return }
        defaults.set(String(decoding: tabs, as: UTF8.self), forKey: tabsKey)
        defaults.set(text.replacingOccurrences(of: "\"folder\":", with: "\"tab\":"), forKey: key)
    }

    /// The saved favourites, for code that is not on the main actor (the widgets).
    nonisolated static func read(from defaults: UserDefaults = SharedDefaults.suite) -> [Favorite] {
        defaults.string(forKey: key)
            .flatMap { $0.data(using: .utf8) }
            .flatMap { try? JSONDecoder().decode([Favorite].self, from: $0) } ?? []
    }

    private static func tabId(_ f: Favorite, _ tabs: [FavoriteTab]) -> String {
        tabs.contains { $0.id == f.tab } ? f.tab! : tabs[0].id
    }

    /// One Lines card per tab, with each line once: where single line favourites (how they were saved before) or a second
    /// Lines card (moved from another tab, or imported) are found, their lines join the tab's first one. Empty ones go.
    private static func tidy(_ list: [Favorite], _ tabs: [FavoriteTab]) -> [Favorite] {
        var out: [Favorite] = [], cards: [String: Int] = [:]
        for f in list {
            guard f.kind == .line || f.kind == .badges else { out.append(f); continue }
            let tab = tabId(f, tabs)
            if cards[tab] == nil {
                cards[tab] = out.count
                out.append(Favorite(kind: .badges, id: "badges:\(tab)", routes: [], tab: tab))
            }
            let i = cards[tab]!
            for r in f.kind == .line ? [f.route].compactMap({ $0 }) : f.routes ?? []
            where !out[i].routes!.contains(where: { $0.routeId == r.routeId }) { out[i].routes!.append(r) }
        }
        return out.filter { $0.kind != .badges || !$0.routes!.isEmpty }
    }

    private static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.outputFormatting = [.withoutEscapingSlashes]
        return e
    }()

    /// Applies a change and saves; animated, so rows leave, join and move gracefully rather than at once.
    private func write(animated: Bool = true, _ change: () -> Void) {
        let old = favorites
        withAnimation(animated ? .easeInOut(duration: 0.35) : nil) {
            change()
            favorites = Self.tidy(favorites, tabs)
            if !tabs.contains(where: { $0.id == tab }) { tab = tabs[0].id }
        }
        func text(_ v: some Encodable) -> String? { (try? Self.encoder.encode(v)).map { String(decoding: $0, as: UTF8.self) } }
        defaults.set(text(tabs), forKey: Self.tabsKey)
        defaults.set(tab, forKey: Self.tabKey)
        guard favorites != old else { return }
        defaults.set(text(favorites), forKey: Self.key)
        WidgetCenter.shared.reloadAllTimelines()
        WidgetCenter.shared.invalidateConfigurationRecommendations()
    }

    /// The favourites of the tab Home is on
    var shown: [Favorite] { favorites(on: tab) }
    /// The lines a tab's cards show: the ones whose alerts are that tab's (a stop counts for its card's lines, not for
    /// every line that stops there; owner, 2026-12-18)
    func alertRouteIds(on tab: String) -> [String] {
        var seen = Set<String>()
        return favorites(on: tab).flatMap { ($0.route.map { [$0] } ?? []) + ($0.routes ?? []) }.map(\.routeId).filter { seen.insert($0).inserted }
    }
    func favorites(on tab: String) -> [Favorite] { favorites.filter { Self.tabId($0, tabs) == tab } }
    /// Every line saved as a badge
    var lines: [LineRef] { favorites.filter { $0.kind == .badges }.flatMap { $0.routes ?? [] }.map(\.line) }

    /// Whether a star is on (a line is saved when any Lines card has it)
    func has(_ id: String) -> Bool {
        id.hasPrefix("line:") ? lines.contains { "line:\($0.routeId)" == id } : favorites.contains { $0.id == id }
    }

    /// Star on or off. New ones go to the tab Home is on: lines into its Lines card, the rest to the end.
    func toggle(_ f: Favorite) {
        let had = has(f.id)
        write {
            if f.kind == .line {
                if had {
                    for i in favorites.indices where favorites[i].kind == .badges { favorites[i].routes?.removeAll { $0.routeId == f.route?.routeId } }
                } else {
                    // Joins the tab's Lines card; a first one goes on top (`tidy` merges them)
                    var new = f; new.tab = tab
                    if shown.contains(where: { $0.kind == .badges }) { favorites.append(new) } else { favorites.insert(new, at: 0) }
                }
            } else if had {
                favorites.removeAll { $0.id == f.id }
            } else {
                var new = f; new.tab = tab
                favorites.append(new)
            }
        }
    }

    func remove(_ id: String) { write { favorites.removeAll { $0.id == id } } }

    /// Every favourite goes; the tabs stay (web: `clear`).
    func clear() { write { favorites = [] } }

    /// Puts a favourite before another one of its tab (nil: last).
    func move(id: String, before targetId: String?) {
        guard id != targetId, let from = favorites.firstIndex(where: { $0.id == id }) else { return }
        // The drag has already shown it there
        write(animated: false) {
            let item = favorites.remove(at: from)
            let to = targetId.flatMap { t in favorites.firstIndex { $0.id == t } } ?? favorites.count
            favorites.insert(item, at: to)
        }
    }

    /// Moves a favourite to the end of another tab (a Lines card joins the one there).
    func moveToTab(_ id: String, _ tab: String) {
        guard let i = favorites.firstIndex(where: { $0.id == id }) else { return }
        write { var f = favorites.remove(at: i); f.tab = tab; favorites.append(f) }
    }

    /// The lines of a Lines card, reordered or with some taken out (none: the card goes).
    func setLines(_ id: String, _ routes: [FavRoute]) {
        guard let i = favorites.firstIndex(where: { $0.id == id }) else { return }
        write { favorites[i].routes = routes }
    }

    // MARK: Tabs

    /// `byHand`: the user picked it, rather than `TabByPlace`, which leaves a picked tab alone for a while.
    func selectTab(_ id: String, byHand: Bool = true) {
        if byHand { pickedAt = Date() }
        write(animated: false) { tab = id }
    }

    /// Adds a tab and switches to it.
    func addTab(_ name: String) {
        let new = FavoriteTab(id: UUID().uuidString, name: name)
        pickedAt = Date()
        write { tabs.append(new); tab = new.id }
    }

    func renameTab(_ id: String, _ name: String) {
        guard let i = tabs.firstIndex(where: { $0.id == id }) else { return }
        write { tabs[i].name = name }
    }

    /// Those without a tab of their own are on the first one: pinned there before another one becomes the first.
    private func pin() { for i in favorites.indices { favorites[i].tab = Self.tabId(favorites[i], tabs) } }

    /// One place to the left (-1) or right (+1)
    func moveTab(_ id: String, by step: Int) {
        guard let i = tabs.firstIndex(where: { $0.id == id }), tabs.indices.contains(i + step) else { return }
        write { pin(); tabs.swapAt(i, i + step) }
    }

    /// Puts a tab before another one (nil: last)
    func moveTab(_ id: String, before: String?) {
        guard let i = tabs.firstIndex(where: { $0.id == id }), id != before else { return }
        write {
            pin()
            let t = tabs.remove(at: i)
            tabs.insert(t, at: before.flatMap { b in tabs.firstIndex { $0.id == b } } ?? tabs.count)
        }
    }

    /// Deletes a tab (never the last one); its favourites go to the first one left.
    func removeTab(_ id: String) {
        guard tabs.count > 1 else { return }
        write {
            pin()
            tabs.removeAll { $0.id == id }
            for i in favorites.indices where favorites[i].tab == id { favorites[i].tab = tabs[0].id }
        }
    }

    // MARK: Export and import

    /// All favourites and tabs as JSON, to move to another device or the web app.
    func exportJSON() -> String {
        struct Export: Encodable { let app = "budapestgone"; let version = 3; let tabs: [FavoriteTab]; let favorites: [Favorite] }
        guard let data = try? Self.encoder.encode(Export(tabs: tabs, favorites: favorites)) else { return "" }
        return String(decoding: data, as: UTF8.self)
    }

    /// Adds favourites (and their tabs) from exported JSON (the object above, or a bare list); ones already here are skipped.
    /// Returns how many were added, or nil if the text isn't valid.
    func importJSON(_ text: String) -> Int? {
        guard let data = text.trimmingCharacters(in: .whitespacesAndNewlines).data(using: .utf8),
              let any = try? JSONSerialization.jsonObject(with: data) else { return nil }
        let object = any as? [String: Any]
        guard let list = any as? [Any] ?? object?["favorites"] as? [Any] else { return nil }
        func decode<T: Decodable>(_ list: [Any]?) -> [T] {
            // Only objects: writing anything else as JSON raises an Objective-C exception, which `try?` doesn't catch (a crash)
            (list ?? []).compactMap { item in
                guard item is [String: Any], JSONSerialization.isValidJSONObject(item) else { return nil }
                return (try? JSONSerialization.data(withJSONObject: item)).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
            }
        }
        let valid: [Favorite] = decode(list)
        if valid.isEmpty && !list.isEmpty { return nil }
        let given: [FavoriteTab] = decode(object?["tabs"] as? [Any])
        let newTabs = given.filter { t in !tabs.contains { $0.id == t.id } }
        var known = Set(favorites.map(\.id))
        // A Lines card always goes in: its lines join the card that is here
        let added = valid.filter { $0.kind == .line || $0.kind == .badges || known.insert($0.id).inserted }
        func count() -> Int { favorites.reduce(0) { $0 + ($1.kind == .badges ? $1.routes?.count ?? 0 : 1) } }
        let before = count()
        if !added.isEmpty || !newTabs.isEmpty { write { tabs += newTabs; favorites += added } }
        return count() - before
    }
}
