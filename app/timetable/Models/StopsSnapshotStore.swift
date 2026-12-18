//
//  StopsSnapshotStore.swift
//  timetable
//
//  A local copy of every stop group (names, positions, platforms, line indexes), so nearby stops and
//  search need no round trip. The file is part of the offline schedule (schedule/stations/<hash>.br, built at
//  import): ScheduleStore downloads and stores it with the rest and installs it here.
//

import Foundation
import CoreLocation

actor StopsSnapshotStore {
    static let shared = StopsSnapshotStore()

    private(set) var version: String?
    private(set) var hasRoutes = false
    private var stations: [Station] = []
    /// Each station's name as the search compares it (same order as `stations`)
    private var searchNames: [Search.Text] = []
    /// Station id and each member stop id -> index in `stations`.
    private var byId: [String: Int] = [:]
    private var loaded = false

    /// True once a snapshot is in memory.
    /// Ready for station lists only when the lines came with it.
    var isReady: Bool { !stations.isEmpty }
    var hasStations: Bool { isReady && hasRoutes }

    /// Installs a stored or downloaded snapshot (`key`: its content key; the same key is not parsed twice).
    /// False when the file can't be read (the caller downloads it again).
    @discardableResult
    func install(_ data: Data, key: String) -> Bool {
        loaded = true
        if key == version { return true }
        guard let doc = Self.parse(data, version: key) else { return false }
        install(doc)
        hasRoutes = doc.stations.contains { !$0.routes.isEmpty }
        return true
    }

    private func install(_ doc: (version: String, stations: [Station])) {
        // By name once here, so a search only filters (sorting thousands per keystroke stuttered)
        stations = doc.stations.sorted { compareText($0.name, $1.name) == .orderedAscending }
        searchNames = stations.map { Search.Text($0.name) }
        byId = [:]
        for (i, st) in stations.enumerated() { for p in st.platforms { byId[p.stopId] = i } }
        for (i, st) in stations.enumerated() { byId[st.stationId] = i }
        version = doc.version
    }

    /// The copy the offline schedule stored, read once (before ScheduleStore has loaded it).
    private func loadFromDisk() async {
        guard !loaded else { return }
        loaded = true
        if let stored = ScheduleStore.storedStations() { install(stored.data, key: stored.key) }
    }

    /// Nil when the file is not what we expect (corrupt, other format version).
    private static func parse(_ data: Data, version: String) -> (version: String, stations: [Station])? {
        guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              (root["v"] as? Int) == 3,
              let rawRoutes = root["routes"] as? [[Any]],
              let heads = root["headsigns"] as? [String],
              let rawStations = root["stations"] as? [[Any]] else { return nil }
        let routes: [LineRef] = rawRoutes.map { r in
            LineRef(routeId: r.first as? String ?? "", shortName: r.count > 1 ? r[1] as? String : nil,
                    color: r.count > 2 ? r[2] as? String : nil, textColor: r.count > 3 ? r[3] as? String : nil,
                    type: r.count > 4 ? r[4] as? String : nil)
        }
        func lines(_ any: Any?) -> [LineRef] {
            (any as? [Int] ?? []).compactMap { $0 >= 0 && $0 < routes.count ? routes[$0] : nil }
        }
        var out: [Station] = []
        out.reserveCapacity(rawStations.count)
        for s in rawStations {
            guard s.count >= 6, let id = s[0] as? String, let name = s[1] as? String,
                  let lat = (s[2] as? NSNumber)?.doubleValue, let lon = (s[3] as? NSNumber)?.doubleValue,
                  let stops = s[5] as? [[Any]] else { continue }
            let platforms = stops.compactMap { p -> Platform? in
                guard p.count >= 6, let sid = p[0] as? String,
                      let dla = (p[2] as? NSNumber)?.doubleValue, let dlo = (p[3] as? NSNumber)?.doubleValue else { return nil }
                let hs = (p[4] as? [Int] ?? []).compactMap { $0 >= 0 && $0 < heads.count ? heads[$0] : nil }
                return Platform(stopId: sid, name: name, code: p[1] as? String, lat: lat + dla / 1e5, lon: lon + dlo / 1e5,
                                headsigns: hs, routes: lines(p[5]), feedName: p.count > 6 ? p[6] as? String : nil)
            }
            out.append(Station(stationId: id, name: name, lat: lat, lon: lon, routes: lines(s[4]), platforms: platforms))
        }
        return out.isEmpty ? nil : (version, out)
    }

    /// Every platform with its position, for the journey planner.
    func plannerStops() async -> [PlannerStop] {
        await loadFromDisk()
        return stations.flatMap { st in
            st.platforms.compactMap { p in
                guard let lat = p.lat, let lon = p.lon else { return nil }
                return PlannerStop(stopId: p.stopId, station: st.stationId, name: p.name ?? st.name, lat: lat, lon: lon)
            }
        }
    }

    private var places: (version: String?, map: [String: StopPlace])?

    /// Every stop's name, station and position, for the line and trip pages built from the schedule.
    func stopPlaces() async -> [String: StopPlace] {
        await loadFromDisk()
        if let places, places.version == version { return places.map }
        var map: [String: StopPlace] = [:]
        for st in stations {
            for p in st.platforms { map[p.stopId] = StopPlace(name: p.feedName ?? p.name ?? st.name, stationId: st.stationId, lat: p.lat ?? st.lat, lon: p.lon ?? st.lon) }
        }
        places = (version, map)
        return map
    }

    private var names: (version: String?, map: [String: String])?
    /// Each stop's name (its stop group's), for the offline schedule's live-only trips; empty until a snapshot is loaded.
    func stopNames() async -> [String: String] {
        await loadFromDisk()
        if let names, names.version == version { return names.map }
        var map: [String: String] = [:]
        for st in stations { for p in st.platforms { map[p.stopId] = p.name ?? st.name } }
        names = (version, map)
        return map
    }

    /// A stop group as the snapshot has it now (its platforms and lines), by its id or a member stop's (as the API
    /// accepts); nil until loaded or when unknown.
    func station(_ id: String) async -> Station? {
        await loadFromDisk()
        guard hasStations else { return nil }
        return byId[id].map { stations[$0] }
    }


    /// Stop groups matching the text, best first: the text match plus how often you open them, then by name (web:
    /// `searchStations`). Empty text: all, by name. Nil when the API must be used.
    func search(_ text: String) async -> [Station]? {
        await loadFromDisk()
        guard hasStations else { return nil }
        let q = Search.Text(text)
        if q.isEmpty { return stations.filter { !$0.routes.isEmpty } }
        let boosts = Usage.boosts("station")
        var found: [(index: Int, total: Double)] = []
        for i in stations.indices where !stations[i].routes.isEmpty {
            let match = Search.score(q, searchNames[i])
            if match > 0 { found.append((i, Double(match) + (boosts[stations[i].stationId] ?? 0))) }
        }
        found.sort { $0.total != $1.total ? $0.total > $1.total : $0.index < $1.index }
        return found.map { stations[$0.index] }
    }

    /// Stop groups whose position is within `radius` metres, nearest first; nil when the API must be used.
    func nearby(_ here: CLLocationCoordinate2D, radius: Double) async -> [(station: Station, distance: Double)]? {
        await loadFromDisk()
        guard hasStations else { return nil }
        let origin = CLLocation(latitude: here.latitude, longitude: here.longitude)
        return stations.compactMap { st in
            guard !st.routes.isEmpty else { return nil }
            let d = origin.distance(from: CLLocation(latitude: st.lat, longitude: st.lon))
            return d <= radius ? (st, d) : nil
        }.sorted { $0.distance < $1.distance }
    }

    /// Platforms within `radius` metres of a point, nil while no snapshot is available (callers fall back to the API).
    func spots(near here: CLLocationCoordinate2D, radius: Double) async -> [AimSpot]? {
        await loadFromDisk()
        guard hasStations else { return nil }
        var out: [AimSpot] = []
        for st in stations where Geo.distance(here, CLLocationCoordinate2D(latitude: st.lat, longitude: st.lon)) <= radius + 400 {
            for p in st.platforms where !p.routes.isEmpty {
                guard let la = p.lat, let lo = p.lon, Geo.distance(here, CLLocationCoordinate2D(latitude: la, longitude: lo)) <= radius else { continue }
                out.append(AimSpot(stopId: p.stopId, name: p.name ?? st.name, lat: la, lon: lo))
            }
        }
        return out
    }
}
