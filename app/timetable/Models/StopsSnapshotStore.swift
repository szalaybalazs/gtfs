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
    private var folded: [String] = []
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
        stations = doc.stations
        folded = doc.stations.map { Self.fold($0.name) }
        version = doc.version
    }

    private static func fold(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "hu"))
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
                                headsigns: hs, routes: lines(p[5]))
            }
            out.append(Station(stationId: id, name: name, lat: lat, lon: lon, routes: lines(s[4]), platforms: platforms))
        }
        return out.isEmpty ? nil : (version, out)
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

    /// A stop group as the snapshot has it now (its platforms and lines); nil until loaded or when unknown.
    func station(_ id: String) async -> Station? {
        await loadFromDisk()
        guard hasStations else { return nil }
        return stations.first { $0.stationId == id }
    }

    /// Every line some stop group has, in the lists' order; empty until loaded.
    func lines() async -> [LineRef] {
        await loadFromDisk()
        var byId: [String: LineRef] = [:]
        for st in stations { for r in st.routes { byId[r.routeId] = r } }
        return byId.values.sorted(by: lineOrder)
    }

    /// Stop groups matching the text (empty: all), prefix matches first then by name; nil when the API must be used.
    func search(_ text: String) async -> [Station]? {
        await loadFromDisk()
        guard hasStations else { return nil }
        let q = Self.fold(text.trimmingCharacters(in: .whitespaces))
        var hits: [(Int, Bool)] = []
        for i in stations.indices where !stations[i].routes.isEmpty {
            if q.isEmpty { hits.append((i, true)) }
            else if folded[i].hasPrefix(q) { hits.append((i, true)) }
            else if folded[i].contains(q) { hits.append((i, false)) }
        }
        let sorted = hits.sorted { a, b in
            if a.1 != b.1 { return a.1 }
            return compareText(stations[a.0].name, stations[b.0].name) == .orderedAscending
        }
        return sorted.map { stations[$0.0] }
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
