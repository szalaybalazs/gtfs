import { INF } from './bounds'
import type { Line, Network, Timetable } from './network'

/**
 * RAPTOR (Delling, Pajor, Werneck 2012): round k finds the earliest arrival at every stop using exactly k rides, by scanning
 * each line once from the first stop reached in the round before. Returns one journey per number of rides that arrives earlier
 * than every journey with fewer rides (Pareto: arrival, rides).
 *
 * Two labels per stop and round:
 * - `arr`: when a vehicle gets you there (what egress and the next walk start from);
 * - `ready`: when you can board there, i.e. arrival + slack at the same stop, or arrival elsewhere + walk + slack.
 * Walks are one footpath long (no walk after a walk), and the origin and destination are reached on foot only.
 */

export type RawRide = { line: number; trip: number; board: number; alight: number }
export type RawJourney = { rides: RawRide[]; accessIdx: number; egressStop: number; arr: number }

export type Workspace = {
  n: number
  rounds: number
  arr: Int32Array[]
  pLine: Int32Array[]
  pTrip: Int32Array[]
  pBoard: Int32Array[]
  pAlight: Int32Array[]
  ready: Int32Array[]
  rFrom: Int32Array[]
  rRound: Int8Array[]
  bestArr: Int32Array
  marked: Uint8Array
  qPos: Int32Array
  /** route scans and footpaths relaxed since the counters were last reset (for measurements) */
  scans: number
  runs: number
}

const MAX_ROUNDS = 8

export function workspace(net: Network, tt: Timetable): Workspace {
  let ws = net.ws as Workspace | null
  if (!ws || ws.n !== net.n) {
    const mk = () => Array.from({ length: MAX_ROUNDS + 1 }, () => new Int32Array(net.n))
    ws = { n: net.n, rounds: MAX_ROUNDS, arr: mk(), pLine: mk(), pTrip: mk(), pBoard: mk(), pAlight: mk(), ready: mk(), rFrom: mk(), rRound: Array.from({ length: MAX_ROUNDS + 1 }, () => new Int8Array(net.n)), bestArr: new Int32Array(net.n), marked: new Uint8Array(net.n), qPos: new Int32Array(0), scans: 0, runs: 0 }
    net.ws = ws
  }
  if (ws.qPos.length < tt.lines.length) ws.qPos = new Int32Array(tt.lines.length).fill(-1)
  return ws
}

/** First trip of the line leaving position `i` at or after `t` (-1: none) */
export function earliestTrip(line: Line, i: number, t: number): number {
  let lo = 0, hi = line.n
  const { start, dep } = line
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (start[mid] + dep[mid][i] >= t) hi = mid
    else lo = mid + 1
  }
  return lo < line.n ? lo : -1
}
/** Last trip of the line arriving at position `i` at or before `t` (-1: none) */
export function latestTrip(line: Line, i: number, t: number): number {
  let lo = 0, hi = line.n
  const { start, arr } = line
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (start[mid] + arr[mid][i] <= t) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

export type RunInput = {
  tt: Timetable
  /** departure, seconds from the query day's midnight */
  t0: number
  accessStops: ArrayLike<number>
  /** walking seconds origin -> access stop */
  accessSec: ArrayLike<number>
  /** per stop: walking seconds to the destination, INF when it is not an egress stop */
  egress: Int32Array
  /** transfer walking pace: seconds per straight-line metre (detour included) */
  secPerM: number
  /** the detour factor in secPerM: footpaths with a known walk cost walk / detour x secPerM (network.ts fpMetres) */
  detour: number
  /** spare seconds required before boarding after a walk / at the stop you arrived at */
  slackWalk: number
  slackSame: number
  maxTransferM: number
  maxRides: number
  /** per stop: a lower bound on the seconds to the destination (null: none) */
  lb: Int32Array | null
  /** per line: 1 = not to be used */
  banned: Uint8Array | null
  /** only journeys arriving before this are wanted */
  bound?: number
  /**
   * already on this trip, past the stop at `board` (T-81): it is every journey's first ride, and nothing is walked to first
   * (`accessStops` is not used). Its stops from `board` on are reached at its own times, none before `t0`.
   */
  aboard?: RawRide | null
}

export function raptor(net: Network, ws: Workspace, q: RunInput): RawJourney[] {
  const { tt, lb, banned, egress, secPerM, slackWalk, slackSame, maxTransferM, detour } = q
  const { lines, slOff, slLine, slPos } = tt
  const { fpOff, fpTo, fpDist, fpWalk, fpAdd, fpMin } = net
  const rounds = Math.min(q.maxRides, ws.rounds)
  const { bestArr, marked, qPos } = ws
  bestArr.fill(INF)
  ws.runs++
  let targetBest = q.bound ?? INF
  const tStop = new Int32Array(rounds + 1).fill(-1)
  let mark: number[] = []
  const ready0 = ws.ready[0], from0 = ws.rFrom[0]
  ready0.fill(INF)
  ws.rRound[0].fill(0)
  const aboard = q.aboard ?? null
  for (let a = 0; !aboard && a < q.accessStops.length; a++) {
    const s = q.accessStops[a]
    const r = q.t0 + q.accessSec[a] + slackWalk
    if (r < ready0[s]) {
      ready0[s] = r
      from0[s] = -1 - a
      if (!marked[s]) {
        marked[s] = 1
        mark.push(s)
      }
    }
  }
  const queue: number[] = []
  const improved: number[] = []
  for (let k = 1; k <= rounds && (mark.length || (k === 1 && aboard)); k++) {
    const prev = ws.ready[k - 1]
    const ready = ws.ready[k], rFrom = ws.rFrom[k], rRound = ws.rRound[k]
    ready.set(prev)
    rFrom.set(ws.rFrom[k - 1])
    rRound.set(ws.rRound[k - 1])
    const arr = ws.arr[k], pLine = ws.pLine[k], pTrip = ws.pTrip[k], pBoard = ws.pBoard[k], pAlight = ws.pAlight[k]
    arr.fill(INF)
    queue.length = 0
    for (const s of mark) {
      marked[s] = 0
      for (let j = slOff[s]; j < slOff[s + 1]; j++) {
        const l = slLine[j]
        if (banned && banned[l]) continue
        const p = slPos[j]
        if (qPos[l] < 0) {
          qPos[l] = p
          queue.push(l)
        } else if (p < qPos[l]) qPos[l] = p
      }
    }
    improved.length = 0
    if (k === 1 && aboard) {
      const { stops, flags, start, arr: tArr } = lines[aboard.line], t = aboard.trip
      for (let i = aboard.board + 1; i < stops.length; i++) {
        const s = stops[i], a = Math.max(q.t0, start[t] + tArr[t][i])
        if ((flags[i] & 3) === 1 || s === stops[aboard.board] || a >= bestArr[s] || a + (lb ? lb[s] : 0) >= targetBest) continue
        improved.push(s)
        arr[s] = bestArr[s] = a
        pLine[s] = aboard.line
        pTrip[s] = t
        pBoard[s] = aboard.board
        pAlight[s] = i
        const e = egress[s]
        if (e < INF && a + e < targetBest) {
          targetBest = a + e
          tStop[k] = s
        }
      }
    }
    for (const l of queue) {
      const line = lines[l]
      const p0 = qPos[l]
      qPos[l] = -1
      const { stops, flags, start, arr: tArr, dep: tDep } = line
      const last = stops.length - 1
      let t = -1, board = -1
      ws.scans++
      for (let i = p0; i <= last; i++) {
        const s = stops[i]
        // (not back at the stop it was boarded at: a loop's second call there is no ride)
        if (t >= 0 && (flags[i] & 3) !== 1 && s !== stops[board]) {
          const a = start[t] + tArr[t][i]
          if (a < bestArr[s] && a + (lb ? lb[s] : 0) < targetBest) {
            if (arr[s] === INF) improved.push(s)
            arr[s] = a
            bestArr[s] = a
            pLine[s] = l
            pTrip[s] = t
            pBoard[s] = board
            pAlight[s] = i
            const e = egress[s]
            if (e < INF && a + e < targetBest) {
              targetBest = a + e
              tStop[k] = s
            }
          }
        }
        const rp = prev[s]
        if (rp < INF && i < last && flags[i] >> 2 !== 1 && (t < 0 || rp <= start[t] + tDep[t][i])) {
          const t2 = earliestTrip(line, i, rp)
          if (t2 >= 0 && (t < 0 || t2 < t)) {
            t = t2
            board = i
          }
        }
      }
    }
    mark = []
    for (const s of improved) {
      const a = arr[s]
      if (a + slackSame < ready[s]) {
        ready[s] = a + slackSame
        rFrom[s] = s
        rRound[s] = k
        if (!marked[s]) {
          marked[s] = 1
          mark.push(s)
        }
      }
      for (let j = fpOff[s]; j < fpOff[s + 1]; j++) {
        const w = fpWalk[j]
        if (w < 0 || fpDist[j] > maxTransferM) continue
        const p = fpTo[j]
        // (a metro exit's seconds on top, a change inside a station at least its own: network.ts fpSeconds)
        const at = a + Math.max(fpMin[j], Math.ceil((w > 0 ? w / detour : fpDist[j]) * secPerM) + fpAdd[j])
        if (at + slackWalk < ready[p] && at + (lb ? lb[p] : 0) < targetBest) {
          ready[p] = at + slackWalk
          rFrom[p] = s
          rRound[p] = k
          if (!marked[p]) {
            marked[p] = 1
            mark.push(p)
          }
        }
      }
    }
  }
  for (const s of mark) marked[s] = 0
  const out: RawJourney[] = []
  for (let k = 1; k <= rounds; k++) {
    if (tStop[k] < 0) continue
    const rides: RawRide[] = []
    let s = tStop[k], kk = k, accessIdx = -1
    const end = ws.arr[k][s] + egress[s]
    while (kk > 0) {
      const l = ws.pLine[kk][s], board = ws.pBoard[kk][s]
      rides.unshift({ line: l, trip: ws.pTrip[kk][s], board, alight: ws.pAlight[kk][s] })
      const b = lines[l].stops[board]
      const from = ws.rFrom[kk - 1][b], round = ws.rRound[kk - 1][b]
      if (round === 0) {
        accessIdx = aboard ? -1 : -1 - from
        break
      }
      s = from
      kk = round
    }
    out.push({ rides, accessIdx, egressStop: tStop[k], arr: end })
  }
  return out
}
