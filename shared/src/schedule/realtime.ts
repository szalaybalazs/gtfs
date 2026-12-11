import { platform } from '../platform'
import type { Realtime, RealtimeResponse, RtTrip, RtUpdate } from './engine'

/**
 * One /realtime request for every stop that needs fresh deltas (favourites, nearby, a stop page…), instead of one per list.
 * - A caller asking within BATCH_MS of another joins its request; the request also refreshes every stop asked for in the
 *   last ACTIVE_MS that is older than REFRESH_AFTER_MS, so lists on different timers converge on one request per cycle.
 * - Stops whose deltas are younger than FRESH_MS are answered from memory.
 * - Stop lists are sorted and cut into chunks of 60 (the server's limit), so the same set gives the same URLs (CloudFront).
 */
const BATCH_MS = 40
const FRESH_MS = 8_000
const REFRESH_AFTER_MS = 4_000
const ACTIVE_MS = 30_000
const MAX_STOPS = 60
/** Deltas this old still apply while a newer answer is out or /realtime fails; older ones are dropped (schedule only). */
export const STALE_MS = 90_000

/** /realtime only knows BKK's feed: stops only trains or Volán serve are never asked for (the schedule store says which) */
let known: (stopIds: string[]) => string[] = (stopIds) => stopIds
export function limitRealtime(to: (stopIds: string[]) => string[]) {
  known = to
}

type StopEntry = { at: number; updates: RtUpdate[] }
const byStop = new Map<string, StopEntry>()
const lastAsked = new Map<string, number>()
let cancelled = new Map<string, (string | null)[]>()
let pending: { stops: Set<string>; done: Promise<void> } | null = null
/** Stops whose request is out (a cold /realtime can take seconds): asking again joins it instead of sending another. */
const inFlight = new Map<string, Promise<void>>()

async function fetchChunk(stops: string[]) {
  const res = await fetch(`${platform().origin}/realtime?stops=${stops.map(encodeURIComponent).join(',')}${platform().wantsFresh('realtime') ? '&fresh=1' : ''}`)
  if (!res.ok) throw new Error(`realtime: HTTP ${res.status}`)
  const body = (await res.json()) as RealtimeResponse
  if (body.v !== 1) throw new Error('realtime: unsupported response')
  // No fresh feed on the server: says nothing about delays, so the last deltas stay
  if (body.at == null) throw new Error('realtime: no data')
  const now = Date.now()
  const trips: RtTrip[] = body.trips.map(([tripId, startDate, routeId, lastSeq, lastStopId]) => ({ tripId, startDate, routeId, lastSeq, lastStopId }))
  const fresh = new Map<string, RtUpdate[]>(stops.map((s) => [s, []]))
  for (const [ti, stopId, seq, ad, dd, at, dt, sk] of body.u)
    fresh.get(stopId)?.push({ trip: trips[ti], stopId, seq, arrivalDelay: ad, departureDelay: dd, arrivalTime: at, departureTime: dt, skipped: sk === 1 })
  for (const [s, updates] of fresh) byStop.set(s, { at: now, updates })
  // Cancellations come whole with every response: the latest wins
  const c = new Map<string, (string | null)[]>()
  for (const [tripId, date] of body.c) c.set(tripId, [...(c.get(tripId) ?? []), date])
  cancelled = c
}

function request(stops: string[]): Promise<void> {
  if (pending) {
    stops.forEach((s) => pending!.stops.add(s))
    return pending.done
  }
  const batch = { stops: new Set(stops), done: Promise.resolve() }
  batch.done = new Promise<void>((r) => setTimeout(r, BATCH_MS)).then(async () => {
    pending = null
    const now = Date.now()
    for (const [s, t] of lastAsked) {
      if (now - t > ACTIVE_MS) lastAsked.delete(s)
      else if (now - (byStop.get(s)?.at ?? 0) > REFRESH_AFTER_MS) batch.stops.add(s)
    }
    const all = [...batch.stops].sort()
    const chunks: string[][] = []
    for (let i = 0; i < all.length; i += MAX_STOPS) chunks.push(all.slice(i, i + MAX_STOPS))
    // A failed chunk leaves its stops' last deltas in place (used while younger than STALE_MS)
    const done = Promise.allSettled(chunks.map(fetchChunk)).then(() => undefined)
    for (const s of all) inFlight.set(s, done)
    await done
    for (const s of all) if (inFlight.get(s) === done) inFlight.delete(s)
  })
  pending = batch
  return batch.done
}

/**
 * Realtime deltas for these stops as they are now, without waiting: the last answer for each stop while it is younger than
 * STALE_MS (none for a stop never answered, or answered too long ago). When some stop's deltas are older than FRESH_MS a
 * request goes out (shared and batched) unless `ask` is false; `pending` settles when it has answered or failed, and the
 * caller then reads again. Departures never wait for /realtime: the schedule shows first, deltas apply when they come.
 */
export function realtimeNow(stopIds: string[], ask = true): { rt: Realtime; pending: Promise<void> | null; /** when the newest of these answers came (ms) */ at: number | null } {
  const now = Date.now()
  const stops = known([...new Set(stopIds)])
  let pending: Promise<void> | null = null
  if (ask) {
    stops.forEach((s) => lastAsked.set(s, now))
    const stale = stops.filter((s) => now - (byStop.get(s)?.at ?? 0) > FRESH_MS)
    if (stale.length) {
      const out = stale.filter((s) => !inFlight.has(s))
      const waits = [...new Set(stale.map((s) => inFlight.get(s)).filter((p): p is Promise<void> => !!p))]
      if (out.length) waits.push(request(out))
      pending = Promise.all(waits).then(() => undefined)
    }
  }
  const updates = stops.flatMap((s) => {
    const e = byStop.get(s)
    return e && now - e.at <= STALE_MS ? e.updates : []
  })
  const newest = Math.max(0, ...stops.map((s) => byStop.get(s)?.at ?? 0))
  const at = updates.length ? newest : null
  const byTripStop = new Map<string, RtUpdate[]>()
  for (const u of updates) {
    const k = `${u.trip.tripId}|${u.stopId}`
    const list = byTripStop.get(k)
    if (list) list.push(u)
    else byTripStop.set(k, [u])
  }
  return { rt: { updates, byTripStop, cancelled, stops: new Set(stops) }, pending, at }
}

/** For tests: forget every answer. */
export function resetRealtime() {
  byStop.clear()
  lastAsked.clear()
  inFlight.clear()
  cancelled = new Map()
  pending = null
}
