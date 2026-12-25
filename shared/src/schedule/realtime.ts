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
/**
 * Deltas this old still apply while a newer answer is out or /realtime fails; older ones are dropped (schedule only). Pages
 * keep the last known for 10 min (it beats the timetable, and their age is shown); plans go by STALE_MS. As iOS. In memory
 * only: closing the app clears live times.
 */
export const KEEP_MS = 600_000
export const STALE_MS = 90_000
/**
 * A request that hasn't answered by now is given up (a dead connection after a network change would otherwise hold its stops
 * "in flight" until the socket dies, and every list would wait on it). `fresh=1` makes the server wait for BKK, up to 5 s.
 * The same limits as iOS (ScheduleFiles.swift).
 */
const TIMEOUT_MS = 5_000
const FRESH_TIMEOUT_MS = 8_000

/** /realtime only knows BKK's feed: stops only trains or Volán serve are never asked for (the schedule store says which) */
let known: (stopIds: string[]) => string[] = (stopIds) => stopIds
export function limitRealtime(to: (stopIds: string[]) => string[]) {
  known = to
}

/** `at`: when the answer came (device clock, ms); `feedAt`: when the server fetched the feed it is from (its clock, s) */
type StopEntry = { at: number; feedAt: number; updates: RtUpdate[] }
const byStop = new Map<string, StopEntry>()
const lastAsked = new Map<string, number>()
let cancelled = new Map<string, (string | null)[]>()
let cancelledFeedAt = 0
/** When the cancellations came (device clock, ms): like the deltas they stop applying after STALE_MS */
let cancelledAt = 0
let pending: { stops: Set<string>; done: Promise<void> } | null = null
/** Stops whose request is out (a cold /realtime can take seconds): asking again joins it instead of sending another. */
const inFlight = new Map<string, Promise<void>>()

async function fetchBody(stops: string[]): Promise<RealtimeResponse> {
  const fresh = platform().wantsFresh('realtime')
  const giveUp = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // The race ends the wait even where the runtime's fetch ignores the signal
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      giveUp.abort()
      reject(new Error('realtime: timed out'))
    }, fresh ? FRESH_TIMEOUT_MS : TIMEOUT_MS)
  })
  const answer = (async () => {
    const res = await fetch(`${platform().origin}/realtime?stops=${stops.map(encodeURIComponent).join(',')}${fresh ? '&fresh=1' : ''}`, { signal: giveUp.signal })
    if (!res.ok) throw new Error(`realtime: HTTP ${res.status}`)
    return (await res.json()) as RealtimeResponse
  })()
  // Given up on: its late failure is nobody's to handle
  answer.catch(() => {})
  try {
    return await Promise.race([answer, late])
  } finally {
    clearTimeout(timer)
  }
}

async function fetchChunk(stops: string[]) {
  const body = await fetchBody(stops)
  if (body.v !== 1) throw new Error('realtime: unsupported response')
  // No fresh feed on the server: says nothing about delays, so the last deltas stay
  if (body.at == null) throw new Error('realtime: no data')
  const now = Date.now()
  const trips: RtTrip[] = body.trips.map(([tripId, startDate, routeId, lastSeq, lastStopId]) => ({ tripId, startDate, routeId, lastSeq, lastStopId }))
  const fresh = new Map<string, RtUpdate[]>(stops.map((s) => [s, []]))
  for (const [ti, stopId, seq, ad, dd, at, dt, sk] of body.u)
    fresh.get(stopId)?.push({ trip: trips[ti], stopId, seq, arrivalDelay: ad, departureDelay: dd, arrivalTime: at, departureTime: dt, skipped: sk === 1 })
  // An answer from an older feed than the one held (a cached one landing after a `fresh=1` one, a chunk overtaken by the
  // next cycle's) says nothing new: the newer deltas stay, and their age isn't reset
  const feedAt = body.at
  for (const [s, updates] of fresh) {
    const held = byStop.get(s)
    if (held && held.feedAt > feedAt && now - held.at <= KEEP_MS) continue
    byStop.set(s, { at: now, feedAt, updates })
  }
  // Cancellations come whole with every response: the latest feed's win
  if (feedAt < cancelledFeedAt) return
  const c = new Map<string, (string | null)[]>()
  for (const [tripId, date] of body.c) c.set(tripId, [...(c.get(tripId) ?? []), date])
  cancelled = c
  cancelledFeedAt = feedAt
  cancelledAt = now
}

/** `now`: without the batching wait (in Android's background JavaScript's timers stand still) */
function request(stops: string[], now = false): Promise<void> {
  if (pending && !now) {
    stops.forEach((s) => pending!.stops.add(s))
    return pending.done
  }
  const batch = { stops: new Set(stops), done: Promise.resolve() }
  batch.done = (now ? Promise.resolve() : new Promise<void>((r) => setTimeout(r, BATCH_MS))).then(async () => {
    if (pending === batch) pending = null
    const now = Date.now()
    for (const [s, t] of lastAsked) {
      if (now - t > ACTIVE_MS) {
        lastAsked.delete(s)
        // Nobody shows it any more, and its deltas are too old to be used again
        if (now - (byStop.get(s)?.at ?? 0) > KEEP_MS) byStop.delete(s)
      } else if (now - (byStop.get(s)?.at ?? 0) > REFRESH_AFTER_MS && !inFlight.has(s)) batch.stops.add(s)
    }
    const all = [...batch.stops].sort()
    const chunks: string[][] = []
    for (let i = 0; i < all.length; i += MAX_STOPS) chunks.push(all.slice(i, i + MAX_STOPS))
    // A failed chunk leaves its stops' last deltas in place (used while younger than KEEP_MS)
    const done = Promise.allSettled(chunks.map(fetchChunk)).then(() => undefined)
    for (const s of all) inFlight.set(s, done)
    await done
    for (const s of all) if (inFlight.get(s) === done) inFlight.delete(s)
  })
  if (!now) pending = batch
  return batch.done
}

/**
 * Realtime deltas for these stops as they are now, without waiting: the last answer for each stop while it is younger than
 * `keep` (none for a stop never answered, or answered too long ago). When some stop's deltas are older than FRESH_MS a
 * request goes out (shared and batched; 'now': at once, on its own) unless `ask` is false; `pending` settles when it has answered or failed, and the
 * caller then reads again. Departures never wait for /realtime: the schedule shows first, deltas apply when they come.
 */
export function realtimeNow(stopIds: string[], ask: boolean | 'now' = true, keep = STALE_MS): { rt: Realtime; pending: Promise<void> | null; /** when the newest of these answers came (ms) */ at: number | null; /** when the newest feed shown was sent (ms): what a page's age counts from */ updated: number | null } {
  const now = Date.now()
  const stops = known([...new Set(stopIds)])
  let pending: Promise<void> | null = null
  if (ask) {
    stops.forEach((s) => lastAsked.set(s, now))
    const stale = stops.filter((s) => now - (byStop.get(s)?.at ?? 0) > FRESH_MS)
    if (stale.length) {
      const out = stale.filter((s) => !inFlight.has(s))
      const waits = [...new Set(stale.map((s) => inFlight.get(s)).filter((p): p is Promise<void> => !!p))]
      if (out.length) waits.push(request(out, ask === 'now'))
      pending = Promise.all(waits).then(() => undefined)
    }
  }
  const updates = stops.flatMap((s) => {
    const e = byStop.get(s)
    return e && now - e.at <= keep ? e.updates : []
  })
  const newest = Math.max(0, ...stops.map((s) => byStop.get(s)?.at ?? 0))
  const at = updates.length ? newest : null
  const feeds = stops.flatMap((s) => {
    const e = byStop.get(s)
    return e && now - e.at <= keep ? [e.feedAt * 1000] : []
  })
  const byTripStop = new Map<string, RtUpdate[]>()
  for (const u of updates) {
    const k = `${u.trip.tripId}|${u.stopId}`
    const list = byTripStop.get(k)
    if (list) list.push(u)
    else byTripStop.set(k, [u])
  }
  // Cancellations age like the deltas: offline for a day, yesterday's cancelled trip isn't hidden today
  return { rt: { updates, byTripStop, cancelled: now - cancelledAt <= keep ? cancelled : NONE, stops: new Set(stops) }, pending, at, updated: feeds.length ? Math.max(...feeds) : null }
}

const NONE = new Map<string, (string | null)[]>()

/** For tests: forget every answer. */
export function resetRealtime() {
  byStop.clear()
  lastAsked.clear()
  inFlight.clear()
  cancelled = new Map()
  cancelledFeedAt = 0
  cancelledAt = 0
  pending = null
}
