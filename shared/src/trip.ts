import type { TripDetails, TripPath, TripStop } from './api'
import { distance } from './geo'
import { formatNumber, type TFunction } from './i18n'
import type { TripMapStop } from './mapData'
import { realtimeStatus, type RealtimeStatus } from './realtimeStatus'

/**
 * A trip page's logic, shared by web and Android: where the vehicle is along the stops, which stops fold away, each stop's
 * time and status, the stats line, the map's stops and bounds.
 */

/** Where the trip stands at `now`: the next stop it leaves (-1 when past the last), started, finished */
export function tripProgress(stops: TripStop[], now: number) {
  const nextIndex = stops.findIndex((s) => new Date(s.departure).getTime() > now)
  const started = nextIndex !== 0 && stops.length > 0
  const finished = nextIndex === -1 && stops.length > 0
  return { nextIndex, started, finished, live: started && !finished }
}

/**
 * More than 10 greyed-out stops: all but the last two before the vehicle fold away, the first one too (as iOS). Returns the
 * last folded index (stops 0…end fold), or null.
 */
export const foldEndFor = (p: { started: boolean; finished: boolean; nextIndex: number }) =>
  p.started && !p.finished && p.nextIndex > 10 ? p.nextIndex - 3 : null

/** Whether stop i is folded away (the stop you came from never is) */
export const isFoldedAt = (end: number | null | undefined, i: number, fromIndex: number) => end != null && i >= 0 && i <= end && i !== fromIndex

/** How many folded stops in a row start at i */
export function foldedRunAt(end: number | null | undefined, i: number, fromIndex: number) {
  let n = 0
  while (isFoldedAt(end, i + n, fromIndex)) n++
  return n
}

/** Legs are straight lines between stops, so curved ones need the room */
const MAX_OFF_M = 400

/**
 * Where a position is along the stops, in stop units: the nearest point on the straight lines between stops (2.4 = 40 % of the
 * way from the third stop to the fourth). Null when there are no coordinates
 * or the position is far from every leg.
 */
export function snapToStops(stops: TripStop[], lat: number, lon: number): number | null {
  const kx = Math.cos((lat * Math.PI) / 180) * 111_320
  const ky = 110_540
  let best: { d: number; pos: number } | null = null
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i].stop
    const b = stops[i + 1].stop
    if (a.lat == null || a.lon == null || b.lat == null || b.lon == null) continue
    const ax = (a.lon - lon) * kx
    const ay = (a.lat - lat) * ky
    const bx = (b.lon - lon) * kx
    const by = (b.lat - lat) * ky
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0
    const d = Math.hypot(ax + dx * t, ay + dy * t)
    if (!best || d < best.d) best = { d, pos: i + t }
  }
  // Far from every leg (a vehicle still on its way to the line): not on this run
  return best && best.d <= MAX_OFF_M ? best.pos : null
}

/** A small step back of a reported position is noise (kept where it was); more than a stop back is believed */
export const steadyPosition = (prev: number | null, raw: number) => (prev != null && raw < prev && prev - raw <= 1 ? prev : raw)

/**
 * The vehicle's mark on the stop list: the stop it is heading for (`index`) and how far it is from the previous one (0…1).
 * With a reported position (`fixPos`, snapped onto the stops) it stays put until the next fix; without one (metro sends none)
 * it is spread along the timetable.
 */
export function vehicleMark(stops: TripStop[], p: { nextIndex: number; live: boolean }, fixPos: number | null, now: number) {
  let index = p.nextIndex
  let progress = 0
  if (p.live && fixPos != null && stops.length > 1) {
    const k = Math.min(Math.max(Math.floor(fixPos), 0), stops.length - 2)
    index = k + 1
    progress = Math.min(1, Math.max(0, fixPos - k))
  } else if (p.live && p.nextIndex > 0) {
    const left = new Date(stops[p.nextIndex - 1].departure).getTime()
    const span = new Date(stops[p.nextIndex].arrival).getTime() - left
    progress = span > 0 ? Math.min(1, Math.max(0, (now - left) / span)) : 0.5
  }
  return { index, progress }
}

/** How far down row i (0…`row` px) the line is faded: exactly up to the vehicle */
export function greyTo(i: number, p: { started: boolean; finished: boolean }, mark: { index: number; progress: number }, row = 48) {
  const half = row / 2
  if (p.finished) return row
  if (!p.started) return 0
  if (i < mark.index - 1) return row
  if (i === mark.index - 1) return Math.min(row, half + row * mark.progress)
  if (i === mark.index) return Math.max(0, row * mark.progress - half)
  return 0
}

/** Only show seconds when the data has them (realtime predictions, MÁV); plain schedules are all :00 */
export const hasSeconds = (stops: TripStop[]) => stops.some((x) => new Date(x.arrival).getSeconds() !== 0 || new Date(x.departure).getSeconds() !== 0)

/** One stop's times: at the last stop only the arrival matters, elsewhere the departure is the main time */
export function stopTimes(s: TripStop, first: boolean, last: boolean) {
  const arrival = new Date(s.arrival)
  const departure = new Date(s.departure)
  const main = last ? arrival : departure
  const delay = last ? (s.arrivalDelay ?? s.departureDelay) : (s.departureDelay ?? s.arrivalDelay)
  const status: RealtimeStatus = realtimeStatus(s.realtime, delay)
  // Show the arrival too when the vehicle waits here for a minute or more
  const waits = !last && !first && departure.getTime() - arrival.getTime() >= 60_000
  return {
    arrival,
    main,
    delay,
    status,
    /**
     * The time it was due to leave, when it runs late or early. Where it waits the row reads: when it really arrives, when it
     * was due to leave (struck), when it really leaves; never the arrival it was due at as well (owner, 2026-12-18)
     */
    scheduled: (status === 'late' || status === 'early') && delay != null ? new Date(main.getTime() - delay * 1000) : null,
    waits,
  }
}

/**
 * A trip's earlier stops opening (owner, 2026-12-23; iOS: RowArrival and Pulled in TripView.swift): the list growing (`pull`) draws
 * its line out into a thin string, then the line fills up from the vehicle's end, a drip climbing it, slower and slower.
 */
export const OPENING = { pull: 380, fillAfter: 240 }
export const fillMs = (count: number) => 350 + Math.min(450, 30 * count)
/** How long (ms) a folded-away stop waits, `order` 0 being the first of `count`: until the line's full width is at its row's middle */
export const stopInWait = (order: number, count: number) =>
  Math.round(OPENING.fillAfter + fillMs(count) * (1 - Math.sqrt(1 - Math.min(1, (order + 0.5) / count))))
/** How far it is `ms` after the tap: the list's growth and the line's filling, 0…1 */
export function openingAt(ms: number, count: number) {
  'worklet'
  const a = Math.min(1, ms / 380), b = Math.min(1, Math.max(0, (ms - 240) / (350 + Math.min(450, 30 * count))))
  return { grown: a * a * (3 - 2 * a), filled: 1 - (1 - b) * (1 - b) }
}
/**
 * The line as an SVG path, 8 wide: `height` of it is there now, `solid` of that is full from below. `atTop`: the list begins with
 * it; else the line of the stop above runs out into the string. Of a list `full` high in the end, `row` a stop: with `atTop` the line
 * never goes above the first stop's dot, which slides in with the list (owner, 2026-12-24: it shot up to the card's edge).
 */
export function pulledLine(atTop: boolean, height: number, solid: number, closed: number, full: number, row: number) {
  'worklet'
  const drip = atTop ? closed : closed * 0.47, end = atTop ? Math.max(0, height - full + row / 2) : 0
  const bottom = Math.max(end, height - solid), top = Math.max(end, bottom - drip)
  // Down from a point at y0 to the full width at y1, or up (y1 < y0)
  const taper = (y0: number, y1: number) => {
    const h = y1 - y0
    return `M2.8 ${y0}C2.8 ${y0 + h * 0.55} 0 ${y0 + h * 0.6} 0 ${y1}H8C8 ${y0 + h * 0.6} 5.2 ${y0 + h * 0.55} 5.2 ${y0}Z`
  }
  const from = atTop ? end : drip
  let d = `M0 ${bottom}H8V${height}H0Z${taper(top, bottom)}`
  if (!atTop) d += taper(drip, 0)
  if (top > from) d += `M2.8 ${from}H5.2V${top}H2.8Z`
  return d
}

/**
 * A journey's stops between two (the chevron; iOS: ViaStops in JourneyView.swift), `ms` after the tap: opening as above, but from
 * the top, a drip running down; closing, the line thins to the string and the list lets go.
 */
export const CLOSE_MS = 280
export function viaAt(ms: number, count: number, open: boolean) {
  'worklet'
  if (open) return openingAt(ms, count)
  const a = Math.min(1, ms / 280), b = Math.min(1, ms / 160)
  return { grown: 1 - a * a * (3 - 2 * a), filled: (1 - b) * (1 - b) }
}
/**
 * That line as an SVG path, 6 wide and `h` tall: full for `filled` of it, then a string that widens again to join the line below.
 * `closing`: longer, softer shoulders, and from 110 px apart the neck thickens as the two ends near each other, so they melt together
 * instead of meeting as two square tips (owner, 2026-12-23)
 */
export function strungLine(h: number, filled: number, closing = false) {
  'worklet'
  const s = h * filled, gap = h - s, t = Math.min(closing ? 28 : 18, gap / 2), e = h - t, k = t * (closing ? 0.4 : 0.55)
  const x = Math.min(1, gap / 110), n = closing ? 3 - 2 * x * x * (3 - 2 * x) : 1, a = 3 - n, b = 3 + n
  return `M0 0H6V${s}C6 ${s + t * 0.6} ${b} ${s + k} ${b} ${s + t}V${e}C${b} ${h - k} 6 ${h - t * 0.6} 6 ${h}H0C0 ${h - t * 0.6} ${a} ${h - k} ${a} ${e}V${s + t}C${a} ${s + k} 0 ${s + t * 0.6} 0 ${s}Z`
}

/** Minutes to or from the reference stop, always positive; null on the stop itself or without one */
export const relativeMinutes = (main: Date, referenceTime: number | null, isReference: boolean) =>
  referenceTime == null || isReference ? null : Math.round(Math.abs(main.getTime() - referenceTime) / 60_000)

/**
 * Opening a stop from a trip counts its departures from when you get there (this trip's arrival), marked "Your trip". The stop
 * group's id (not the stop's), so the page reuses what lists already cached.
 */
export const tripStopLink = (s: TripStop, tripId: string) => ({
  stationId: s.stop.station?.stationId ?? s.stop.stopId,
  from: s.stop.stopId,
  trip: tripId,
  at: new Date(s.arrival ?? s.departure).toISOString(),
})

/** Before the trip starts: "departing in 4 min" within the hour, else "departing at 14:05" */
export function departingNote(stops: TripStop[], now: number, t: TFunction, formatTime: (d: Date) => string) {
  const first = new Date(stops[0].departure)
  const secs = (first.getTime() - now) / 1000
  return secs < 3600 ? t('trip.departingIn', { n: Math.max(1, Math.ceil(secs / 60)) }) : t('trip.departingAt', { time: formatTime(first) })
}

type Trip = NonNullable<TripDetails['trip']>
type Path = NonNullable<TripPath['trip']>['path']

/**
 * "34 min · 12.4 km · 23 stops". Distance follows the route shape when the feed has one, otherwise straight lines between
 * stops (marked ~).
 */
export function tripStats(trip: Trip, tripPath: Path | null | undefined, t: TFunction) {
  const stops = trip.stops
  if (stops.length < 2) return null
  const minutes = Math.round((new Date(stops[stops.length - 1].arrival).getTime() - new Date(stops[0].departure).getTime()) / 60_000)
  const path = tripPath?.coordinates ?? []
  let metres = 0
  let approx = false
  if (path.length > 1) {
    for (let i = 1; i < path.length; i++) metres += distance({ lat: path[i - 1][1], lon: path[i - 1][0] }, { lat: path[i][1], lon: path[i][0] })
  } else {
    approx = true
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1].stop
      const b = stops[i].stop
      if (a.lat != null && a.lon != null && b.lat != null && b.lon != null) metres += distance({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon })
    }
  }
  const km = metres > 0 ? `${approx ? '~' : ''}${formatNumber(metres / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km` : null
  return [t('trip.statsMinutes', { n: minutes }), km, t('trip.statsStops', { n: stops.length })].filter(Boolean).join(' · ')
}

/** [[west, south], [east, north]] around the trip's stops */
export function tripBounds(stops: TripStop[]): [[number, number], [number, number]] | undefined {
  const pts = stops.filter((s) => s.stop.lat != null && s.stop.lon != null)
  if (!pts.length) return undefined
  const lons = pts.map((s) => s.stop.lon!)
  const lats = pts.map((s) => s.stop.lat!)
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ]
}

/** The trip's stops for its map: position, time, status, passed, and the stop you came from (`strong`) */
export function tripMapStops(stops: TripStop[], nextIndex: number, from: string | null | undefined): TripMapStop[] {
  // Positions in the whole trip (`nextIndex` and "the last stop" count every stop), also when a stop without coordinates is left out
  return stops
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.stop.lat != null && s.stop.lon != null)
    .map(({ s, i }) => ({
      stopId: s.stop.stopId,
      stationId: s.stop.station?.stationId ?? null,
      name: s.stop.name ?? s.stop.stopId,
      lat: s.stop.lat!,
      lon: s.stop.lon!,
      time: new Date(i === stops.length - 1 ? s.arrival : s.departure),
      status: realtimeStatus(s.realtime, i === stops.length - 1 ? (s.arrivalDelay ?? s.departureDelay) : (s.departureDelay ?? s.arrivalDelay)),
      passed: nextIndex === -1 || i < nextIndex,
      strong: s.stop.stopId === from,
    }))
}
