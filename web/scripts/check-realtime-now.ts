// Run from web/: npx esbuild scripts/check-realtime-now.ts --bundle --platform=node --format=esm --outfile=/tmp/rt.mjs && node /tmp/rt.mjs
// Data-level test of "departures never wait for /realtime" (web): realtimeNow with a slow, a failing and a recovering /realtime.
import { installPlatform } from '@gone/shared/platform'
import { KEEP_MS, realtimeNow, resetRealtime, STALE_MS } from '@gone/shared/schedule/realtime'

installPlatform({ origin: 'http://test', wantsFresh: () => false, track: () => {} } as any)

let mode: 'slow' | 'fail' | 'ok' | 'hang' | 'old' = 'slow'
let calls = 0
// `at`: when the server fetched the feed (unix seconds); null would mean "no fresh data"
let feedAt = 1000
const body = (delay: number) => ({ v: 1, at: feedAt++, h: null, trips: [['T1', '20261126', 'R1', 10, 'S9']], u: [[0, 'S1', 3, delay, delay, null, null, 0]], c: [] })
let delay = 120
;(globalThis as any).fetch = async (url: string, init?: { signal?: AbortSignal }) => {
  calls++
  if (mode === 'fail') return { ok: false, status: 502, json: async () => ({}) }
  if (mode === 'slow') await new Promise((r) => setTimeout(r, 300))
  // A dead connection: never answers by itself, only when given up on
  if (mode === 'hang') return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
  // An answer from an older feed than the last one (a cached copy)
  if (mode === 'old') return { ok: true, status: 200, json: async () => ({ ...body(999), at: 1 }) }
  return { ok: true, status: 200, json: async () => body(delay) }
}
const assert = (c: boolean, m: string) => { if (!c) { console.log('FAIL', m); process.exit(1) } else console.log('ok  ', m) }
let realNow = Date.now
let offset = 0
Date.now = () => realNow() + offset

resetRealtime()
// 1. Cold, slow /realtime: answers at once with no deltas, then pending resolves with them
let t0 = realNow()
let a = realtimeNow(['S1'])
assert(realNow() - t0 < 20 && a.rt.updates.length === 0, 'cold start returns immediately, schedule only')
assert(!!a.pending, 'a request is pending')
// A second list asking meanwhile joins the request in flight
await new Promise((r) => setTimeout(r, 60))
const b = realtimeNow(['S1'])
assert(!!b.pending && b.rt.updates.length === 0, 'second caller joins, still no deltas')
await a.pending
assert(calls === 1, `one /realtime request for both callers (calls=${calls})`)
let c = realtimeNow(['S1'], false)
assert(c.rt.updates.length === 1 && c.rt.updates[0].departureDelay === 120, 'deltas applied once they arrive')
// 2. Refresh after 15 s: the old deltas stay applied while the new answer is out (no flash to schedule only)
offset = 15_000
delay = 240
a = realtimeNow(['S1'])
assert(a.rt.updates[0]?.departureDelay === 120 && !!a.pending, 'refresh keeps last deltas while pending')
await a.pending
c = realtimeNow(['S1'], false)
assert(c.rt.updates[0]?.departureDelay === 240, 'new deltas replace them')
// 3. /realtime fails: last good deltas kept while younger than STALE_MS, then schedule only; never throws
mode = 'fail'
offset += 15_000
a = realtimeNow(['S1'])
await a.pending
c = realtimeNow(['S1'], false)
assert(c.rt.updates[0]?.departureDelay === 240, 'failure keeps the last good deltas')
offset += STALE_MS
a = realtimeNow(['S1'])
await a.pending
c = realtimeNow(['S1'], false)
assert(c.rt.updates.length === 0, 'deltas older than STALE_MS dropped: schedule only')
const kept = realtimeNow(['S1'], false, KEEP_MS)
assert(kept.rt.updates[0]?.departureDelay === 240 && kept.updated != null, 'pages keep them for KEEP_MS, with their age')
offset += KEEP_MS
assert(realtimeNow(['S1'], false, KEEP_MS).rt.updates.length === 0, 'and no longer')
offset -= KEEP_MS
// 4. Recovers
mode = 'ok'
offset += 15_000
a = realtimeNow(['S1'])
await a.pending
assert(realtimeNow(['S1'], false).rt.updates.length === 1, 'recovers when /realtime answers again')
// 5. An answer from an older feed doesn't replace newer deltas
const held = realtimeNow(['S1'], false).rt.updates[0]?.departureDelay
mode = 'old'
offset += 15_000
a = realtimeNow(['S1'])
await a.pending
assert(realtimeNow(['S1'], false).rt.updates[0]?.departureDelay === held, 'an older answer is ignored')
// 6. A request that never answers is given up after 5 s, and the next one goes out (it doesn't join the dead one)
mode = 'hang'
offset += 15_000
t0 = realNow()
calls = 0
a = realtimeNow(['S1'])
await a.pending
const waited = realNow() - t0
assert(waited > 4000 && waited < 7000, `a hung request is given up (${waited} ms)`)
assert(realtimeNow(['S1'], false).rt.updates[0]?.departureDelay === held, 'the last deltas stay meanwhile')
mode = 'ok'
a = realtimeNow(['S1'])
assert(!!a.pending, 'the next request goes out')
await a.pending
assert(calls === 2 && realtimeNow(['S1'], false).rt.updates[0]?.departureDelay === delay, 'and its answer applies')
console.log('all passed')
