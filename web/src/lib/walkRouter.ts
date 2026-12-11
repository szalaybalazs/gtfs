import { setWalkRouter, type WalkRouter } from '@gone/shared/planner/walks'

/**
 * Walks at a journey's ends (from the origin to the first stop, from the last stop to the destination, walking all the way),
 * measured by the OpenStreetMap foot router FOSSGIS runs for openstreetmap.org (OSRM's table service: every pair in one
 * request). A public service without guarantees, meant for light use: the shared code asks only for the few walks of the
 * journeys shown, once each (shared/src/planner/walks.ts). Between stops the schedule's own walks file is used.
 */
const BASE = 'https://routing.openstreetmap.de/routed-foot/table/v1/foot/'
/** Points per request (the server refuses large tables) */
const MAX_POINTS = 50

type Point = { lat: number; lon: number }
const coord = (p: Point) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`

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
    const res = await fetch(`${BASE}${[...src, ...dst].join(';')}?sources=${sources}&destinations=${destinations}&annotations=distance`, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw new Error(`walk router: HTTP ${res.status}`)
    const body = (await res.json()) as { code: string; distances?: (number | null)[][] }
    if (body.code !== 'Ok' || !body.distances) throw new Error(`walk router: ${body.code}`)
    idx.forEach(([s, d], k) => {
      const m = body.distances![s]?.[d]
      out[start + k] = m != null && m > 0 ? Math.round(m) : null
    })
    start = end
  }
  return out
}

export const installWalkRouter = () => setWalkRouter(osmFootRouter)
