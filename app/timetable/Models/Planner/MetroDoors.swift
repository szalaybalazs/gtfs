//
//  MetroDoors.swift
//  timetable
//
//  Which carriage and door of a metro train stops at the way out, or at the way to the next line (T-93): the `doors` of the schedule's
//  exits file (server/docs/schedule-format.md, "Doors"). Mirrors shared/src/planner/metroDoors.ts (keep them in step).
//

import Foundation

struct MetroDoors {
    /// Counted from the front of the train as it goes
    struct Spot: Hashable, Sendable { let car: Int; let door: Int; /** where it leads, when a station has several ways out */ let place: String? }
    struct Plan: Hashable, Sendable {
        let cars: Int
        let doors: Int
        let spots: [Spot]
        /// Standing on the platform and facing the train, its front is on the right
        let frontRight: Bool
    }
    private struct Way { let car: Int; let door: Int; /** "": out */ let line: String; let place: String? }
    private struct Platform { let cars: Int; let right: Bool; let ways: [Way] }
    private let perCar: Int
    private let platforms: [String: Platform]

    /// Nil when the file has none
    init?(_ file: Data) {
        guard let doc = try? JSONSerialization.jsonObject(with: file) as? [String: Any], (doc["v"] as? NSNumber)?.intValue == 1,
              let doors = doc["doors"] as? [Any], doors.count >= 2, let perCar = (doors[0] as? NSNumber)?.intValue, let rows = doors[1] as? [[Any]] else { return nil }
        self.perCar = perCar
        var platforms: [String: Platform] = [:]
        for r in rows {
            guard r.count >= 4, let id = r[0] as? String, let cars = (r[1] as? NSNumber)?.intValue, let right = (r[2] as? NSNumber)?.intValue, let ways = r[3] as? [[Any]] else { return nil }
            platforms[id] = Platform(cars: cars, right: right == 1, ways: ways.compactMap { w in
                guard w.count >= 3, let car = (w[0] as? NSNumber)?.intValue, let door = (w[1] as? NSNumber)?.intValue, let line = w[2] as? String else { return nil }
                return Way(car: car, door: door, line: line, place: w.count > 3 ? w[3] as? String : nil)
            })
        }
        self.platforms = platforms
    }

    /// Where to stand on a metro train from one platform to another, getting off to change to the line `next` (nil: to go out). Nil: not known
    func plan(from: String, to: String, next: String?) -> Plan? {
        guard from != to, let a = platforms[from], let b = platforms[to] else { return nil }
        let wanted = next.map { ["4", "6"].contains($0) ? "4-6" : $0 }
        let change = wanted.map { w in w.isEmpty ? [] : b.ways.filter { $0.line == w } } ?? []
        // (at Nyugati the way to the trams is a way out too, of the other end)
        let list = !change.isEmpty ? change : wanted?.hasPrefix("M") == true ? [] : b.ways.filter { $0.line.isEmpty || $0.line == "4-6" }
        guard !list.isEmpty else { return nil }
        let several = Set(list.map { "\($0.line)|\($0.place ?? "")" }).count > 1
        return Plan(cars: b.cars, doors: perCar, spots: list.map { Spot(car: $0.car, door: $0.door, place: several ? ($0.line.isEmpty ? $0.place : $0.line) : nil) }, frontRight: a.right)
    }
}
