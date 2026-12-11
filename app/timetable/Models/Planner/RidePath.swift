//
//  RidePath.swift
//  timetable
//
//  A ride's way on the map, cut from the stored line shapes: the line's own path where the file has it (BKK, HÉV), else the
//  network its kind runs on (trains, Volán). Mirrors shared/src/planner/ridePath.ts.
//

import Foundation

struct PathPoint: Equatable { var x: Double, y: Double }

struct PathLine {
    let routeId: String?, type: String?, kind: String?
    let points: [PathPoint]
    let minX: Double, minY: Double, maxX: Double, maxY: Double
}

struct RidePath {
    let lines: [PathLine]

    private static let nearM = 150.0, joinM = 160.0
    private static let mLat = 111_200.0, mLon = mLat * cos(47.5 * .pi / 180)

    /// The GeoJSON files' lines, each stretch on its own
    init(_ files: [Data?]) {
        struct File: Decodable { let features: [Feature] }
        struct Feature: Decodable { let properties: Properties?; let geometry: Geometry }
        struct Properties: Decodable { let routeId: String?, type: String?, kind: String? }
        struct Geometry: Decodable {
            let parts: [[[Double]]]
            enum Key: CodingKey { case type, coordinates }
            init(from d: Decoder) throws {
                let c = try d.container(keyedBy: Key.self)
                parts = try c.decode(String.self, forKey: .type) == "MultiLineString" ? c.decode([[[Double]]].self, forKey: .coordinates) : [c.decode([[Double]].self, forKey: .coordinates)]
            }
        }
        lines = files.compactMap { $0 }.flatMap { data in
            ((try? JSONDecoder().decode(File.self, from: data))?.features ?? []).flatMap { f in
                f.geometry.parts.map { part in
                    let p = part.map { PathPoint(x: $0[0], y: $0[1]) }
                    return PathLine(routeId: f.properties?.routeId, type: f.properties?.type, kind: f.properties?.kind, points: p,
                                    minX: p.map(\.x).min() ?? 0, minY: p.map(\.y).min() ?? 0, maxX: p.map(\.x).max() ?? 0, maxY: p.map(\.y).max() ?? 0)
                }
            }
        }
    }

    private static func metres(_ p: PathPoint, _ q: PathPoint) -> Double { hypot((q.x - p.x) * mLon, (q.y - p.y) * mLat) }

    private struct Near { let seg: Int, along: Double, off: Double, at: PathPoint }

    /// Where a line passes a point: the nearest spot of every pass within `limit` metres (a loop passes twice)
    private static func passes(_ line: PathLine, _ p: PathPoint, _ limit: Double) -> [Near] {
        let dx = limit / mLon, dy = limit / mLat
        if p.x < line.minX - dx || p.x > line.maxX + dx || p.y < line.minY - dy || p.y > line.maxY + dy { return [] }
        var out: [Near] = [], along = 0.0, best: Near?
        for i in 1..<max(1, line.points.count) {
            let a = line.points[i - 1], b = line.points[i]
            let ux = (b.x - a.x) * mLon, uy = (b.y - a.y) * mLat, vx = (p.x - a.x) * mLon, vy = (p.y - a.y) * mLat
            let len = hypot(ux, uy)
            let t = len > 0 ? min(1, max(0, (vx * ux + vy * uy) / (len * len))) : 0
            let off = hypot(vx - t * ux, vy - t * uy)
            if off <= limit {
                if best == nil || off < best!.off { best = Near(seg: i - 1, along: along + t * len, off: off, at: PathPoint(x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y))) }
            } else if let b = best {
                out.append(b)
                best = nil
            }
            along += len
        }
        if let best { out.append(best) }
        return out
    }

    /// The stretch from a to b on the line that fits best: close to both stops and not a long way round
    private static func stretch(_ lines: [PathLine], _ a: PathPoint, _ b: PathPoint, bothWays: Bool, reach: Double) -> [PathPoint]? {
        let straight = metres(a, b)
        var best: (cost: Double, line: PathLine, from: Near, to: Near)?
        for line in lines {
            let from = passes(line, a, reach)
            if from.isEmpty { continue }
            let to = passes(line, b, reach)
            for f in from { for t in to {
                if !bothWays && t.along < f.along { continue }
                let length = abs(t.along - f.along)
                if length > straight * 2.5 + 400 { continue }
                let cost = f.off + t.off + 0.2 * max(0, length - straight)
                if best == nil || cost < best!.cost { best = (cost, line, f, t) }
            } }
        }
        guard let (_, line, from, to) = best else { return nil }
        let mid: [PathPoint] = to.along >= from.along
            ? (to.seg > from.seg ? Array(line.points[(from.seg + 1)...to.seg]) : [])
            : (from.seg > to.seg ? line.points[(to.seg + 1)...from.seg].reversed() : [])
        return [from.at] + mid + [to.at]
    }

    /// The shortest way from a to b through a network whose roads or tracks are drawn in pieces
    private static func through(_ lines: [PathLine], _ a: PathPoint, _ b: PathPoint, reach: Double) -> [PathPoint]? {
        let straight = metres(a, b), room = 2000 + straight * 0.2
        let x0 = min(a.x, b.x) - room / mLon, y0 = min(a.y, b.y) - room / mLat, x1 = max(a.x, b.x) + room / mLon, y1 = max(a.y, b.y) + room / mLat
        let near = lines.filter { $0.minX <= x1 && $0.maxX >= x0 && $0.minY <= y1 && $0.maxY >= y0 }
        var nodes: [PathPoint] = [], edges: [[(Int, Double)]] = [], ids: [SIMD2<Int>: Int] = [:]
        func node(_ p: PathPoint) -> Int {
            // As JavaScript rounds: halves up
            let key = SIMD2(Int((p.x * 1e5 + 0.5).rounded(.down)), Int((p.y * 1e5 + 0.5).rounded(.down)))
            if let n = ids[key] { return n }
            ids[key] = nodes.count
            nodes.append(p)
            edges.append([])
            return nodes.count - 1
        }
        func link(_ m: Int, _ n: Int, _ d: Double) { edges[m].append((n, d)); edges[n].append((m, d)) }
        for l in near { for i in 1..<max(1, l.points.count) { link(node(l.points[i - 1]), node(l.points[i]), metres(l.points[i - 1], l.points[i])) } }
        // A point's links to the lines passing it; what lies beside a line costs more than what lies on it
        func join(_ p: PathPoint, _ own: Int?, _ limit: Double) -> Int {
            let n = node(p)
            for (k, l) in near.enumerated() where k != own {
                for at in passes(l, p, limit) {
                    let m = node(at.at)
                    if m != n { link(n, m, at.off * 2) }
                    for q in [l.points[at.seg], l.points[at.seg + 1]] where node(q) != m { link(m, node(q), metres(at.at, q)) }
                }
            }
            return n
        }
        for (k, l) in near.enumerated() {
            for end in [l.points[0], l.points[l.points.count - 1]] where end.x >= x0 && end.x <= x1 && end.y >= y0 && end.y <= y1 { _ = join(end, k, joinM) }
        }
        let from = join(a, nil, reach), to = join(b, nil, reach)
        let limit = straight * 2.5 + 400
        var best = [Double](repeating: .infinity, count: nodes.count), before = [Int](repeating: -1, count: nodes.count), done = [Bool](repeating: false, count: nodes.count)
        best[from] = 0
        var heap: [(Double, Int)] = [(0, from)]
        while !heap.isEmpty {
            let (d, n) = heap[0]
            let tail = heap.removeLast()
            if !heap.isEmpty {
                var i = 0
                while true {
                    var c = 2 * i + 1
                    if c >= heap.count { break }
                    if c + 1 < heap.count && heap[c + 1].0 < heap[c].0 { c += 1 }
                    if heap[c].0 >= tail.0 { break }
                    heap[i] = heap[c]
                    i = c
                }
                heap[i] = tail
            }
            if n == to { break }
            if done[n] { continue }
            done[n] = true
            for (m, len) in edges[n] {
                let e = d + len
                if e > limit || e >= best[m] { continue }
                best[m] = e
                before[m] = n
                var i = heap.count
                heap.append((e, m))
                while i > 0 && heap[(i - 1) >> 1].0 > e {
                    heap[i] = heap[(i - 1) >> 1]
                    i = (i - 1) >> 1
                }
                heap[i] = (e, m)
            }
        }
        guard before[to] >= 0 else { return nil }
        var out: [Int] = [], n = to
        while n >= 0 { out.append(n); n = before[n] }
        // The first and last links only lead to the line
        return out.reversed().dropFirst().dropLast().map { nodes[$0] }
    }

    /// The points to draw for a ride calling at `stops`. `routeIds`: the line's variants; `type`: its route type.
    func path(routeIds: [String], type: String?, stops: [PathPoint]) -> [PathPoint] {
        let ids = Set(routeIds)
        let own = lines.filter { $0.routeId.map(ids.contains) ?? false }
        let regional = routeIds.contains { $0.hasPrefix("hkir_V") }
        // Another line of the kind shows the road of a trip off its own; trains and Volán only have their network
        let kin = lines.filter { l in own.isEmpty ? l.kind == (regional ? "regional" : "train") : l.type == type && l.kind == own[0].kind }
        // A big railway station's middle can be far from the track drawn
        let reach = !own.isEmpty || regional ? Self.nearM : 400
        var out: [PathPoint] = []
        for (a, b) in zip(stops, stops.dropFirst()) {
            let part = Self.stretch(own, a, b, bothWays: false, reach: Self.nearM) ?? Self.stretch(kin, a, b, bothWays: own.isEmpty, reach: reach)
                ?? (own.isEmpty ? Self.through(kin, a, b, reach: reach) : nil) ?? [a, b]
            for p in part where p != out.last { out.append(p) }
        }
        return out
    }
}
