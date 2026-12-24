//
//  PlannerExits.swift
//  timetable
//
//  Metro exits for the planner: the schedule's exits file (server/docs/schedule-format.md, "Exits"), decoded. Put on the
//  network by `PlannerNetwork.applyWalks`. Mirrors shared/src/planner/exits.ts (keep them in step): a metro platform is left
//  through an exit, not at its point. Without the file every stop is a point, as before.
//

import Foundation

/// An exit of a metro station. `station`: the station's place in the file, `index`: the exit's place in its station's list
struct JourneyExit: Codable, Hashable, Sendable {
    let station: Int
    let index: Int
    /// One letter A–Z, or empty; a station can use a letter twice
    let label: String
    /// Without a letter: the place BKK names it by ("Sütő utca"); nil: none
    var name: String? = nil
    let lift: Bool
    let lat: Double
    let lon: Double
    /// How a router's answer for a walk to or from it is named in `KnownWalks` (by position, to about 10 cm)
    var key: String { PlannerExits.key(lat, lon) }
}

struct PlannerExits {
    struct Link { let exit: Int; let out: Int; let into: Int }
    /// `walks`: (exit, the stops whose walk from this platform starts at that exit)
    struct Platform { let stopId: String; let links: [Link]; let walks: [(exit: Int, stops: [String])] }
    struct Station {
        let id: String
        let exits: [JourneyExit]
        let platforms: [Platform]
        /// (platform, platform, seconds there, seconds back)
        let changes: [(a: Int, b: Int, ab: Int, ba: Int)]
    }
    let stations: [Station]

    static func key(_ lat: Double, _ lon: Double) -> String { "exit:\(Int((lat * 1e6).rounded())),\(Int((lon * 1e6).rounded()))" }

    /// Nil when the file is not one this code reads
    init?(_ file: Data) {
        guard let doc = try? JSONSerialization.jsonObject(with: file) as? [String: Any], (doc["v"] as? NSNumber)?.intValue == 1,
              let rows = doc["stations"] as? [[Any]] else { return nil }
        var stations: [Station] = []
        for (n, row) in rows.enumerated() {
            guard row.count >= 6, let id = row[0] as? String, let lat = (row[1] as? NSNumber)?.doubleValue, let lon = (row[2] as? NSNumber)?.doubleValue,
                  let exitRows = row[3] as? [[Any]], let platformRows = row[4] as? [[Any]] else { return nil }
            var exits: [JourneyExit] = []
            for (i, e) in exitRows.enumerated() {
                guard e.count >= 4, let dLat = (e[0] as? NSNumber)?.doubleValue, let dLon = (e[1] as? NSNumber)?.doubleValue, let flags = (e[3] as? NSNumber)?.intValue else { return nil }
                exits.append(JourneyExit(station: n, index: i, label: e[2] as? String ?? "", name: e.count > 4 ? e[4] as? String : nil, lift: flags & 2 != 0, lat: lat + dLat / 1e6, lon: lon + dLon / 1e6))
            }
            var platforms: [Platform] = []
            for p in platformRows {
                guard p.count >= 2, let stopId = p[0] as? String, let linkRows = p[1] as? [[NSNumber]] else { return nil }
                // (a link with no way in either direction is none)
                let links = linkRows.compactMap { l -> Link? in
                    guard l.count >= 2 else { return nil }
                    let exit = l[0].intValue, out = l[1].intValue, into = l.count > 2 ? l[2].intValue : out
                    return exit >= 0 && exit < exits.count && (out >= 0 || into >= 0) ? Link(exit: exit, out: out, into: into) : nil
                }
                let walks = ((p.count > 2 ? p[2] as? [[Any]] : nil) ?? []).compactMap { w -> (exit: Int, stops: [String])? in
                    guard w.count >= 2, let exit = (w[0] as? NSNumber)?.intValue, let ids = w[1] as? [String] else { return nil }
                    return (exit, ids)
                }
                platforms.append(Platform(stopId: stopId, links: links, walks: walks))
            }
            let changes = ((row[5] as? [[NSNumber]]) ?? []).compactMap { c -> (a: Int, b: Int, ab: Int, ba: Int)? in
                c.count >= 3 ? (c[0].intValue, c[1].intValue, c[2].intValue, c.count > 3 ? c[3].intValue : c[2].intValue) : nil
            }
            stations.append(Station(id: id, exits: exits, platforms: platforms, changes: changes))
        }
        self.stations = stations
    }
}
