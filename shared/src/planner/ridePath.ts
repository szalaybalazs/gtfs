/**
 * A ride's way on the map, cut from the stored line shapes (`schedule/lines`, Volán's `schedule/regional`): the line's own
 * path where the file has it (BKK, HÉV), else the network its kind runs on (trains, Volán). Stop by stop, so a trip that
 * leaves its line's usual way only falls back to a straight stretch there. Mirrored by iOS `RidePath.swift`.
 */
export type LngLat = [number, number]
export type PathLine = { routeId?: string; type?: string; kind?: string; points: LngLat[]; box: [number, number, number, number] }

/** Stops lie beside the line: the kerb, or a metro station's entrance */
const NEAR_M = 150
const M_LAT = 111_200
const M_LON = M_LAT * Math.cos((47.5 * Math.PI) / 180)

/** The GeoJSON texts' lines, each stretch on its own */
export function pathLines(texts: (string | null | undefined)[]): PathLine[] {
  const out: PathLine[] = []
  for (const text of texts) {
    if (!text) continue
    for (const f of JSON.parse(text).features as { properties: PathLine | null; geometry: { type: string; coordinates: LngLat[] | LngLat[][] } }[]) {
      const parts = (f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates]) as LngLat[][]
      for (const points of parts) {
        const box: PathLine['box'] = [Infinity, Infinity, -Infinity, -Infinity]
        for (const [x, y] of points) {
          if (x < box[0]) box[0] = x
          if (y < box[1]) box[1] = y
          if (x > box[2]) box[2] = x
          if (y > box[3]) box[3] = y
        }
        out.push({ routeId: f.properties?.routeId, type: f.properties?.type, kind: f.properties?.kind, points, box })
      }
    }
  }
  return out
}

type Near = { seg: number; along: number; off: number; at: LngLat }

/** Where a line passes a point: the nearest spot of every pass within `limit` metres (a loop passes twice) */
function passes(line: PathLine, p: LngLat, limit = NEAR_M): Near[] {
  const dx = limit / M_LON, dy = limit / M_LAT
  if (p[0] < line.box[0] - dx || p[0] > line.box[2] + dx || p[1] < line.box[1] - dy || p[1] > line.box[3] + dy) return []
  const out: Near[] = []
  let along = 0
  let best: Near | null = null
  for (let i = 1; i < line.points.length; i++) {
    const [ax, ay] = line.points[i - 1], [bx, by] = line.points[i]
    const ux = (bx - ax) * M_LON, uy = (by - ay) * M_LAT
    const vx = (p[0] - ax) * M_LON, vy = (p[1] - ay) * M_LAT
    const len = Math.hypot(ux, uy)
    const t = len ? Math.min(1, Math.max(0, (vx * ux + vy * uy) / (len * len))) : 0
    const off = Math.hypot(vx - t * ux, vy - t * uy)
    if (off <= limit) {
      if (!best || off < best.off) best = { seg: i - 1, along: along + t * len, off, at: [ax + t * (bx - ax), ay + t * (by - ay)] }
    } else if (best) {
      out.push(best)
      best = null
    }
    along += len
  }
  if (best) out.push(best)
  return out
}

/** The stretch from a to b on the line that fits best: close to both stops and not a long way round */
function stretch(lines: PathLine[], a: LngLat, b: LngLat, bothWays: boolean, reach = NEAR_M): LngLat[] | null {
  const straight = Math.hypot((b[0] - a[0]) * M_LON, (b[1] - a[1]) * M_LAT)
  let best: { cost: number; line: PathLine; from: Near; to: Near } | null = null
  for (const line of lines) {
    const from = passes(line, a, reach)
    if (!from.length) continue
    const to = passes(line, b, reach)
    for (const f of from) for (const t of to) {
      if (!bothWays && t.along < f.along) continue
      const length = Math.abs(t.along - f.along)
      if (length > straight * 2.5 + 400) continue
      const cost = f.off + t.off + 0.2 * Math.max(0, length - straight)
      if (!best || cost < best.cost) best = { cost, line, from: f, to: t }
    }
  }
  if (!best) return null
  const { line, from, to } = best
  const mid = to.along >= from.along ? line.points.slice(from.seg + 1, to.seg + 1) : line.points.slice(to.seg + 1, from.seg + 1).reverse()
  return [from.at, ...mid, to.at]
}

/** Pieces of a network are drawn up to this far from the one they branch off (the server's `cell`, with room) */
const JOIN_M = 160

/** The shortest way from a to b through a network whose roads or tracks are drawn in pieces */
function through(lines: PathLine[], a: LngLat, b: LngLat, reach: number): LngLat[] | null {
  const metres = (p: LngLat, q: LngLat) => Math.hypot((q[0] - p[0]) * M_LON, (q[1] - p[1]) * M_LAT)
  const straight = metres(a, b)
  const room = 2000 + straight * 0.2
  const box = [Math.min(a[0], b[0]) - room / M_LON, Math.min(a[1], b[1]) - room / M_LAT, Math.max(a[0], b[0]) + room / M_LON, Math.max(a[1], b[1]) + room / M_LAT]
  const near = lines.filter((l) => l.box[0] <= box[2] && l.box[2] >= box[0] && l.box[1] <= box[3] && l.box[3] >= box[1])
  const nodes: LngLat[] = [], edges: [number, number][][] = [], ids = new Map<string, number>()
  const node = (p: LngLat) => {
    const key = `${Math.round(p[0] * 1e5)} ${Math.round(p[1] * 1e5)}`
    let n = ids.get(key)
    if (n === undefined) {
      ids.set(key, (n = nodes.length))
      nodes.push(p)
      edges.push([])
    }
    return n
  }
  const link = (m: number, n: number, d: number) => {
    edges[m].push([n, d])
    edges[n].push([m, d])
  }
  for (const l of near) for (let i = 1; i < l.points.length; i++) link(node(l.points[i - 1]), node(l.points[i]), metres(l.points[i - 1], l.points[i]))
  /** A point's links to the lines passing it; what lies beside a line costs more than what lies on it */
  const join = (p: LngLat, self: PathLine | null, limit: number) => {
    const n = node(p)
    for (const l of near) {
      if (l === self) continue
      for (const at of passes(l, p, limit)) {
        const m = node(at.at)
        if (m !== n) link(n, m, at.off * 2)
        for (const q of [l.points[at.seg], l.points[at.seg + 1]]) if (node(q) !== m) link(m, node(q), metres(at.at, q))
      }
    }
    return n
  }
  for (const l of near) for (const end of [l.points[0], l.points[l.points.length - 1]]) if (end[0] >= box[0] && end[0] <= box[2] && end[1] >= box[1] && end[1] <= box[3]) join(end, l, JOIN_M)
  const from = join(a, null, reach), to = join(b, null, reach)
  const limit = straight * 2.5 + 400
  const best = new Map([[from, 0]]), before = new Map<number, number>(), done = new Set<number>()
  const heap: [number, number][] = [[0, from]]
  while (heap.length) {
    const [d, n] = heap[0]
    const tail = heap.pop()!
    if (heap.length) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= heap.length) break
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++
        if (heap[c][0] >= tail[0]) break
        heap[i] = heap[c]
        i = c
      }
      heap[i] = tail
    }
    if (n === to) break
    if (done.has(n)) continue
    done.add(n)
    for (const [m, len] of edges[n]) {
      const e = d + len
      if (e > limit || e >= (best.get(m) ?? Infinity)) continue
      best.set(m, e)
      before.set(m, n)
      let i = heap.length
      heap.push([e, m])
      while (i && heap[(i - 1) >> 1][0] > e) {
        heap[i] = heap[(i - 1) >> 1]
        i = (i - 1) >> 1
      }
      heap[i] = [e, m]
    }
  }
  if (!before.has(to)) return null
  const out: number[] = []
  for (let n: number | undefined = to; n !== undefined; n = before.get(n)) out.push(n)
  // The first and last links only lead to the line
  return out.reverse().slice(1, -1).map((n) => nodes[n])
}

/** The points to draw for a ride calling at `stops`. `routeIds`: the line's variants; `type`: its route type. */
export function ridePath(lines: PathLine[], routeIds: string[], type: string | undefined, stops: LngLat[]): LngLat[] {
  const ids = new Set(routeIds)
  const own = lines.filter((l) => l.routeId != null && ids.has(l.routeId))
  const regional = routeIds.some((id) => id.startsWith('hkir_V'))
  // Another line of the kind shows the road of a trip off its own; trains and Volán only have their network
  const kin = lines.filter((l) => (own.length ? l.type === type && l.kind === own[0].kind : l.kind === (regional ? 'regional' : 'train')))
  // A big railway station's middle can be far from the track drawn
  const reach = own.length || regional ? NEAR_M : 400
  const out: LngLat[] = []
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1], stops[i]]
    const part = stretch(own, a, b, false) ?? stretch(kin, a, b, !own.length, reach) ?? (own.length ? null : through(kin, a, b, reach)) ?? [a, b]
    out.push(...part)
  }
  return out.filter((p, i) => !i || p[0] !== out[i - 1][0] || p[1] !== out[i - 1][1])
}
