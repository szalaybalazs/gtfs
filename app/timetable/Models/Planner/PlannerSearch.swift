//
//  PlannerSearch.swift
//  timetable
//
//  RAPTOR: round k finds the earliest arrival at every stop using exactly k rides. Mirrors shared/src/planner/raptor.ts
//  (its comments explain the labels: `arr` = a vehicle gets you there, `ready` = you can board there).
//

import Foundation

struct PlannerRide { var line: Int; var trip: Int; var board: Int; var alight: Int }
struct PlannerRaw { let rides: [PlannerRide]; let accessIdx: Int; let egressStop: Int; let arr: Int }

/// The search's scratch memory, reused between searches.
final class PlannerWorkspace {
    static let rounds = 8
    final class Round {
        let arr, pLine, pTrip, pBoard, pAlight, ready, rFrom, rRound: UnsafeMutablePointer<Int32>
        private let all: [UnsafeMutablePointer<Int32>]
        init(_ n: Int) {
            all = (0..<8).map { _ in
                let p = UnsafeMutablePointer<Int32>.allocate(capacity: n)
                p.initialize(repeating: 0, count: n)
                return p
            }
            (arr, pLine, pTrip, pBoard) = (all[0], all[1], all[2], all[3])
            (pAlight, ready, rFrom, rRound) = (all[4], all[5], all[6], all[7])
        }
        deinit { all.forEach { $0.deallocate() } }
    }
    let n: Int
    let round: [Round]
    var best: [Int32]
    var marked: [Bool]
    var qPos: [Int32] = []
    private(set) var runs = 0

    init(_ n: Int) {
        self.n = n
        round = (0...Self.rounds).map { _ in Round(max(1, n)) }
        best = Array(repeating: 0, count: n)
        marked = Array(repeating: false, count: n)
    }

    struct Query {
        /// Seconds from the query day's midnight
        var t0: Int
        var accessStops: [Int]
        var accessSec: [Int]
        /// Per stop: walking seconds to the destination (`PlannerNetwork.unreachable`: not an egress stop)
        var egress: [Int32]
        /// Transfer walking pace: seconds per straight-line metre
        var secPerM: Double
        /// The detour factor in `secPerM`: a footpath with a known walk costs walk / detour x secPerM
        var detour: Double
        var slackWalk: Int
        var slackSame: Int
        var maxTransferM: Double
        var maxRides: Int
        var lb: [Int32]
        var banned: [Bool]? = nil
        /// Only journeys arriving before this are wanted
        var bound: Int? = nil
        /// Already on this trip, past the stop at `board` (T-81): it is every journey's first ride, and nothing is walked to first
        /// (`accessStops` is not used). Its stops from `board` on are reached at its own times, none before `t0`.
        var aboard: PlannerRide? = nil
    }

    /// One journey per number of rides that arrives earlier than every journey with fewer rides
    func search(_ net: PlannerNetwork, _ tt: PlannerTimetable, _ q: Query) -> [PlannerRaw] {
        runs += 1
        let inf = PlannerNetwork.unreachable, infinite = Int(inf)
        let lines = tt.lines
        if qPos.count < lines.count { qPos = Array(repeating: -1, count: lines.count) }
        for s in 0..<n { best[s] = inf }
        let rounds = min(q.maxRides, Self.rounds)
        var target = q.bound ?? infinite
        var tStop = [Int](repeating: -1, count: rounds + 1)
        var mark: [Int] = [], queue: [Int] = [], improved: [Int] = []
        let first = round[0]
        first.ready.update(repeating: inf, count: n)
        first.rRound.update(repeating: 0, count: n)
        for (a, s) in q.accessStops.enumerated() where q.aboard == nil {
            let r = Int32(q.t0 + q.accessSec[a] + q.slackWalk)
            if r < first.ready[s] {
                first.ready[s] = r
                first.rFrom[s] = Int32(-1 - a)
                if !marked[s] { marked[s] = true; mark.append(s) }
            }
        }
        var k = 1
        while k <= rounds && (!mark.isEmpty || (k == 1 && q.aboard != nil)) {
            let prev = round[k - 1], cur = round[k]
            cur.ready.update(from: prev.ready, count: n)
            cur.rFrom.update(from: prev.rFrom, count: n)
            cur.rRound.update(from: prev.rRound, count: n)
            cur.arr.update(repeating: inf, count: n)
            queue.removeAll(keepingCapacity: true)
            for s in mark {
                marked[s] = false
                for j in Int(tt.slOff[s])..<Int(tt.slOff[s + 1]) {
                    let l = Int(tt.slLine[j])
                    if let b = q.banned, b[l] { continue }
                    let p = tt.slPos[j]
                    if qPos[l] < 0 { qPos[l] = p; queue.append(l) } else if p < qPos[l] { qPos[l] = p }
                }
            }
            improved.removeAll(keepingCapacity: true)
            if k == 1, let on = q.aboard {
                let line = lines[on.line], t = on.trip
                for i in stride(from: on.board + 1, to: line.stops.count, by: 1) {
                    let s = Int(line.stops[i]), a = max(q.t0, line.start[t] + Int(line.arr[t][i]))
                    if line.flags[i] & 3 == 1 || line.stops[i] == line.stops[on.board] || a >= Int(best[s]) || a + Int(q.lb[s]) >= target { continue }
                    improved.append(s)
                    cur.arr[s] = Int32(a)
                    best[s] = Int32(a)
                    cur.pLine[s] = Int32(on.line)
                    cur.pTrip[s] = Int32(t)
                    cur.pBoard[s] = Int32(on.board)
                    cur.pAlight[s] = Int32(i)
                    let e = q.egress[s]
                    if e < inf && a + Int(e) < target { target = a + Int(e); tStop[k] = s }
                }
            }
            for l in queue {
                let line = lines[l], p0 = Int(qPos[l]), last = line.stops.count - 1
                qPos[l] = -1
                var t = -1, board = -1
                for i in p0...last {
                    let s = Int(line.stops[i]), flag = line.flags[i]
                    // (not back at the stop it was boarded at: a loop's second call there is no ride)
                    if t >= 0 && flag & 3 != 1 && s != Int(line.stops[board]) {
                        let a = line.start[t] + Int(line.arr[t][i])
                        if a < Int(best[s]) && a + Int(q.lb[s]) < target {
                            if cur.arr[s] == inf { improved.append(s) }
                            cur.arr[s] = Int32(a)
                            best[s] = Int32(a)
                            cur.pLine[s] = Int32(l)
                            cur.pTrip[s] = Int32(t)
                            cur.pBoard[s] = Int32(board)
                            cur.pAlight[s] = Int32(i)
                            let e = q.egress[s]
                            if e < inf && a + Int(e) < target { target = a + Int(e); tStop[k] = s }
                        }
                    }
                    let rp = prev.ready[s]
                    if rp < inf && i < last && flag >> 2 != 1 && (t < 0 || Int(rp) <= line.start[t] + Int(line.dep[t][i])) {
                        let t2 = line.earliest(i, Int(rp))
                        if t2 >= 0 && (t < 0 || t2 < t) { t = t2; board = i }
                    }
                }
            }
            mark.removeAll(keepingCapacity: true)
            for s in improved {
                let a = Int(cur.arr[s])
                if a + q.slackSame < Int(cur.ready[s]) {
                    cur.ready[s] = Int32(a + q.slackSame)
                    cur.rFrom[s] = Int32(s)
                    cur.rRound[s] = Int32(k)
                    if !marked[s] { marked[s] = true; mark.append(s) }
                }
                for j in Int(net.fpOff[s])..<Int(net.fpOff[s + 1]) {
                    let d = Double(net.fpDist[j]), w = net.fpWalk[j]
                    if w < 0 || d > q.maxTransferM { continue }
                    let p = Int(net.fpTo[j])
                    // (a metro exit's seconds on top, a change inside a station at least its own: PlannerNetwork.fpSeconds)
                    let at = a + max(Int(net.fpMin[j]), Int(((w > 0 ? Double(w) / q.detour : d) * q.secPerM).rounded(.up)) + Int(net.fpAdd[j]))
                    if at + q.slackWalk < Int(cur.ready[p]) && at + Int(q.lb[p]) < target {
                        cur.ready[p] = Int32(at + q.slackWalk)
                        cur.rFrom[p] = Int32(s)
                        cur.rRound[p] = Int32(k)
                        if !marked[p] { marked[p] = true; mark.append(p) }
                    }
                }
            }
            k += 1
        }
        for s in mark { marked[s] = false }
        var out: [PlannerRaw] = []
        guard rounds > 0 else { return out }
        for k in 1...rounds where tStop[k] >= 0 {
            var rides: [PlannerRide] = []
            var s = tStop[k], kk = k, accessIdx = -1
            let end = Int(round[k].arr[s]) + Int(q.egress[s])
            while kk > 0 {
                let r = round[kk], l = Int(r.pLine[s]), board = Int(r.pBoard[s])
                rides.insert(PlannerRide(line: l, trip: Int(r.pTrip[s]), board: board, alight: Int(r.pAlight[s])), at: 0)
                let b = Int(lines[l].stops[board])
                let from = Int(round[kk - 1].rFrom[b]), before = Int(round[kk - 1].rRound[b])
                if before == 0 { accessIdx = q.aboard != nil ? -1 : -1 - from; break }
                s = from
                kk = before
            }
            out.append(PlannerRaw(rides: rides, accessIdx: accessIdx, egressStop: tStop[k], arr: end))
        }
        return out
    }
}
