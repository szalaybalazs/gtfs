import { hex } from '../geo'
import type { StopSelection } from '../mapData'
import type { RealtimeStatus } from '../realtimeStatus'
import { scheduleEngine } from '../schedule/store'
import type { SnapshotStation } from '../stopsSnapshot'
import { walkEnds, walkKey } from './osmFootRouter'
import type { Journey, RideLeg } from './plan'
import { ridePath, type LngLat, type PathLine } from './ridePath'
import { rideRoute, rideStatus } from './usePlanner'
import type { LiveJourney } from './useLiveJourney'

/** What a journey's map shows besides its lines (web and Android): the stops you board and get off at, with their times. */
export type JourneyStop = { key: string; stopId: string; name: string; lat: number; lon: number; ride: RideLeg; /** ms */ time: number; status: RealtimeStatus; boarding: boolean; /** at a change, when you get there (ms): said with the boarding, the two stops are often side by side */ since: number | null; /** minutes on board from here */ minutes: number | null; /** has a label of its own */ told: boolean }

export const journeyStops = ({ journey, baseMs }: Pick<LiveJourney, 'journey' | 'baseMs'>): JourneyStop[] =>
  journey.legs.flatMap((r, i) => {
    if (r.kind !== 'ride') return []
    const before = journey.legs.slice(0, i).findLast((l): l is RideLeg => l.kind === 'ride')
    const last = !journey.legs.slice(i + 1).some((l) => l.kind === 'ride')
    return [
          { key: `${i}:dep`, ...r.from, ride: r, time: baseMs + r.dep * 1000, status: rideStatus(r, 'dep'), boarding: true, since: before ? baseMs + before.arr * 1000 : null, minutes: Math.max(1, Math.round((r.arr - r.dep) / 60)), told: true },
          { key: `${i}:arr`, ...r.to, ride: r, time: baseMs + r.arr * 1000, status: rideStatus(r, 'arr'), boarding: false, since: null, minutes: null, told: last },
    ]
  })

const LABEL_ROW = 38
/**
 * Where each stop's label goes, by its key: its top, in px from the dot (its left edge is `LABEL_LEFT` right of it). Over the dot
 * where you get on, under it where you get off, else on the other side or a row further: wherever the fewest labels and dots are
 * covered at this zoom (MapLibre's).
 */
export const LABEL_LEFT = 10
export const labelHeight = (s: JourneyStop) => (s.minutes != null ? 36 : 18)
export function labelTops(stops: JourneyStop[], zoom: number): Map<string, number> {
  const size = 512 * 2 ** zoom
  const at = (s: JourneyStop) => ({ x: ((s.lon + 180) / 360) * size, y: (0.5 - Math.log(Math.tan(Math.PI / 4 + (s.lat * Math.PI) / 360)) / (2 * Math.PI)) * size })
  const dots = stops.map(at), taken: { x: number; y: number; w: number; h: number }[] = [], out = new Map<string, number>()
  stops.forEach((s, i) => {
    if (!s.told) return
    const p = dots[i], h = labelHeight(s), w = s.since != null ? 112 : s.minutes != null ? 86 : 56, x = p.x + LABEL_LEFT
    const over = -h - 2, sides = s.boarding ? [over, 2] : [2, over]
    const cost = (top: number) => {
      const y = p.y + top
      return taken.filter((b) => b.x < x + w && x < b.x + b.w && b.y < y + h && y < b.y + b.h).length * 10 + dots.filter((d) => Math.hypot(d.x - p.x, d.y - p.y) > 8 && d.x > x - 4 && d.x < x + w + 4 && d.y > y - 4 && d.y < y + h + 4).length
    }
    let best = sides[0], least = Infinity
    for (const top of [...sides, over - LABEL_ROW, 2 + LABEL_ROW, over - 2 * LABEL_ROW, 2 + 2 * LABEL_ROW]) {
      const c = cost(top)
      if (c < least) [best, least] = [top, c]
    }
    out.set(s.key, best)
    taken.push({ x, y: p.y + best, w, h })
  })
  return out
}

/** The card of a tapped stop (by its key above) */
export function journeyStopSelection(stops: JourneyStop[], key: string | null, stations: SnapshotStation[]): StopSelection | null {
  const s = stops.find((x) => x.key === key)
  if (!s) return null
  return {
    name: s.name,
    headsigns: s.boarding && s.ride.headsign ? [s.ride.headsign] : undefined,
    routes: [{ ...rideRoute(s.ride), type: rideRoute(s.ride).type as never }],
    platforms: null,
    time: { time: new Date(s.time), status: s.status },
    link: { stationId: stations.find((st) => st.stops?.some((x) => x.stopId === s.stopId))?.stationId ?? s.stopId, from: s.stopId },
  }
}

type ShapeFeature = { type: 'Feature'; properties: Record<string, string>; geometry: { type: 'LineString'; coordinates: LngLat[] } | { type: 'Point'; coordinates: LngLat } }
export type Box = [west: number, south: number, east: number, north: number]
/** `box` grown to hold these too */
export const boxWith = (box: Box, at: LngLat[]): Box => [
  Math.min(box[0], ...at.map((p) => p[0])),
  Math.min(box[1], ...at.map((p) => p[1])),
  Math.max(box[2], ...at.map((p) => p[0])),
  Math.max(box[3], ...at.map((p) => p[1])),
]

/**
 * The journey drawn: rides along their line's own path ('ride', with its colour), walks ('walk': along the streets where
 * `walks` has their line, by `walkKey` of osmFootRouter.ts, else straight), the stops passed ('via') and the two ends ('end');
 * and the area they cover.
 */
export function journeyShape(journey: Journey, paths: PathLine[], walks?: Map<string, LngLat[]>): { data: { type: 'FeatureCollection'; features: ShapeFeature[] }; bounds: Box } {
  const features: ShapeFeature[] = []
  const all: LngLat[] = []
  const at = (p: { lat: number; lon: number }): LngLat => [p.lon, p.lat]
  const line = (coordinates: LngLat[], properties: Record<string, string>) => {
    all.push(...coordinates)
    features.push({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } })
  }
  const point = (p: LngLat, properties: Record<string, string>) => features.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: p } })
  for (const l of journey.legs) {
    if (l.kind === 'walk') {
      // Along the streets between the ends walked between: a metro platform's exit, not its point (a straight link joins them)
      const [a, b] = walkEnds(l)
      const way = walks?.get(walkKey(a, b)) ?? [at(a), at(b)]
      line([...(l.fromExit ? [at(l.from)] : []), ...way, ...(l.toExit ? [at(l.to)] : [])], { kind: 'walk' })
    } else {
      const ids = scheduleEngine()?.book.routeVariants(l.routeId) ?? [l.routeId]
      line(ridePath(paths, ids, l.type ?? undefined, [l.from, ...l.via, l.to].map(at)), { kind: 'ride', color: hex(l.color, '#666666') })
      for (const v of l.via) point(at(v), { kind: 'via' })
    }
  }
  const legs = journey.legs
  if (legs.length) {
    point(at(legs[0].from), { kind: 'end', color: '#0a84ff' })
    point(at(legs[legs.length - 1].to), { kind: 'end', color: '#ff3b30' })
  }
  return { data: { type: 'FeatureCollection', features }, bounds: boxWith([Infinity, Infinity, -Infinity, -Infinity], all) }
}
/** Volán's line shapes are a file of their own, needed only for its rides */
export const usesRegional = (j: Journey) => j.legs.some((l) => l.kind === 'ride' && l.routeId.startsWith('hkir_V'))
