/**
 * Which vehicle the phone is on (T-82; no state): the vehicles' reported positions against where the phone was at the same moments.
 * A report is about 15 s old when it gets here and a new one comes about every 12 s, so a moving vehicle is compared with the phone's
 * track at the report's own time, never with where the phone is now. Mirrors iOS (Models/Planner/VehicleMatch.swift, checked there by
 * app/parity/vehicle/run.sh): keep them in step. Times in seconds.
 */

export type PhoneFix = { time: number; lat: number; lon: number; accuracy: number; /** m/s; null: not known */ speed: number | null; /** degrees from north; null: not known */ course: number | null }
export type VehicleFix = { time: number; lat: number; lon: number; bearing: number | null }
export type Match = { id: string; /** 0 is a perfect fit; about 1 is as close as such data gets */ cost: number; /** between them at the newest report, m */ metres: number }

/** Further than this from the phone at any report: not this one */
const FAR = 400
/** The antenna may be at the other end of an articulated tram, and both positions are off by some metres */
const APART = 20
/** Reports carry times that are off by some seconds: a fast vehicle may seem this long ahead or behind */
const CLOCK_S = 6
/** A report from before the first of the phone's fixes is compared with where the phone must have been, this long before at most */
const BACK_S = 25
/** Slower than this neither heading says anything */
const MOVING = 3
/** What isn't worth listing: this bad a fit, or this far off at the newest report */
const LIMIT = 12, NEAR = 200

const RAD = Math.PI / 180
type Origin = { lat: number; lon: number }
const metres = (p: Origin, o: Origin): [number, number] => [(p.lon - o.lon) * 111_195 * Math.cos(o.lat * RAD), (p.lat - o.lat) * 111_195]

/** Where the phone was at `t`, in metres from `o` (null: too long before its first fix) */
function phone(track: PhoneFix[], t: number, o: Origin): { x: number; y: number; speed: number | null; course: number | null; unsure: number } | null {
  if (!track.length) return null
  const first = track[0], last = track[track.length - 1]
  if (t < first.time || t > last.time) {
    const f = t < first.time ? first : last, dt = t - f.time, [x, y] = metres(f, o)
    if (Math.abs(dt) > BACK_S) return null
    const v = f.speed
    if (v == null || (v >= 1 && f.course == null)) return { x, y, speed: null, course: null, unsure: f.accuracy + 8 * Math.abs(dt) }
    const c = (f.course ?? 0) * RAD
    // (it may have been braking, or turned a corner)
    return { x: x + Math.sin(c) * v * dt, y: y + Math.cos(c) * v * dt, speed: v, course: f.course, unsure: f.accuracy + (1 + 0.35 * v) * Math.abs(dt) }
  }
  if (track.length < 2) {
    const [x, y] = metres(first, o)
    return { x, y, speed: first.speed, course: first.course, unsure: first.accuracy }
  }
  const i = Math.max(1, track.findIndex((f) => f.time >= t))
  const a = track[i - 1], b = track[i], [ax, ay] = metres(a, o), [bx, by] = metres(b, o), k = b.time > a.time ? (t - a.time) / (b.time - a.time) : 1
  return { x: ax + (bx - ax) * k, y: ay + (by - ay) * k, speed: b.speed ?? a.speed, course: b.course ?? a.course, unsure: Math.max(a.accuracy, b.accuracy) }
}

/** The vehicles that fit the phone's track, the best first. `track` and each vehicle's reports in time order */
export function rankVehicles(track: PhoneFix[], vehicles: Map<string, VehicleFix[]>): Match[] {
  const o = track[track.length - 1]
  if (!o) return []
  const out: Match[] = []
  next: for (const [id, fixes] of vehicles) {
    let sum = 0, n = 0, off = Infinity
    for (const f of fixes) {
      const p = phone(track, f.time, o)
      if (!p) continue
      const [x, y] = metres(f, o), dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy)
      if (d > FAR) continue next
      off = d
      const wide = Math.hypot(APART, p.unsure), v = p.speed ?? 0
      let cost = (d * d) / (wide * wide)
      if (v >= MOVING && p.course != null) {
        // Along the way a wrong clock counts for metres; across it nothing excuses them
        const c = p.course * RAD, along = dx * Math.sin(c) + dy * Math.cos(c), across = dx * Math.cos(c) - dy * Math.sin(c), long = wide + CLOCK_S * v
        cost = (along * along) / (long * long) + (across * across) / (wide * wide)
        if (f.bearing != null) {
          const turn = Math.abs(((f.bearing - p.course + 540) % 360) - 180)
          cost += Math.min(6, (turn * turn) / (35 * 35))
        }
      }
      sum += cost
      n++
    }
    if (!n) continue
    // (one report says less than several)
    const cost = sum / n + 0.7 / n
    if (cost < LIMIT && off < NEAR) out.push({ id, cost, metres: off })
  }
  return out.sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : 1))
}

/** The first fits, and clearly better than the next */
export const isSure = (found: Match[]) => found.length > 0 && found[0].cost < 2.5 && (found.length < 2 || found[1].cost - found[0].cost > 2)
