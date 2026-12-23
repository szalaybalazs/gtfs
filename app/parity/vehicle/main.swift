//
//  VehicleMatch tried on recorded positions of real vehicles: a phone is put on each one that moves, with GPS noise, somewhere along
//  the vehicle and with a clock that is some seconds off, and has to find it among all the others. usage: vehicle <folder> (see run.sh)
//

import Foundation

var seed: UInt64 = 20261223
func rand() -> Double { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Double(seed >> 33) / Double(1 << 31) }
func gauss() -> Double { (-2 * log(max(1e-9, rand()))).squareRoot() * cos(2 * .pi * rand()) }

struct Poll { let at: TimeInterval; let fixes: [String: VehicleMatch.VehicleFix] }
let folder = CommandLine.arguments[1]
let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
var name: [String: String] = [:]
let polls: [Poll] = try FileManager.default.contentsOfDirectory(atPath: folder).filter { $0.hasSuffix(".json") }.compactMap { f in
    let path = folder + "/" + f, at = (try FileManager.default.attributesOfItem(atPath: path)[.modificationDate] as! Date).timeIntervalSince1970
    guard let doc = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: path))) as? [String: Any],
          let list = (doc["data"] as? [String: Any])?["vehiclePositions"] as? [Any] else { return nil }
    var out: [String: VehicleMatch.VehicleFix] = [:]
    for case let v as [String: Any] in list {
        // (as in the app: only those on a trip)
        guard let trip = v["trip"] as? [String: Any], let t = (v["timestamp"] as? String).flatMap(iso.date), let id = v["id"] as? String else { continue }
        name[id] = "\((trip["route"] as? [String: Any])?["shortName"] ?? "?") \(trip["headsign"] ?? "?")"
        out[id] = .init(time: t.timeIntervalSince1970, lat: v["latitude"] as! Double, lon: v["longitude"] as! Double, bearing: v["bearing"] as? Double)
    }
    return Poll(at: at, fixes: out)
}.sorted { $0.at < $1.at }
func reports(until t: TimeInterval) -> [String: [VehicleMatch.VehicleFix]] {
    var out: [String: [VehicleMatch.VehicleFix]] = [:]
    for p in polls where p.at <= t { for (id, f) in p.fixes where out[id]?.last?.time ?? 0 < f.time { out[id, default: []].append(f) } }
    return out
}
let all = reports(until: .infinity), opened = polls[0].at + 1
let M = 111_195.0
/// Where a vehicle was, between its reports
func place(_ f: [VehicleMatch.VehicleFix], _ t: TimeInterval) -> (Double, Double) {
    guard let i = f.firstIndex(where: { $0.time >= t }) else { return (f.last!.lat, f.last!.lon) }
    if i == 0 { return (f[0].lat, f[0].lon) }
    let k = (t - f[i - 1].time) / (f[i].time - f[i - 1].time)
    return (f[i - 1].lat + (f[i].lat - f[i - 1].lat) * k, f[i - 1].lon + (f[i].lon - f[i - 1].lon) * k)
}
var tried = 0, first: [Int: Int] = [:], second: [Int: Int] = [:], sure: [Int: Int] = [:], wrong: [Int: Int] = [:], missed: [String] = []
for (id, f) in all.sorted(by: { $0.key < $1.key }) where f.count >= 4 {
    let (a, b) = (f.first!, f.last!)
    guard abs(a.lat - b.lat) + abs(a.lon - b.lon) * 0.68 > 150 / M else { continue }
    for _ in 0..<3 {
        tried += 1
        let clock = (rand() - 0.5) * 12, seat = (rand() - 0.5) * 30
        var track: [VehicleMatch.PhoneFix] = [], ex = gauss() * 8, ey = gauss() * 8
        for s in 0...40 {
            let t = opened + Double(s), p = place(f, t + clock), q = place(f, t + clock - 3)
            let vx = (p.1 - q.1) * M * 0.675 / 3, vy = (p.0 - q.0) * M / 3, v = (vx * vx + vy * vy).squareRoot(), course = (atan2(vx, vy) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360)
            (ex, ey) = (ex * 0.9 + gauss() * 3.5, ey * 0.9 + gauss() * 3.5)
            let (sx, sy) = v > 0.5 ? (vx / v * seat, vy / v * seat) : (0, 0)
            track.append(.init(time: t, lat: p.0 + (ey + sy) / M, lon: p.1 + (ex + sx) / M / 0.675, accuracy: 10, speed: max(0, v + gauss() * 0.4), course: v > 1 ? course + gauss() * 8 : nil))
            guard [2, 10, 30, 40].contains(s) else { continue }
            let found = VehicleMatch.rank(track, reports(until: t)), at = found.firstIndex { $0.id == id }
            if at == 0 { first[s, default: 0] += 1 }
            if let at, at < 2 { second[s, default: 0] += 1 } else if s == 30 { missed.append("\(name[id]!) (\(at.map { "\($0 + 1)." } ?? "not listed"); first: \(found.first.map { name[$0.id]! } ?? "none"))") }
            if VehicleMatch.sure(found) { sure[s, default: 0] += 1; if at != 0 { wrong[s, default: 0] += 1 } }
        }
    }
}
func pc(_ n: Int?) -> String { String(format: "%.0f%%", 100 * Double(n ?? 0) / Double(max(1, tried))) }
print("\(all.count) vehicles on a trip, \(tried) phones on those that move")
for s in [2, 10, 30, 40] { print("after \(s) s: first \(pc(first[s])), first or second \(pc(second[s])); sure \(pc(sure[s])), of them wrong \(wrong[s] ?? 0)") }
for m in missed.prefix(12) { print("  \(m)") }
exit(Double(second[30] ?? 0) >= 0.9 * Double(tried) ? 0 : 1)
