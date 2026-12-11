//
//  TabByPlace.swift
//  timetable
//
//  "Switch Home tabs by place" (a setting, off by default): as the app opens or comes back to the front, Home goes to the tab
//  with the saved stop nearest to you. The same rule as shared/src/tabByPlace.ts (keep them in step).
//  - Only stops within 1 km count; with none, Home stays where it was.
//  - A tab you picked yourself stays for half an hour.
//  - The position must come within 15 s of opening, so the tab never changes under you later.
//

import CoreLocation

@MainActor
enum TabByPlace {
    static let key = "home-tab-by-place"
    private static let near = 1000.0
    private static let keep: TimeInterval = 30 * 60
    private static let wait: TimeInterval = 15

    /// The app has been in the background since it was last opened (pulling down Notification Centre isn't leaving it)
    static var left = false

    /// Call when the app opens or comes to the front.
    static func open() async {
        left = false
        let store = FavoritesStore.shared, opened = Date()
        guard UserDefaults.standard.bool(forKey: key), store.tabs.count > 1, let here = await LocationManager.shared.currentLocation() else { return }
        var at: [String: CLLocationCoordinate2D] = [:]
        for id in Set(store.favorites.flatMap(placeIds)) {
            if let s = await StopsSnapshotStore.shared.station(id) { at[id] = CLLocationCoordinate2D(latitude: s.lat, longitude: s.lon) }
        }
        guard !store.editing, Date().timeIntervalSince(opened) < wait, Date().timeIntervalSince(store.pickedAt) > keep,
              let tab = nearest(store, here, at), tab != store.tab else { return }
        store.selectTab(tab, byHand: false)
    }

    /// Where a favourite is: its stop group, or one of its stops if the group got another id since (it is the lowest stop id)
    private static func placeIds(_ f: Favorite) -> [String] {
        f.kind == .badges ? [] : [f.stationId, f.stopId].compactMap { $0 } + (f.stopIds ?? [])
    }

    /// The tab with the saved stop nearest to you, nil when none is near. Equally near (the same stop on two tabs): the one shown.
    private static func nearest(_ store: FavoritesStore, _ here: CLLocationCoordinate2D, _ at: [String: CLLocationCoordinate2D]) -> String? {
        var best: String?, shortest = near
        for tab in store.tabs.filter({ $0.id == store.tab }) + store.tabs.filter({ $0.id != store.tab }) {
            for f in store.favorites(on: tab.id) where f.kind != .badges {
                guard let p = placeIds(f).lazy.compactMap({ at[$0] }).first else { continue }
                let d = Geo.distance(here, p)
                if d < shortest || (d == shortest && best == nil) { (best, shortest) = (tab.id, d) }
            }
        }
        return best
    }
}
