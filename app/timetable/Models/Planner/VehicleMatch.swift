//
//  VehicleMatch.swift
//  timetable
//
//  Which vehicle the phone is on (T-82; no state): the vehicles' reported positions against where the phone was at the same moments.
//  A report is about 15 s old when it gets here and a new one comes about every 12 s (measured 2026-12-23), so a moving vehicle is
//  compared with the phone's track at the report's own time, never with where the phone is now. Checked by app/parity/vehicle/run.sh.
//

import Foundation

enum VehicleMatch {
    struct PhoneFix { let time: TimeInterval; let lat: Double; let lon: Double; let accuracy: Double; /** m/s; nil: not known */ var speed: Double?; /** degrees from north; nil: not known */ var course: Double? }
    struct VehicleFix: Hashable { let time: TimeInterval; let lat: Double; let lon: Double; let bearing: Double? }
    struct Found { let id: String; /** 0 is a perfect fit; about 1 is as close as such data gets */ let cost: Double; /** between them at the newest report, m */ let metres: Double }

    /// Further than this from the phone at any report: not this one
    private static let far = 400.0
    /// The antenna may be at the other end of an articulated tram, and both positions are off by some metres
    private static let apart = 20.0
    /// Reports carry times that are off by some seconds: a fast vehicle may seem this long ahead or behind
    private static let clockS = 6.0
    /// A report from before the first of the phone's fixes is compared with where the phone must have been, this long before at most
    private static let backS = 25.0
    /// Slower than this neither heading says anything
    private static let moving = 3.0
    /// What isn't worth listing: this bad a fit, or this far off at the newest report
    private static let limit = 12.0, near = 200.0

    private struct At { let x: Double; let y: Double; let speed: Double?; let course: Double?; let unsure: Double }

    /// Where the phone was at `t`, in metres from `o` (nil: too long before its first fix)
    private static func phone(_ track: [PhoneFix], at t: TimeInterval, _ o: (lat: Double, lon: Double)) -> At? {
        func xy(_ f: PhoneFix) -> (Double, Double) { metres(f.lat, f.lon, o) }
        guard let first = track.first, let last = track.last else { return nil }
        if t < first.time || t > last.time {
            let f = t < first.time ? first : last, dt = t - f.time, (x, y) = xy(f)
            guard abs(dt) <= backS else { return nil }
            guard let v = f.speed, v < 1 || f.course != nil else { return At(x: x, y: y, speed: nil, course: nil, unsure: f.accuracy + 8 * abs(dt)) }
            let c = (f.course ?? 0) * .pi / 180
            // (it may have been braking, or turned a corner)
            return At(x: x + sin(c) * v * dt, y: y + cos(c) * v * dt, speed: v, course: f.course, unsure: f.accuracy + (1 + 0.35 * v) * abs(dt))
        }
        let i = max(1, track.firstIndex { $0.time >= t } ?? 0)
        guard track.count > 1 else { let (x, y) = xy(first); return At(x: x, y: y, speed: first.speed, course: first.course, unsure: first.accuracy) }
        let a = track[i - 1], b = track[i], (ax, ay) = xy(a), (bx, by) = xy(b), k = b.time > a.time ? (t - a.time) / (b.time - a.time) : 1
        return At(x: ax + (bx - ax) * k, y: ay + (by - ay) * k, speed: b.speed ?? a.speed, course: b.course ?? a.course, unsure: max(a.accuracy, b.accuracy))
    }

    private static func metres(_ lat: Double, _ lon: Double, _ o: (lat: Double, lon: Double)) -> (Double, Double) {
        ((lon - o.lon) * 111_195 * cos(o.lat * .pi / 180), (lat - o.lat) * 111_195)
    }

    /// The vehicles that fit the phone's track, the best first. `track` and each vehicle's reports in time order.
    static func rank(_ track: [PhoneFix], _ vehicles: [String: [VehicleFix]]) -> [Found] {
        guard let now = track.last else { return [] }
        let o = (lat: now.lat, lon: now.lon)
        return vehicles.compactMap { id, fixes -> Found? in
            var sum = 0.0, n = 0.0, metres = Double.infinity
            for f in fixes {
                guard let p = phone(track, at: f.time, o) else { continue }
                let (x, y) = Self.metres(f.lat, f.lon, o), dx = x - p.x, dy = y - p.y, d = (dx * dx + dy * dy).squareRoot()
                guard d <= far else { return nil }
                metres = d
                let wide = (apart * apart + p.unsure * p.unsure).squareRoot(), v = p.speed ?? 0
                var cost: Double
                if v >= moving, let course = p.course {
                    // Along the way a wrong clock counts for metres; across it nothing excuses them
                    let c = course * .pi / 180, along = dx * sin(c) + dy * cos(c), across = dx * cos(c) - dy * sin(c), long = wide + clockS * v
                    cost = along * along / (long * long) + across * across / (wide * wide)
                    if let b = f.bearing {
                        let off = abs((b - course + 540).truncatingRemainder(dividingBy: 360) - 180)
                        cost += min(6, off * off / (35 * 35))
                    }
                } else { cost = d * d / (wide * wide) }
                sum += cost; n += 1
            }
            guard n > 0 else { return nil }
            // (one report says less than several)
            let cost = sum / n + 0.7 / n
            return cost < limit && metres < near ? Found(id: id, cost: cost, metres: metres) : nil
        }.sorted { ($0.cost, $0.id) < ($1.cost, $1.id) }
    }

    /// The first fits, and clearly better than the next
    static func sure(_ found: [Found]) -> Bool {
        guard let a = found.first, a.cost < 2.5 else { return false }
        return found.count < 2 || found[1].cost - a.cost > 2
    }
}
