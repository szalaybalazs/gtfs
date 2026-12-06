//
//  Favorites.swift
//  timetable
//
//  Favourites in UserDefaults, same JSON shape as the web app (web/src/lib/favorites.ts, key "favorites-v2").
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

/// One favourite. `kind` is "line", "lineStop", "stop", "lines" or "station"; the other fields depend on it
/// (all optional here, so anything the web wrote decodes). "station" is a whole stop group as itself (no line list):
/// it opens the plain stop group page, and its card follows the group's current platforms and lines.
struct Favorite: Codable, Hashable, Identifiable {
    enum Kind: String, Codable { case line, lineStop, stop, lines, station }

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
    /// The folder it is filed in on Home (`FavoriteFolder.id`); nil: top level. iOS only so far; the web ignores it.
    var folder: String?

    /// The id the web derives from the content (so both apps agree on duplicates).
    static func makeId(_ f: Favorite) -> String {
        switch f.kind {
        case .line: return "line:\(f.route?.routeId ?? "")"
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

/// A named group of favourites on Home. Kept apart from the favourites (key "favorite-folders-v1") so "favorites-v2"
/// stays the list the web and the widgets read.
struct FavoriteFolder: Codable, Hashable, Identifiable {
    var id: String
    var name: String
    var collapsed = false
}

@MainActor
@Observable
final class FavoritesStore {
    static let shared = FavoritesStore()
    nonisolated private static let key = "favorites-v2"

    private let defaults: UserDefaults
    private(set) var favorites: [Favorite]
    /// In their order on Home
    private(set) var folders: [FavoriteFolder]
    nonisolated private static let foldersKey = "favorite-folders-v1"

    /// Favourites live in the App Group defaults so the widgets can read them. `legacy` is where older versions
    /// kept them: copied over once, when the group has none yet.
    init(defaults: UserDefaults = SharedDefaults.suite, legacy: UserDefaults? = .standard) {
        self.defaults = defaults
        if let legacy, legacy !== defaults, defaults.string(forKey: Self.key) == nil, let old = legacy.string(forKey: Self.key) {
            defaults.set(old, forKey: Self.key)
        }
        favorites = Self.read(from: defaults)
        folders = defaults.data(forKey: Self.foldersKey).flatMap { try? JSONDecoder().decode([FavoriteFolder].self, from: $0) } ?? []
        // A folder that is gone (never expected): its favourites go back to the top level
        let known = Set(folders.map(\.id))
        for i in favorites.indices where favorites[i].folder.map({ !known.contains($0) }) == true { favorites[i].folder = nil }
    }

    /// The saved favourites, for code that is not on the main actor (the widgets).
    nonisolated static func read(from defaults: UserDefaults = SharedDefaults.suite) -> [Favorite] {
        defaults.string(forKey: key)
            .flatMap { $0.data(using: .utf8) }
            .flatMap { try? JSONDecoder().decode([Favorite].self, from: $0) } ?? []
    }

    private func save() {
        if let data = try? Self.encoder.encode(favorites), let text = String(data: data, encoding: .utf8) {
            defaults.set(text, forKey: Self.key)
        }
        WidgetCenter.shared.reloadAllTimelines()
        WidgetCenter.shared.invalidateConfigurationRecommendations()
    }

    private static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.outputFormatting = [.withoutEscapingSlashes]
        return e
    }()

    func has(_ id: String) -> Bool { favorites.contains { $0.id == id } }

    func toggle(_ f: Favorite) {
        // Animated, so a row leaves (and joins) the list gracefully rather than at once
        withAnimation(.easeInOut(duration: 0.35)) {
            if has(f.id) { favorites.removeAll { $0.id == f.id } } else { favorites.append(f) }
        }
        save()
    }

    /// Drag-to-reorder: the order here is the order on Home and in a widget's favourite picker.
    func move(from source: IndexSet, to destination: Int) {
        favorites.move(fromOffsets: source, toOffset: destination)
        save()
    }

    /// Drag-and-drop: move the favourite with `id` to just before the one with `targetId` (or to the end when nil).
    func move(id: String, before targetId: String?) {
        guard id != targetId, let from = favorites.firstIndex(where: { $0.id == id }) else { return }
        let item = favorites.remove(at: from)
        if let targetId, let to = favorites.firstIndex(where: { $0.id == targetId }) {
            favorites.insert(item, at: to)
        } else {
            favorites.append(item)
        }
        save()
    }

    /// Files a favourite in a folder (nil: the top level), at the end of it.
    func setFolder(_ id: String, _ folder: String?) {
        guard let i = favorites.firstIndex(where: { $0.id == id }), favorites[i].folder != folder else { return }
        withAnimation(.easeInOut(duration: 0.35)) {
            var f = favorites.remove(at: i); f.folder = folder; favorites.append(f)
        }
        save()
    }

    /// Drag-and-drop across groups: takes the target's folder, then the place just before it.
    func move(id: String, into folder: String?, before targetId: String?) {
        guard let i = favorites.firstIndex(where: { $0.id == id }) else { return }
        favorites[i].folder = folder
        move(id: id, before: targetId)
    }

    @discardableResult
    func addFolder(_ name: String) -> FavoriteFolder {
        let f = FavoriteFolder(id: UUID().uuidString, name: name)
        withAnimation(.easeInOut(duration: 0.35)) { folders.append(f) }
        saveFolders()
        return f
    }

    func renameFolder(_ id: String, _ name: String) {
        guard let i = folders.firstIndex(where: { $0.id == id }) else { return }
        folders[i].name = name
        saveFolders()
    }

    func toggleCollapsed(_ id: String) {
        guard let i = folders.firstIndex(where: { $0.id == id }) else { return }
        withAnimation(.easeInOut(duration: 0.25)) { folders[i].collapsed.toggle() }
        saveFolders()
    }

    /// One place up (-1) or down (+1)
    func moveFolder(_ id: String, by step: Int) {
        guard let i = folders.firstIndex(where: { $0.id == id }), folders.indices.contains(i + step) else { return }
        withAnimation(.easeInOut(duration: 0.35)) { folders.swapAt(i, i + step) }
        saveFolders()
    }

    /// The folder goes; its favourites stay, at the top level.
    func deleteFolder(_ id: String) {
        withAnimation(.easeInOut(duration: 0.35)) {
            for i in favorites.indices where favorites[i].folder == id { favorites[i].folder = nil }
            folders.removeAll { $0.id == id }
        }
        saveFolders()
        save()
    }

    private func saveFolders() {
        if let data = try? JSONEncoder().encode(folders) { defaults.set(data, forKey: Self.foldersKey) }
    }

    func remove(at offsets: IndexSet) {
        withAnimation(.easeInOut(duration: 0.35)) { favorites.remove(atOffsets: offsets) }
        save()
    }

    func ofKind(_ kind: Favorite.Kind) -> [Favorite] { favorites.filter { $0.kind == kind } }

    /// All favourites as JSON, to move to another device or the web app.
    func exportJSON() -> String {
        struct Export: Encodable { let app = "budapestgone"; let version = 2; let favorites: [Favorite]; let folders: [FavoriteFolder] }
        guard let data = try? Self.encoder.encode(Export(favorites: favorites, folders: folders)) else { return "" }
        return String(data: data, encoding: .utf8) ?? ""
    }

    /// Adds favourites from exported JSON (the object above, or a bare list); ones already here are skipped.
    /// Returns how many were added, or nil if the text isn't valid.
    func importJSON(_ text: String) -> Int? {
        guard let data = text.trimmingCharacters(in: .whitespacesAndNewlines).data(using: .utf8),
              let any = try? JSONSerialization.jsonObject(with: data) else { return nil }
        let list: [Any]
        if let array = any as? [Any] { list = array }
        else if let object = any as? [String: Any], let array = object["favorites"] as? [Any] { list = array }
        else { return nil }
        var valid: [Favorite] = []
        for item in list {
            guard let d = try? JSONSerialization.data(withJSONObject: item), let f = try? JSONDecoder().decode(Favorite.self, from: d) else { continue }
            valid.append(f)
        }
        if valid.isEmpty && !list.isEmpty { return nil }
        // Folders (iOS exports): ones not here yet are added; favourites filed in an unknown folder go to the top level
        if let object = any as? [String: Any], let raw = object["folders"],
           let d = try? JSONSerialization.data(withJSONObject: raw), let incoming = try? JSONDecoder().decode([FavoriteFolder].self, from: d) {
            var ids = Set(folders.map(\.id))
            let new = incoming.filter { ids.insert($0.id).inserted }
            if !new.isEmpty { folders += new; saveFolders() }
        }
        let folderIds = Set(folders.map(\.id))
        for i in valid.indices where valid[i].folder.map({ !folderIds.contains($0) }) == true { valid[i].folder = nil }
        var known = Set(favorites.map(\.id))
        let added = valid.filter { known.insert($0.id).inserted }
        if !added.isEmpty { favorites += added; save() }
        return added.count
    }
}
