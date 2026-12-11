//
//  PlannerNetwork.swift
//  timetable
//
//  What the journey planner searches: the offline schedule plus stop positions from the stops snapshot. Mirrors
//  shared/src/planner/network.ts and bounds.ts (keep them in step; design and measurements: shared/docs/planner.md).
//

import Foundation

/// A stop as the stops snapshot has it.
struct PlannerStop: Sendable { let stopId: String; let station: String; let name: String; let lat: Double; let lon: Double }

/// A pattern's trips that never overtake each other, sorted by time.
final class PlannerLine {
    let route: ScheduleRoute
    let pattern: Int
    let stops: [Int32]
    /// pickup*4 + dropoff per position
    let flags: [UInt8]
    let n: Int
    /// Per trip: start in seconds from the query day's midnight, its index in the route's trips, its service day (-1, 0, 1)
    let start: [Int]
    let trip: [Int]
    let day: [Int]
    /// Per trip: arrival / departure offsets per position (the route's profile arrays)
    let arr: [[Int32]]
    let dep: [[Int32]]

    init(route: ScheduleRoute, pattern: Int, start: [Int], trip: [Int], day: [Int]) {
        self.route = route
        self.pattern = pattern
        stops = route.patterns[pattern].stops
        flags = route.patterns[pattern].flags
        n = start.count
        self.start = start
        self.trip = trip
        self.day = day
        arr = trip.map { route.arr[Int(route.tripProfile[$0])] }
        dep = trip.map { route.dep[Int(route.tripProfile[$0])] }
    }

    /// First trip leaving position `i` at or after `t` (-1: none)
    func earliest(_ i: Int, _ t: Int) -> Int {
        var lo = 0, hi = n
        while lo < hi {
            let mid = (lo + hi) >> 1
            if start[mid] + Int(dep[mid][i]) >= t { hi = mid } else { lo = mid + 1 }
        }
        return lo < n ? lo : -1
    }

    /// Last trip arriving at position `i` at or before `t` (-1: none)
    func latest(_ i: Int, _ t: Int) -> Int {
        var lo = 0, hi = n
        while lo < hi {
            let mid = (lo + hi) >> 1
            if start[mid] + Int(arr[mid][i]) <= t { lo = mid + 1 } else { hi = mid }
        }
        return lo - 1
    }
}

final class PlannerTimetable {
    let day: Int
    /// Where the day before, this day and the next one start, in seconds from this day's start (an hour off a whole day when the clocks change)
    let starts: [Int]
    let lines: [PlannerLine]
    /// Lines through a stop: stop s has the entries slOff[s] ..< slOff[s + 1] of (slLine, slPos)
    let slOff: [Int32]
    let slLine: [Int32]
    let slPos: [Int32]

    init(day: Int, starts: [Int], lines: [PlannerLine], stopCount n: Int) {
        self.day = day
        self.starts = starts
        self.lines = lines
        var off = [Int32](repeating: 0, count: n + 1)
        for l in lines { for s in l.stops where s < n { off[Int(s) + 1] += 1 } }
        for s in 0..<n { off[s + 1] += off[s] }
        var fill = off
        var line = [Int32](repeating: 0, count: Int(off[n])), pos = line
        for (l, x) in lines.enumerated() {
            for (i, s) in x.stops.enumerated() where s < n {
                let j = Int(fill[Int(s)])
                fill[Int(s)] += 1
                line[j] = Int32(l)
                pos[j] = Int32(i)
            }
        }
        slOff = off; slLine = line; slPos = pos
    }
}

/// Realtime for the planner: whole trips shifted by their latest delay, or cancelled (planner.md, "Realtime").
struct PlannerDelays {
    enum Shift { case cancelled, by(Int) }
    private var delays: [String: (seq: Int, delay: Int)] = [:]
    private var cancelled: [String: [String?]] = [:]
    /// The only routes looked up (others keep their trip ids undecoded)
    let routes: Set<String>

    init(_ rt: ScheduleRealtime, routes: Set<String>) {
        cancelled = rt.cancelled
        self.routes = routes.union(rt.updates.compactMap(\.trip.routeId))
        for u in rt.updates {
            guard let delay = u.departureDelay ?? u.arrivalDelay else { continue }
            let key = "\(u.trip.tripId)|\((u.trip.startDate ?? "").replacingOccurrences(of: "-", with: ""))"
            if let old = delays[key], (u.seq ?? 0) < old.seq { continue }
            delays[key] = (u.seq ?? 0, delay)
        }
    }

    func knows(_ tripId: String, _ ymd: String) -> Bool { delays["\(tripId)|\(ymd)"] != nil || delays["\(tripId)|"] != nil }

    func shift(_ tripId: String, _ ymd: String) -> Shift {
        if let dates = cancelled[tripId], dates.contains(where: { $0 == nil || $0!.replacingOccurrences(of: "-", with: "") == ymd }) { return .cancelled }
        return .by((delays["\(tripId)|\(ymd)"] ?? delays["\(tripId)|"])?.delay ?? 0)
    }
}

final class PlannerNetwork {
    static let footpathMax = 400.0
    static let unreachable: Int32 = 0x3fffffff
    private static let metresPerDegree = 111_195.0
    private static let cellLat = 0.005, cellLon = 0.0075

    struct Graph { let off: [Int32]; let to: [Int32]; let w: [Int32] }

    let data: ScheduleData
    let n: Int
    let lat: [Double]
    let lon: [Double]
    let name: [String]
    /// Stop group number (same number = same station)
    let station: [Int]
    /// Straight-line footpaths (metres) between nearby stops: stop s has fpOff[s] ..< fpOff[s + 1]
    private(set) var fpOff: [Int32] = []
    private(set) var fpTo: [Int32] = []
    private(set) var fpDist: [Float] = []
    /// Walking metres from OpenStreetMap (the schedule's walks file, `applyWalks`): 0 = not known (straight line x detour), -1 = no walk
    private(set) var fpWalk: [Float] = []
    private var grid: [Int: [Int]] = [:]
    private var days: [PlannerTimetable] = []
    private var graph: Graph?
    var workspace: PlannerWorkspace?

    init(data: ScheduleData, stops: [PlannerStop]) {
        self.data = data
        let n = data.stops.count
        self.n = n
        var lat = [Double](repeating: .nan, count: n), lon = lat
        var name = [String](repeating: "", count: n)
        var station = [Int](repeating: -1, count: n)
        var numbers: [String: Int] = [:]
        for s in stops {
            guard let i = data.stopNumber[s.stopId].map(Int.init) else { continue }
            lat[i] = s.lat; lon[i] = s.lon; name[i] = s.name
            let g = numbers[s.station] ?? numbers.count
            numbers[s.station] = g
            station[i] = g
        }
        var usable = [Bool](repeating: false, count: n)
        for r in data.routes { for p in r.patterns { for s in p.stops where s < n && !lat[Int(s)].isNaN { usable[Int(s)] = true } } }
        for s in 0..<n where usable[s] {
            if station[s] < 0 { station[s] = numbers.count + s }
            grid[Self.cell(lat[s], lon[s]), default: []].append(s)
        }
        self.lat = lat; self.lon = lon; self.name = name; self.station = station
        fpOff.reserveCapacity(n + 1)
        for s in 0..<n {
            fpOff.append(Int32(fpTo.count))
            guard usable[s] else { continue }
            for (p, d) in near(lat[s], lon[s], radius: Self.footpathMax) where p != s {
                fpTo.append(Int32(p))
                fpDist.append(Float(d))
            }
        }
        fpOff.append(Int32(fpTo.count))
        fpWalk = [Float](repeating: 0, count: fpTo.count)
    }

    /// Puts the walks file's walks (server/docs/schedule-format.md, "Walks"; shared/src/planner/walks.ts) on the footpaths,
    /// both ways; 0 metres in the file = no walk. An unreadable file changes nothing.
    func applyWalks(_ file: Data) {
        let b = [UInt8](file)
        var pos = 0
        func u() -> Int? {
            var r = 0, mul = 1
            while pos < b.count {
                let x = Int(b[pos]); pos += 1
                r += (x & 0x7f) * mul
                if x & 0x80 == 0 { return r }
                mul *= 128
            }
            return nil
        }
        guard u() == 1, let count = u() else { return }
        var num = [Int](repeating: -1, count: count), prev = [UInt16]()
        for i in 0..<count {
            guard let shared = u(), let len = u(), pos + len <= b.count, shared <= prev.count else { return }
            let id = String(decoding: prev[0..<shared], as: UTF16.self) + String(decoding: b[pos..<(pos + len)], as: UTF8.self)
            pos += len
            prev = Array(id.utf16)
            num[i] = data.stopNumber[id].map(Int.init) ?? -1
        }
        var walks: [(Int, Int, Int)] = []
        for i in 0..<count {
            guard let k = u() else { return }
            var j = i
            for _ in 0..<k {
                guard let d = u(), let m = u() else { return }
                j += d + 1
                if j < count { walks.append((i, j, m)) }
            }
        }
        func set(_ from: Int, _ to: Int, _ m: Int) {
            for j in Int(fpOff[from])..<Int(fpOff[from + 1]) where Int(fpTo[j]) == to { fpWalk[j] = m > 0 ? Float(m) : -1 }
        }
        for (i, j, m) in walks {
            let x = num[i], y = num[j]
            guard x >= 0, y >= 0, x < n, y < n else { continue }
            set(x, y, m); set(y, x, m)
        }
    }

    /// Footpath j in "estimate metres": what times `detour` is the walk (OpenStreetMap's walk / detour when known, else the
    /// straight line), so the estimate arithmetic stays the same either way; -1 when there is no walk.
    func fpMetres(_ j: Int, detour: Double) -> Double {
        let w = fpWalk[j]
        return w > 0 ? Double(w) / detour : w < 0 ? -1 : Double(fpDist[j])
    }

    private static func cell(_ lat: Double, _ lon: Double) -> Int { Int((lat / cellLat).rounded(.down)) * 100_000 + Int((lon / cellLon).rounded(.down)) }

    /// Straight-line metres (equirectangular: exact enough below a few km)
    static func metres(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let dy = (lat2 - lat1) * metresPerDegree
        let dx = (lon2 - lon1) * metresPerDegree * cos(((lat1 + lat2) / 2) * (Double.pi / 180))
        return (dx * dx + dy * dy).squareRoot()
    }

    /// Served stops within `radius` straight-line metres of a point, unsorted
    func near(_ la: Double, _ lo: Double, radius: Double) -> [(stop: Int, metres: Double)] {
        var out: [(Int, Double)] = []
        let dLat = Int((radius / (Self.cellLat * Self.metresPerDegree)).rounded(.up))
        let dLon = Int((radius / (Self.cellLon * Self.metresPerDegree * cos(la * (Double.pi / 180)))).rounded(.up))
        let cy = Int((la / Self.cellLat).rounded(.down)), cx = Int((lo / Self.cellLon).rounded(.down))
        for y in (cy - dLat)...(cy + dLat) {
            for x in (cx - dLon)...(cx + dLon) {
                for s in grid[y * 100_000 + x] ?? [] {
                    let d = Self.metres(la, lo, lat[s], lon[s])
                    if d <= radius { out.append((s, d)) }
                }
            }
        }
        return out
    }

    /// The footpath a -> b in estimate metres (`fpMetres`; 0 for the same stop, -1 when there is none)
    func footpath(_ a: Int, _ b: Int, detour: Double) -> Double {
        if a == b { return 0 }
        for j in Int(fpOff[a])..<Int(fpOff[a + 1]) where Int(fpTo[j]) == b { return fpMetres(j, detour: detour) }
        return -1
    }

    // MARK: A day's timetable

    /// How far into the next morning the following service day's trips are included
    private static let nextDayUntil = 8 * 3600

    func timetable(day: Int) -> PlannerTimetable {
        if let t = days.first(where: { $0.day == day }) { return t }
        let t = buildTimetable(day: day, delays: nil)
        if days.count >= 2 { days.removeFirst() }
        days.append(t)
        return t
    }

    func buildTimetable(day: Int, delays: PlannerDelays?) -> PlannerTimetable {
        let cal = data.calendar
        let runs = (0..<cal.masks.count).map { svc in (0..<3).reduce(0) { $0 | (cal.runs(svc, on: day + $1 - 1) ? 1 << $1 : 0) } }
        let dates = (0..<3).map { ServiceTime.isoDate(day + $0 - 1).replacingOccurrences(of: "-", with: "") }
        let starts = (0..<3).map { Int(ServiceTime.base(day + $0 - 1) - ServiceTime.base(day)) }
        var lines: [PlannerLine] = []
        struct Run { let start: Int; let trip: Int; let day: Int }
        for route in data.routes {
            route.ensureTrips()
            let delays = delays.flatMap { $0.routes.contains(route.routeId) ? $0 : nil }
            let ids = delays == nil ? [] : route.tripIds()
            for (p, pat) in route.patterns.enumerated() where pat.stops.count >= 2 && p < route.byPattern.count {
                let len = pat.stops.count
                var found: [Run] = []
                for t32 in route.byPattern[p] {
                    let t = Int(t32), svc = Int(route.tripService[t]), f = Int(route.tripProfile[t])
                    guard svc < runs.count, runs[svc] != 0, f < route.arr.count, route.arr[f].count >= len else { continue }
                    for o in 0..<3 where runs[svc] & (1 << o) != 0 {
                        var s = Int(route.tripStart[t]) + starts[o]
                        if let delays, t < ids.count {
                            switch delays.shift(ids[t], dates[o]) {
                            case .cancelled: continue
                            case .by(let d): s += d
                            }
                        }
                        if o == 0 && s + Int(route.arr[f][len - 1]) < 0 { continue }
                        if o == 2 && s > starts[2] + Self.nextDayUntil { continue }
                        found.append(Run(start: s, trip: t, day: o - 1))
                    }
                }
                guard !found.isEmpty else { continue }
                found.sort { $0.start != $1.start ? $0.start < $1.start : $0.trip < $1.trip }
                // Split so that no trip overtakes the one before it (almost always one group)
                var groups: [[Run]] = []
                for r in found {
                    let f = Int(route.tripProfile[r.trip])
                    if let g = groups.firstIndex(where: { g in
                        let q = g[g.count - 1], f0 = Int(route.tripProfile[q.trip])
                        return f0 == f || !(0..<len).contains { k in
                            r.start + Int(route.arr[f][k]) < q.start + Int(route.arr[f0][k]) || r.start + Int(route.dep[f][k]) < q.start + Int(route.dep[f0][k])
                        }
                    }) { groups[g].append(r) } else { groups.append([r]) }
                }
                for g in groups { lines.append(PlannerLine(route: route, pattern: p, start: g.map(\.start), trip: g.map(\.trip), day: g.map(\.day))) }
            }
        }
        return PlannerTimetable(day: day, starts: starts, lines: lines, stopCount: n)
    }

    // MARK: Lower bounds (bounds.ts)

    /// Reversed graph of the fastest ride between consecutive stops, any day
    private func minGraph() -> Graph {
        if let graph { return graph }
        var edges: [Int: Int32] = [:]
        for route in data.routes {
            route.ensureTrips()
            var seen = Set<Int>()
            for t in 0..<route.tripPattern.count {
                let p = Int(route.tripPattern[t]), f = Int(route.tripProfile[t])
                guard seen.insert(p * 65_536 + f).inserted, p < route.patterns.count, f < route.arr.count else { continue }
                let stops = route.patterns[p].stops, arr = route.arr[f], dep = route.dep[f]
                guard arr.count >= stops.count, stops.count > 1 else { continue }
                for k in 0..<(stops.count - 1) {
                    let a = Int(stops[k]), b = Int(stops[k + 1])
                    if a == b || a >= n || b >= n { continue }
                    let sec = max(0, arr[k + 1] - dep[k])
                    if let old = edges[a * n + b], old <= sec { continue }
                    edges[a * n + b] = sec
                }
            }
        }
        var off = [Int32](repeating: 0, count: n + 1)
        for key in edges.keys { off[key % n + 1] += 1 }
        for i in 0..<n { off[i + 1] += off[i] }
        var fill = off
        var to = [Int32](repeating: 0, count: edges.count), w = to
        for (key, sec) in edges {
            let b = key % n, j = Int(fill[b])
            fill[b] += 1
            to[j] = Int32(key / n)
            w[j] = sec
        }
        let g = Graph(off: off, to: to, w: w)
        graph = g
        return g
    }

    /// Seconds no journey can beat from every stop to the destination: one backward Dijkstra from the stops near it
    func bounds(egress: [(stop: Int, metres: Double)], secPerM: Double) -> [Int32] {
        let g = minGraph()
        var out = [Int32](repeating: Self.unreachable, count: n)
        // A binary heap of key << 32 | stop, with lazy deletion
        var heap: [Int] = []
        heap.reserveCapacity(4096)
        func push(_ d: Int32, _ s: Int) {
            let v = Int(d) << 32 | s
            var i = heap.count
            heap.append(v)
            while i > 0 {
                let p = (i - 1) >> 1
                if heap[p] <= v { break }
                heap[i] = heap[p]
                i = p
            }
            heap[i] = v
        }
        func pop() -> Int {
            let top = heap[0], v = heap.removeLast()
            let size = heap.count
            if size > 0 {
                var i = 0
                while true {
                    var c = 2 * i + 1
                    if c >= size { break }
                    if c + 1 < size && heap[c + 1] < heap[c] { c += 1 }
                    if heap[c] >= v { break }
                    heap[i] = heap[c]
                    i = c
                }
                heap[i] = v
            }
            return top
        }
        for e in egress {
            let d = Int32((e.metres * secPerM).rounded(.up))
            if d < out[e.stop] { out[e.stop] = d; push(d, e.stop) }
        }
        while !heap.isEmpty {
            let v = pop(), s = v & 0xffffffff, key = Int32(v >> 32)
            if key > out[s] { continue }
            for j in Int(g.off[s])..<Int(g.off[s + 1]) {
                let d = key + g.w[j], b = Int(g.to[j])
                if d < out[b] { out[b] = d; push(d, b) }
            }
            for j in Int(fpOff[s])..<Int(fpOff[s + 1]) {
                let d = key + Int32((Double(fpDist[j]) * secPerM).rounded(.down)), b = Int(fpTo[j])
                if d < out[b] { out[b] = d; push(d, b) }
            }
        }
        return out
    }
}
