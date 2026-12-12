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
export type JourneyStop = { key: string; stopId: string; name: string; lat: number; lon: number; ride: RideLeg; /** ms */ time: number; status: RealtimeStatus; boarding: boolean }

export const journeyStops = ({ journey, baseMs }: Pick<LiveJourney, 'journey' | 'baseMs'>): JourneyStop[] =>
  journey.legs.flatMap((r, i) =>
    r.kind !== 'ride'
      ? []
      : [
          { key: `${i}:dep`, ...r.from, ride: r, time: baseMs + r.dep * 1000, status: rideStatus(r, 'dep'), boarding: true },
          { key: `${i}:arr`, ...r.to, ride: r, time: baseMs + r.arr * 1000, status: rideStatus(r, 'arr'), boarding: false },
        ],
  )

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
