import { hex } from '../geo'
import type { StopSelection } from '../mapData'
import type { RealtimeStatus } from '../realtimeStatus'
import { scheduleEngine } from '../schedule/store'
import type { SnapshotStation } from '../stopsSnapshot'
import { formatTime } from '../time'
import type { ExitRef } from './exits'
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

/** A small label of a journey's full map; its middle is `dx`, `dy` px from `at` */
export type JourneyLabel = { key: string; kind: 'time' | 'ride' | 'walk' | 'exit'; text: string; live: boolean; ride: RideLeg | null; at: LngLat; dx: number; dy: number }
/** What of the map is on the screen: MapLibre's zoom, its turn in degrees, its middle and its size in px */
export type LabelView = { zoom: number; bearing: number; center: LngLat; width: number; height: number }
type Side = 'right' | 'left' | 'below' | 'above'
/** Where the labels were last put, kept by the map between calls: how far along its line (0…1), or on which side of its point */
export type LabelPlaces = Map<string, { share?: number; side?: Side }>
const LABEL_H = 18
const LONG = 130
/** Metro exits (the ring and its name) from this close: further out they only crowd the stops (owner, 2026-12-24). iOS: `MapLabel.near` */
export const EXIT_ZOOM = 14.5
/**
 * What the full map says in this view: when at every stop, the line and minutes on each ride,
 * the minutes of each walk. A label is there only while it has room, clear of the labels before it and of the stops' dots, so
 * the map stays clean zoomed out and says more as you zoom in. First when you set off and arrive, then the rides, the times at
 * the changes (once their ride is `LONG` on the screen: a stop's time says little while its ride is a speck), the walks
 * last. Before all but the two ends come the metro exits the walks go through (`exitText`; none without it): that is what you look
 * for (owner, 2026-12-23), from `EXIT_ZOOM`. A line's label starts in the middle of the part in view and then stays where it is on the line:
 * it moves only when it would leave the view or run into something, and no further than it has to (owner, 2026-12-24; `places` remembers).
 * What is there stays until it clearly has no room, so nothing flickers at a limit. As AppMapView.placeLabels on iOS. `minutes`: "14 min" for a number.
 */
export function journeyLabels({ journey, baseMs }: Pick<LiveJourney, 'journey' | 'baseMs'>, features: ShapeFeature[], { zoom, bearing, center, width, height }: LabelView, minutes: (n: number) => string, exitText?: (e: ExitRef, entering: boolean) => string, places: LabelPlaces = new Map()): JourneyLabel[] {
  type Wanted = Pick<JourneyLabel, 'key' | 'kind' | 'text' | 'live' | 'ride'> & { path: LngLat[]; sides: Side[]; needs?: string }
  // (one line for each leg, in their order)
  const ways = features.flatMap((f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : []))
  const clockAt = (s: number) => formatTime(new Date(baseMs + s * 1000)), mins = (s: number) => minutes(Math.max(1, Math.round(s / 60)))
  const ends: Wanted[] = [], rides: Wanted[] = [], times: Wanted[] = [], walks: Wanted[] = [], exits: Wanted[] = []
  const right: Side[] = ['right', 'left', 'below', 'above'], left: Side[] = ['left', 'right', 'below', 'above']
  journey.legs.forEach((l, i) => {
    if (l.kind === 'walk') {
      for (const [e, entering] of [[l.fromExit, false], [l.toExit, true]] as const)
        if (e && exitText && zoom >= EXIT_ZOOM - (places.has(`${i}:${entering ? 'in' : 'out'}`) ? 0.2 : 0)) exits.push({ key: `${i}:${entering ? 'in' : 'out'}`, kind: 'exit', text: exitText(e, entering), live: false, ride: null, path: [[e.lon, e.lat]], sides: entering ? right : left })
      if (l.durationS >= 30) walks.push({ key: `${i}:walk`, kind: 'walk', text: mins(l.durationS), live: false, ride: null, path: ways[i] ?? [], sides: right })
      return
    }
    const needs = `${i}:ride`
    ;(ends.length ? times : ends).push({ needs: ends.length ? needs : undefined, key: `${i}:on`, kind: 'time', text: clockAt(l.dep), live: rideStatus(l, 'dep') !== 'scheduled', ride: null, path: [[l.from.lon, l.from.lat]], sides: right })
    rides.push({ key: `${i}:ride`, kind: 'ride', text: mins(l.arr - l.dep), live: false, ride: l, path: ways[i] ?? [], sides: right })
    // (to the left first: at a change in one place the next vehicle's time is on the right)
    times.push({ needs, key: `${i}:off`, kind: 'time', text: clockAt(l.arr), live: rideStatus(l, 'arr') !== 'scheduled', ride: null, path: [[l.to.lon, l.to.lat]], sides: left })
  })
  const last = journey.legs[journey.legs.length - 1]
  if (last?.kind === 'walk') ends.push({ key: 'end', kind: 'time', text: clockAt(journey.arrival), live: false, ride: null, path: [[last.to.lon, last.to.lat]], sides: right })

  const size = 512 * 2 ** zoom, turn = (bearing * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn)
  const flat = ([lon, lat]: LngLat) => {
    const x = ((lon + 180) / 360) * size, y = (0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * size
    return { x: x * cos + y * sin, y: y * cos - x * sin }
  }
  const dots = journey.legs.flatMap((l) => (l.kind === 'ride' ? [l.from, l.to] : l === last ? [l.to] : [])).map((p) => flat([p.lon, p.lat]))
  const DOT = 10
  // In view, clear of the edges and the close button
  const middle = flat(center), left0 = middle.x - width / 2 + 12, right0 = middle.x + width / 2 - 12, top0 = middle.y - height / 2 + 64, bottom0 = middle.y + height / 2 - 40
  /** The part of a segment in view, as fractions of it */
  const inside = (a: { x: number; y: number }, b: { x: number; y: number }): [number, number] | null => {
    let from = 0, to = 1
    for (const [p, q] of [[a.x - b.x, a.x - left0], [b.x - a.x, right0 - a.x], [a.y - b.y, a.y - top0], [b.y - a.y, bottom0 - a.y]]) {
      if (p === 0) {
        if (q < 0) return null
      } else if (p < 0) from = Math.max(from, q / p)
      else to = Math.min(to, q / p)
    }
    return from < to ? [from, to] : null
  }
  const taken: { x: number; y: number; w: number; h: number }[] = []
  /** `own`: the stop it belongs to, whose dot (and those on the same spot) it is beside anyway */
  const free = (x: number, y: number, w: number, own: { x: number; y: number } | null) =>
    !taken.some((b) => Math.abs(b.x - x) < (b.w + w) / 2 + 3 && Math.abs(b.y - y) < LABEL_H + 3) &&
    !dots.some((d) => (!own || Math.hypot(own.x - d.x, own.y - d.y) > 5) && Math.abs(d.x - x) < w / 2 + DOT && Math.abs(d.y - y) < LABEL_H / 2 + DOT)
  const out: JourneyLabel[] = []
  const longs = new Map<string, number>()
  const before = new Map(places)
  places.clear()
  for (const { path, sides, needs, ...l } of [...ends, ...exits, ...rides, ...times, ...walks]) {
    // Close to what the 11 px text comes to
    const w = 10 + l.text.length * 6.6 + (l.live ? 13 : 0) + (l.kind === 'walk' ? 16 : 0) + (l.ride ? 14 + l.ride.line.length * 7 : 0)
    const put = (p: { x: number; y: number }, at: LngLat, dx: number, dy: number, own: boolean) => {
      if (!free(p.x + dx, p.y + dy, w, own ? p : null)) return false
      taken.push({ x: p.x + dx, y: p.y + dy, w, h: LABEL_H })
      out.push({ ...l, at, dx, dy })
      return true
    }
    const was = before.get(l.key)
    if (needs && (longs.get(needs) ?? 0) < (was ? LONG - 15 : LONG)) continue
    if (path.length === 1) {
      const p = flat(path[0]), dx = w / 2 + 12, dy = LABEL_H / 2 + 12
      const seen = (x: number, y: number, w: number, h: number) => Math.abs(x - middle.x) + w / 2 < width / 2 - 4 && Math.abs(y - middle.y) + h / 2 < height / 2 - 4
      // (where it is already, if that still does)
      ;[...(was?.side ? [was.side] : []), ...sides].some((side) => {
        const x = side === 'right' ? dx : side === 'left' ? -dx : 0, y = side === 'below' ? dy : side === 'above' ? -dy : 0
        // (a stop in view: its label isn't cut off by the edge)
        if ((seen(p.x, p.y, 0, 0) && !seen(p.x + x, p.y + y, w, LABEL_H)) || !put(p, path[0], x, y, true)) return false
        places.set(l.key, { side })
        return true
      })
    } else if (path.length > 1) {
      const line = path.map(flat), lengths = [0]
      for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y))
      longs.set(l.key, lengths[lengths.length - 1])
      // The part of it on the screen, the longest if there are several; all of it when none is
      let part = [0, 0], run = [0, 0]
      for (let i = 1; i < line.length; i++) {
        const t = inside(line[i - 1], line[i])
        if (!t) continue
        const long = lengths[i] - lengths[i - 1], from = lengths[i - 1] + long * t[0], to = lengths[i - 1] + long * t[1]
        run = from - run[1] < 0.5 && run[1] > 0 ? [run[0], to] : [from, to]
        if (run[1] - run[0] > part[1] - part[0]) part = run
      }
      const total = lengths[lengths.length - 1], away = part[1] <= part[0]
      if (away) part = [0, total]
      if (part[1] - part[0] < w + (was ? 8 : 36)) continue
      const tryAt = (d: number) => {
        if (d < 0 || d > total) return false
        const i = Math.max(1, lengths.findIndex((x) => x >= d)), long = lengths[i] - lengths[i - 1], f = long > 0 ? (d - lengths[i - 1]) / long : 0
        const between = (a: number, b: number) => a + (b - a) * f
        const p = { x: between(line[i - 1].x, line[i].x), y: between(line[i - 1].y, line[i].y) }
        // (all of it in view, unless none of its line is)
        if (!away && (p.x - w / 2 < left0 || p.x + w / 2 > right0 || p.y - LABEL_H / 2 < top0 || p.y + LABEL_H / 2 > bottom0)) return false
        if (!put(p, [between(path[i - 1][0], path[i][0]), between(path[i - 1][1], path[i][1])], 0, 0, false)) return false
        places.set(l.key, { share: total > 0 ? d / total : 0 })
        return true
      }
      // Where it was on its line, else in the middle of the part in view; then outwards from there, to the nearest place with room
      const start = was?.share != null ? was.share * total : (part[0] + part[1]) / 2
      if (tryAt(start)) continue
      const reach = Math.max(start - part[0], part[1] - start), step = Math.max(6, reach / 60)
      for (let off = step; off <= reach + step; off += step) if (tryAt(start - off) || tryAt(start + off)) break
    }
  }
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
 * `walks` has their line, by `walkKey` of osmFootRouter.ts, else straight), what is walked inside a metro station ('inside', platform
 * to exit) and the exits ('exit'), the stops passed ('via') and the two ends ('end');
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
      line(walks?.get(walkKey(a, b)) ?? [at(a), at(b)], { kind: 'walk' })
    } else {
      const ids = scheduleEngine()?.book.routeVariants(l.routeId) ?? [l.routeId]
      line(ridePath(paths, ids, l.type ?? undefined, [l.from, ...l.via, l.to].map(at)), { kind: 'ride', color: hex(l.color, '#666666') })
      for (const v of l.via) point(at(v), { kind: 'via' })
    }
  }
  // (after the legs' own lines: `journeyLabels` finds a leg's line by its place)
  for (const l of journey.legs) {
    if (l.kind !== 'walk') continue
    for (const [platform, exit] of [[l.from, l.fromExit], [l.to, l.toExit]] as const) {
      if (!exit) continue
      line([at(platform), at(exit)], { kind: 'inside' })
      point(at(exit), { kind: 'exit' })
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
