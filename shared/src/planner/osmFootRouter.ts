import { useEffect, useState } from 'react'
import type { Journey, WalkLeg } from './plan'
import type { LngLat } from './ridePath'
import { setWalkRouter, type WalkRouter } from './walks'

/**
 * Walks from the OpenStreetMap foot router FOSSGIS runs for openstreetmap.org (OSRM), for apps without a router of their own
 * (the web, Android; iOS asks Apple Maps: WalkRouter.swift). A public service without guarantees, meant for light use:
 * - metres at a journey's ends (the table service: every pair in one request), asked by `walks.ts` for the few walks of the
 *   journeys shown, once each;
 * - the line of each walk of the one journey that is open, for its map (`useWalkPaths`). Between stops the planner still
 *   takes its metres from the schedule's own walks file.
 * Only coordinates leave the device.
 */
const BASE = 'https://routing.openstreetmap.de/routed-foot'
/** Points per table request (the server refuses large tables) */
const MAX_POINTS = 50
const WAIT_MS = 8_000

type Point = { lat: number; lon: number }
const coord = (p: Point) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`

async function ask<T>(url: string): Promise<T> {
  const control = new AbortController()
  const timer = setTimeout(() => control.abort(), WAIT_MS)
  try {
    const res = await fetch(url, { signal: control.signal })
    if (!res.ok) throw new Error(`walk router: HTTP ${res.status}`)
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

const osmFootRouter: WalkRouter = async (pairs) => {
  const out: (number | null)[] = new Array(pairs.length).fill(null)
  // Pairs in chunks: sources and destinations of a chunk, each point once
  for (let start = 0; start < pairs.length; ) {
    const src: string[] = [], dst: string[] = []
    const idx: [number, number][] = []
    let end = start
    for (; end < pairs.length; end++) {
      const a = coord(pairs[end][0]), b = coord(pairs[end][1])
      const extra = (src.includes(a) ? 0 : 1) + (dst.includes(b) ? 0 : 1)
      if (end > start && src.length + dst.length + extra > MAX_POINTS) break
      if (!src.includes(a)) src.push(a)
      if (!dst.includes(b)) dst.push(b)
      idx.push([src.indexOf(a), dst.indexOf(b)])
    }
    const sources = src.map((_, i) => i).join(';'), destinations = dst.map((_, i) => src.length + i).join(';')
    const body = await ask<{ code: string; distances?: (number | null)[][] }>(
      `${BASE}/table/v1/foot/${[...src, ...dst].join(';')}?sources=${sources}&destinations=${destinations}&annotations=distance`,
    )
    if (body.code !== 'Ok' || !body.distances) throw new Error(`walk router: ${body.code}`)
    idx.forEach(([s, d], k) => {
      const m = body.distances![s]?.[d]
      out[start + k] = m != null && m > 0 ? Math.round(m) : null
    })
    start = end
  }
  return out
}

let installed = false
/** Each app calls this once at start (not iOS: it has Apple Maps) */
export const installOsmFootRouter = () => {
  installed = true
  setWalkRouter(osmFootRouter)
}

// ---- The walks' lines, for the map

/** By pair (~1 m); null: no route (drawn straight) */
const lines = new Map<string, LngLat[] | null>()
const MAX_LINES = 200
/** After a failure (offline, the service down) no request for this long */
const RETRY_MS = 2 * 60_000
let failedAt = 0
/** A change on the spot has no line worth asking for */
const MIN_M = 30

export const walkKey = (a: Point, b: Point) => `${coord(a)}>${coord(b)}`
/** The two ends a walk is along the streets between: a metro platform's exit where it uses one, not the platform's point */
export const walkEnds = (l: WalkLeg): [Point, Point] => [l.fromExit ?? (l.from as Point), l.toExit ?? (l.to as Point)]

async function walkLine(a: Point, b: Point): Promise<LngLat[] | null | undefined> {
  const key = walkKey(a, b)
  if (lines.has(key)) return lines.get(key)
  if (!installed || Date.now() - failedAt < RETRY_MS) return undefined
  try {
    const body = await ask<{ code: string; routes?: { geometry?: { coordinates?: LngLat[] } }[] }>(
      `${BASE}/route/v1/foot/${coord(a)};${coord(b)}?overview=full&geometries=geojson`,
    )
    const way = body.code === 'Ok' ? body.routes?.[0]?.geometry?.coordinates : undefined
    // The route starts and ends on the nearest street: the ends themselves close the gap to the markers
    const line = way && way.length > 1 ? [[a.lon, a.lat] as LngLat, ...way, [b.lon, b.lat] as LngLat] : null
    if (lines.size >= MAX_LINES) lines.clear()
    lines.set(key, line)
    return line
  } catch {
    failedAt = Date.now()
    return undefined
  }
}

/**
 * The lines of a journey's walks along the streets, by `walkKey`, as they arrive (one request per walk, one at a time, each
 * asked once): a walk without one is drawn straight. `ways`: the journey's walks as a text, so that live times, which change
 * the journey every few seconds, don't ask again.
 */
export function useWalkPaths(journey: Journey): Map<string, LngLat[]> {
  // (a change inside a station is no street walk: drawn straight)
  const walks = journey.legs.flatMap((l) => (l.kind === 'walk' && l.distanceM >= MIN_M && !l.minS ? [walkEnds(l)] : []))
  const ways = walks.map(([a, b]) => walkKey(a, b)).join('|')
  const [found, setFound] = useState<{ ways: string; map: Map<string, LngLat[]> }>({ ways: '', map: new Map() })
  useEffect(() => {
    let gone = false
    const map = new Map<string, LngLat[]>()
    void (async () => {
      for (const [a, b] of walks) {
        const line = await walkLine(a, b)
        if (gone) return
        if (line) {
          map.set(walkKey(a, b), line)
          setFound({ ways, map: new Map(map) })
        }
      }
    })()
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ways])
  return found.ways === ways ? found.map : EMPTY
}
const EMPTY = new Map<string, LngLat[]>()
