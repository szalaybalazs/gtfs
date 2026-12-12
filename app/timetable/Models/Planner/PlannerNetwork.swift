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
    /// Per trip: arrival / departure offsets per position (the route's profile arrays; a trip's own where the feed moves its
    /// stops differently)
    let arr: [[Int32]]
    let dep: [[Int32]]

    typealias Profile = (arr: [Int32], dep: [Int32])

    init(route: ScheduleRoute, pattern: Int, start: [Int], trip: [Int], day: [Int], own: [Profile?]) {
        self.route = route
        self.pattern = pattern
        stops = route.patterns[pattern].stops
        flags = route.patterns[pattern].flags
        n = start.count
        self.start = start
        self.trip = trip
        self.day = day
        arr = trip.indices.map { own[$0]?.arr ?? route.arr[Int(route.tripProfile[trip[$0]])] }
        dep = trip.indices.map { own[$0]?.dep ?? route.dep[Int(route.tripProfile[trip[$0]])] }
    }

    /// Which call position `pos` is when the trip calls at that stop twice (1-based: the feed's stop sequence), else 0
    func call(_ pos: Int) -> Int { stops.firstIndex(of: stops[pos]) != stops.lastIndex(of: stops[pos]) ? pos + 1 : 0 }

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
    /// The lines of a route (by its place in the schedule's routes): lines[routeOff[r] ..< routeOff[r + 1]]
    let routeOff: [Int]
    /// Hops a vehicle is making faster than its timetable says (it is catching up), by the stop they end at. The lower
    /// bounds are built from the timetable, so they need these too.
    let quicker: [Int: [(from: Int, sec: Int32)]]

    init(day: Int, starts: [Int], lines: [PlannerLine], routeOff: [Int], quicker: [Int: [(from: Int, sec: Int32)]], stopCount n: Int) {
        self.day = day
        self.starts = starts
        self.lines = lines
        self.routeOff = routeOff
        self.quicker = quicker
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

/// Realtime for plans (plan.ts `liveDelays`): every trip gets the feed's times at the stops it reports, the same reading as
/// the journey's page (`JourneyLive`), and its other stops move along (`PlannerNetwork.liveProfile`); cancelled trips are
/// dropped. A class: the day timetables built around it are kept in it, and the plans of one refresh share them.
final class PlannerDelays {
    enum Report { case cancelled, none, updates([ScheduleRealtime.Update]) }
    private var reports: [String: [ScheduleRealtime.Update]] = [:]
    private let cancelled: [String: [String?]]
    /// The only routes the feed says anything of (the others keep their trip ids undecoded, and their lines as they are)
    let routes: Set<String>
    var days: [Int: PlannerTimetable] = [:]

    init(_ rt: ScheduleRealtime, routes: Set<String>) {
        cancelled = rt.cancelled
        var live = routes
        for u in rt.updates {
            if u.skipped || (u.departureDelay == nil && u.arrivalDelay == nil && u.departureTime == nil && u.arrivalTime == nil) { continue }
            reports["\(u.trip.tripId)|\((u.trip.startDate ?? "").replacingOccurrences(of: "-", with: ""))", default: []].append(u)
            if let r = u.trip.routeId, !r.isEmpty { live.insert(r) }
        }
        self.routes = live
    }

    func knows(_ tripId: String, _ ymd: String) -> Bool {
        if case .none = of(tripId, ymd) { return false }
        return true
    }

    /// `ymd`: the trip's service date without dashes
    func of(_ tripId: String, _ ymd: String) -> Report {
        if let dates = cancelled[tripId], dates.contains(where: { $0 == nil || $0!.replacingOccurrences(of: "-", with: "") == ymd }) { return .cancelled }
        return (reports["\(tripId)|\(ymd)"] ?? reports["\(tripId)|"]).map { .updates($0) } ?? .none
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
    /// With the schedule's metro exits (all zero without them), per footpath, in its direction: the seconds inside the
    /// stations at its ends, on top of the walk (they don't shrink with the pace); the least seconds it takes (a change
    /// inside a station); the exit it leaves its first stop by and the one it enters its second stop by (places in
    /// `exits.refs`, -1: none)
    private(set) var fpAdd: [Int32] = []
    private(set) var fpMin: [Int32] = []
    private(set) var fpFromExit: [Int32] = []
    private(set) var fpToExit: [Int32] = []
    /// The exits as the network holds them. A platform's `links` are the exits a journey's end may use: lifts only when it
    /// has nothing else; `out` / `into` are the other direction's seconds where the file has -1. `platform`: per stop its
    /// place in `platforms`, -1 when it is not a metro platform with exits
    struct Exits { var refs: [JourneyExit] = []; var platforms: [(stop: Int, links: [PlannerExits.Link])] = []; var platform: [Int32] }
    /// The metro exits (nil: none loaded, every stop is a point)
    private(set) var exits: Exits?
    private var usable: [Bool] = []
    private var grid: [Int: [Int]] = [:]
    static let detour = 1.3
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
        self.usable = usable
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
        fpAdd = [Int32](repeating: 0, count: fpTo.count)
        fpMin = fpAdd
        fpFromExit = [Int32](repeating: -1, count: fpTo.count)
        fpToExit = fpFromExit
    }

    /// Puts the walks file's walks on the footpaths. With the metro exits (`exits`) first the pairs they list become
    /// footpaths, with the exits' seconds; either file may be missing (walks.ts `applyWalks`).
    func applyWalks(_ file: Data?, exits x: PlannerExits? = nil) {
        let closed = x.map { applyExits($0) } ?? []
        if let file { setWalks(file) }
        // (no way inside the station in that direction)
        for j in closed { fpWalk[j] = -1 }
    }

    /// Which footpath is a -> b (-1: none)
    func fpIndex(_ a: Int, _ b: Int) -> Int {
        for j in Int(fpOff[a])..<Int(fpOff[a + 1]) where Int(fpTo[j]) == b { return j }
        return -1
    }

    /// The seconds footpath j takes at `secPerM` per estimate metre: the walk, plus the seconds inside the stations at its
    /// ends (metro exits), and at least a change's own seconds. Only for a footpath with a walk (`fpMetres` >= 0).
    func fpSeconds(_ j: Int, detour: Double, secPerM: Double) -> Int {
        max(Int(fpMin[j]), Int((fpMetres(j, detour: detour) * secPerM).rounded(.up)) + Int(fpAdd[j]))
    }

    /// Puts the exits on the network (exits.ts `applyExits`): the pairs the walk lists name become footpaths (also when the
    /// stops are further apart than `footpathMax`), with the seconds at the listed exit of each end that lists them (`out`
    /// where the walk leaves, `into` where it arrives) and the straight line between the ends walked between as their
    /// `fpDist`; a change inside a station gets its seconds as the least it takes. Returns the footpaths with no way in
    /// their direction (closed once the walks are on).
    private func applyExits(_ x: PlannerExits) -> [Int] {
        func num(_ id: String) -> Int {
            guard let s = data.stopNumber[id].map(Int.init), s < n, usable[s] else { return -1 }
            return s
        }
        var net = Exits(platform: [Int32](repeating: -1, count: n))
        // (from, to, exit, out, in) of each listed end, and (from, to, seconds) of each change
        var ends: [(a: Int, b: Int, exit: Int, out: Int, back: Int)] = [], mins: [(a: Int, b: Int, sec: Int)] = []
        for st in x.stations {
            let first = net.refs.count
            net.refs += st.exits
            for p in st.platforms {
                let s = num(p.stopId)
                if s < 0 { continue }
                let links = p.links.map { PlannerExits.Link(exit: first + $0.exit, out: $0.out < 0 ? $0.into : $0.out, into: $0.into < 0 ? $0.out : $0.into) }
                let stairs = links.filter { !net.refs[$0.exit].lift }
                let usual = stairs.isEmpty ? links : stairs
                if !usual.isEmpty, net.platform[s] < 0 {
                    net.platform[s] = Int32(net.platforms.count)
                    net.platforms.append((s, usual))
                }
                for w in p.walks {
                    let l = links.first { $0.exit == first + w.exit }
                    for id in w.stops {
                        let o = num(id)
                        if o >= 0, o != s { ends.append((s, o, first + w.exit, l?.out ?? -1, l?.into ?? -1)) }
                    }
                }
            }
            for c in st.changes {
                let sa = c.a >= 0 && c.a < st.platforms.count ? num(st.platforms[c.a].stopId) : -1
                let sb = c.b >= 0 && c.b < st.platforms.count ? num(st.platforms[c.b].stopId) : -1
                if sa >= 0, sb >= 0, sa != sb { mins.append((sa, sb, c.ab)); mins.append((sb, sa, c.ba)) }
            }
        }
        // The listed pairs that are no footpath yet, both ways, after each stop's own
        var extra: [Int: [Int]] = [:]
        func want(_ a: Int, _ b: Int) {
            if fpIndex(a, b) >= 0 || extra[a]?.contains(b) == true { return }
            extra[a, default: []].append(b)
        }
        for e in ends { want(e.a, e.b); want(e.b, e.a) }
        if !extra.isEmpty {
            var off: [Int32] = [], to: [Int32] = [], dist: [Float] = [], walk: [Float] = []
            off.reserveCapacity(n + 1)
            for s in 0..<n {
                off.append(Int32(to.count))
                let range = Int(fpOff[s])..<Int(fpOff[s + 1])
                to += fpTo[range]; dist += fpDist[range]; walk += fpWalk[range]
                for b in extra[s] ?? [] {
                    to.append(Int32(b))
                    dist.append(Float(Self.metres(lat[s], lon[s], lat[b], lon[b])))
                    walk.append(0)
                }
            }
            off.append(Int32(to.count))
            fpOff = off; fpTo = to; fpDist = dist; fpWalk = walk
        }
        fpAdd = [Int32](repeating: 0, count: fpTo.count)
        fpMin = fpAdd
        fpFromExit = [Int32](repeating: -1, count: fpTo.count)
        fpToExit = fpFromExit
        var closed: [Int] = []
        for e in ends {
            let j = fpIndex(e.a, e.b), r = fpIndex(e.b, e.a)
            if fpFromExit[j] >= 0 { continue }   // (listed twice: the first counts)
            fpFromExit[j] = Int32(e.exit)
            fpToExit[r] = Int32(e.exit)
            if e.out < 0 { closed.append(j) } else { fpAdd[j] += Int32(e.out) }
            if e.back < 0 { closed.append(r) } else { fpAdd[r] += Int32(e.back) }
        }
        // The straight line of such a pair is the one between the ends walked between (an exit, or the other stop's point)
        for s in 0..<n {
            for j in Int(fpOff[s])..<Int(fpOff[s + 1]) {
                let from = Int(fpFromExit[j]), to = Int(fpToExit[j])
                if from < 0 && to < 0 { continue }
                let b = Int(fpTo[j])
                let d = Self.metres(from < 0 ? lat[s] : net.refs[from].lat, from < 0 ? lon[s] : net.refs[from].lon, to < 0 ? lat[b] : net.refs[to].lat, to < 0 ? lon[b] : net.refs[to].lon)
                fpDist[j] = Float(min(d, Self.footpathMax))
            }
        }
        for m in mins {
            let j = fpIndex(m.a, m.b)
            if j < 0 { continue }
            if m.sec < 0 { closed.append(j) } else { fpMin[j] = Int32(m.sec) }
        }
        exits = net
        return closed
    }

    /// Puts the walks file's walks (server/docs/schedule-format.md, "Walks"; shared/src/planner/walks.ts) on the footpaths,
    /// both ways; 0 metres in the file = no walk. An unreadable file changes nothing.
    private func setWalks(_ file: Data) {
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

    /// The (cached) timetable of a service day; at most three days are kept. With `delays`: that day around them, built once
    /// for all the plans that share them, and only the delayed routes anew.
    func timetable(day: Int, delays: PlannerDelays? = nil) -> PlannerTimetable {
        let plain: PlannerTimetable
        if let t = days.first(where: { $0.day == day }) { plain = t } else {
            plain = buildTimetable(day: day)
            if days.count >= 3 { days.removeFirst() }
            days.append(plain)
        }
        guard let delays else { return plain }
        if let live = delays.days[day] { return live }
        let live = buildTimetable(day: day, delays: delays, base: plain)
        delays.days[day] = live
        return live
    }

    /// Seconds late at a stop by a report: its real time against the timetable's (`scheduled`, unix s) where it gives one,
    /// else its delay. The one reading of the feed for plans and for the journey's page, so the two can't disagree.
    static func reportedDelay(_ u: ScheduleRealtime.Update, _ scheduled: Double, departing: Bool) -> Int? {
        if let t = departing ? u.departureTime : u.arrivalTime, t != 0 { return Int((Double(t) - scheduled).rounded()) }
        return departing ? u.departureDelay ?? u.arrivalDelay : u.arrivalDelay ?? u.departureDelay
    }

    /// A trip's times with the feed's reports: `shift` on its start and its profile (nil: the timetable's own, every stop
    /// moves alike, which is almost always). A stop with a report gets exactly that time (what the journey's page will show);
    /// one without runs as late as the last reported stop before it (before the first: as that one), but never after the next
    /// reported stop. `start`: the scheduled start (unix s). nil: no report is of a stop of this pattern.
    func liveProfile(_ us: [ScheduleRealtime.Update], _ stops: [Int32], start: Double, _ arr: [Int32], _ dep: [Int32]) -> (shift: Int, own: PlannerLine.Profile?)? {
        let len = stops.count, unknown = Int.min
        var a = [Int](repeating: unknown, count: len), d = a
        var first = -1
        for u in us {
            guard let stop = data.stopNumber[u.stopId] else { continue }
            // Which call: the report's stop sequence (1-based, consecutive in BKK's feed) when that is this stop, else the first one
            var pos = -1
            if let q = u.seq, q >= 1, q <= len, stops[q - 1] == stop { pos = q - 1 } else if let k = stops.firstIndex(of: Int32(stop)) { pos = k }
            guard pos >= 0 else { continue }
            let da = Self.reportedDelay(u, start + Double(arr[pos]), departing: false), dd = Self.reportedDelay(u, start + Double(dep[pos]), departing: true)
            guard let x = da ?? dd, let y = dd ?? da else { continue }
            a[pos] = x
            d[pos] = y
            if first < 0 || pos < first { first = pos }
        }
        guard first >= 0 else { return nil }
        var known = [Bool](repeating: false, count: len)
        var last = a[first]
        for k in 0..<len {
            if d[k] != unknown {
                known[k] = true
                last = d[k]
                a[k] += Int(arr[k])
                d[k] += Int(dep[k])
            } else {
                a[k] = Int(arr[k]) + last
                d[k] = Int(dep[k]) + last
            }
        }
        for k in stride(from: len - 2, through: 0, by: -1) where !known[k] {
            if d[k] > a[k + 1] { d[k] = a[k + 1] }
            if a[k] > d[k] { a[k] = d[k] }
        }
        // (a feed that contradicts itself: time still doesn't run backwards)
        for k in 0..<len {
            if k > 0 && a[k] < d[k - 1] { a[k] = d[k - 1] }
            if d[k] < a[k] { d[k] = a[k] }
        }
        let shift = d[0] - Int(dep[0])
        var same = true
        for k in 0..<len {
            a[k] -= shift
            d[k] -= shift
            if a[k] != Int(arr[k]) || d[k] != Int(dep[k]) { same = false }
        }
        return (shift, same ? nil : (a.map(Int32.init), d.map(Int32.init)))
    }

    /// A day's timetable. With `delays`, the routes they name are built around them; with `base` too (the same day's timetable
    /// without delays), every other route's lines are taken from it as they are.
    func buildTimetable(day: Int, delays: PlannerDelays? = nil, base: PlannerTimetable? = nil) -> PlannerTimetable {
        let cal = data.calendar
        let runs = (0..<cal.masks.count).map { svc in (0..<3).reduce(0) { $0 | (cal.runs(svc, on: day + $1 - 1) ? 1 << $1 : 0) } }
        let dates = (0..<3).map { ServiceTime.isoDate(day + $0 - 1).replacingOccurrences(of: "-", with: "") }
        let bases = (0..<3).map { ServiceTime.base(day + $0 - 1) }
        let starts = bases.map { Int($0 - bases[1]) }
        // The day before's trips count while they end after this day's midnight: an hour before time 0 on the night the clocks go back
        let early = min(0, starts[0] + 86_400)
        var lines: [PlannerLine] = []
        var routeOff: [Int] = []
        var quicker: [Int: [(from: Int, sec: Int32)]] = [:]
        struct Run { let start: Int; let trip: Int; let day: Int; let own: PlannerLine.Profile? }
        for (ri, route) in data.routes.enumerated() {
            routeOff.append(lines.count)
            let delays = delays.flatMap { $0.routes.contains(route.routeId) ? $0 : nil }
            if let base, delays == nil {
                lines.append(contentsOf: base.lines[base.routeOff[ri]..<base.routeOff[ri + 1]])
                continue
            }
            route.ensureTrips()
            let ids = delays == nil ? [] : route.tripIds()
            for (p, pat) in route.patterns.enumerated() where pat.stops.count >= 2 && p < route.byPattern.count {
                let len = pat.stops.count
                var found: [Run] = []
                for t32 in route.byPattern[p] {
                    let t = Int(t32), svc = Int(route.tripService[t]), f = Int(route.tripProfile[t])
                    guard svc < runs.count, runs[svc] != 0, f < route.arr.count, route.arr[f].count >= len else { continue }
                    for o in 0..<3 where runs[svc] & (1 << o) != 0 {
                        var s = Int(route.tripStart[t]) + starts[o]
                        var own: PlannerLine.Profile?
                        if let delays, t < ids.count {
                            switch delays.of(ids[t], dates[o]) {
                            case .cancelled: continue
                            case .none: break
                            case .updates(let us):
                                guard let live = liveProfile(us, pat.stops, start: bases[o] + Double(route.tripStart[t]), route.arr[f], route.dep[f]) else { break }
                                s += live.shift
                                own = live.own
                                guard let own else { break }
                                for k in 0..<(len - 1) {
                                    let sec = own.arr[k + 1] - own.dep[k]
                                    if sec >= route.arr[f][k + 1] - route.dep[f][k] || pat.stops[k] == pat.stops[k + 1] { continue }
                                    quicker[Int(pat.stops[k + 1]), default: []].append((Int(pat.stops[k]), sec))
                                }
                            }
                        }
                        if o == 0 && s + Int((own?.arr ?? route.arr[f])[len - 1]) < early { continue }
                        if o == 2 && s > starts[2] + Self.nextDayUntil { continue }
                        found.append(Run(start: s, trip: t, day: o - 1, own: own))
                    }
                }
                guard !found.isEmpty else { continue }
                found = found.enumerated().sorted { ($0.element.start, $0.element.trip, $0.offset) < ($1.element.start, $1.element.trip, $1.offset) }.map(\.element)
                // Split so that no trip overtakes the one before it (almost always one group)
                var groups: [[Run]] = []
                for r in found {
                    let f = Int(route.tripProfile[r.trip])
                    if let g = groups.firstIndex(where: { g in
                        let q = g[g.count - 1], f0 = Int(route.tripProfile[q.trip])
                        if f0 == f && r.own == nil && q.own == nil { return true }
                        let arr = r.own?.arr ?? route.arr[f], dep = r.own?.dep ?? route.dep[f], arr0 = q.own?.arr ?? route.arr[f0], dep0 = q.own?.dep ?? route.dep[f0]
                        return !(0..<len).contains { k in r.start + Int(arr[k]) < q.start + Int(arr0[k]) || r.start + Int(dep[k]) < q.start + Int(dep0[k]) }
                    }) { groups[g].append(r) } else { groups.append([r]) }
                }
                for g in groups { lines.append(PlannerLine(route: route, pattern: p, start: g.map(\.start), trip: g.map(\.trip), day: g.map(\.day), own: g.map(\.own))) }
            }
        }
        routeOff.append(lines.count)
        return PlannerTimetable(day: day, starts: starts, lines: lines, routeOff: routeOff, quicker: quicker, stopCount: n)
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

    /// Seconds no journey can beat from every stop to the destination: one backward Dijkstra from the stops near it. A footpath
    /// costs the walk the search itself would take (OpenStreetMap's where known, which is often shorter than the estimate),
    /// never more; `quicker`: the day's rides that beat the timetable (`PlannerTimetable.quicker`).
    func bounds(egress: [(stop: Int, metres: Double)], secPerM: Double, detour: Double = PlannerNetwork.detour, quicker: [Int: [(from: Int, sec: Int32)]] = [:]) -> [Int32] {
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
            if let q = quicker[s] {
                for e in q {
                    let d = key + e.sec
                    if d < out[e.from] { out[e.from] = d; push(d, e.from) }
                }
            }
            for j in Int(fpOff[s])..<Int(fpOff[s + 1]) {
                let w = fpWalk[j]
                if w < 0 { continue }
                let d = key + Int32(((w > 0 ? Double(w) / detour : Double(fpDist[j])) * secPerM).rounded(.down)), b = Int(fpTo[j])
                if d < out[b] { out[b] = d; push(d, b) }
            }
        }
        return out
    }
}
