import type { RouteRef, Station } from '@gone/shared/api'
import { hex } from '@gone/shared/geo'
import { badgeRows, placedStops, stopColor, vehicleLook, type PlacedVehicle, type TripMapStop } from '@gone/shared/mapData'
import { withoutSnow } from '@gone/shared/snow'
import { formatTime } from '@gone/shared/time'

/**
 * The transit map's markers as GeoJSON for MapLibre style layers (web draws HTML markers; on Android hundreds of DOM-like views
 * would be slow). Which band a feature belongs to decides the zoom range its layer shows it in (TransitMap).
 */

type Point = { type: 'Feature'; id?: string; geometry: { type: 'Point'; coordinates: [number, number] }; properties: Record<string, string | number | boolean | number[]> }
export type Points = { type: 'FeatureCollection'; features: Point[] }
const point = (lon: number, lat: number, properties: Point['properties'], id?: string): Point => ({ type: 'Feature', id, geometry: { type: 'Point', coordinates: [lon, lat] }, properties })
export const collection = (features: Point[]): Points => ({ type: 'FeatureCollection', features })

/**
 * Band of a stop marker:
 * - `group`: a stop group with platforms, shown from GROUPS_ZOOM until STOPS_ZOOM (badges from BADGES_ZOOM, or once selected)
 * - `lone`: a stop group without placed platforms, shown from GROUPS_ZOOM on (it stands in for its platforms when zoomed in)
 * - `stop`: a single platform, from STOPS_ZOOM
 */
export type Band = 'group' | 'lone' | 'stop'

/** Badge size estimate (bold 10 px digits; web: padding 0 4px, min-width 14px, 14 px tall, 2 px gaps) */
const BADGE_H = 14
const GAP = 2
const badgeWidth = (label: string) => Math.max(14, 8 + label.length * 6.3)
/** The first row's centre below the dot (web: dot radius 7.5 + 2 + 4 px padding + half a badge) */
const FIRST_ROW_Y = 7.5 + 2 + 4 + BADGE_H / 2
/** text-size of the badges: text-offset is in ems of it */
export const BADGE_TEXT = 10

function badges(out: Point[], lon: number, lat: number, routes: RouteRef[], band: Band, sel: boolean, key: string) {
  const { rows, more } = badgeRows(routes)
  rows.forEach((row, r) => {
    const items = row.map((x) => ({ label: withoutSnow(x.shortName ?? ''), bg: hex(x.color, '#000000'), fg: hex(x.textColor, '#ffffff') }))
    if (more && r === rows.length - 1) items.push({ label: '…', bg: '#6b7280', fg: '#ffffff' })
    const widths = items.map((i) => badgeWidth(i.label))
    const total = widths.reduce((a, b) => a + b, 0) + GAP * (items.length - 1)
    let x = -total / 2
    const y = FIRST_ROW_Y + r * (BADGE_H + GAP)
    items.forEach((it, i) => {
      const cx = x + widths[i] / 2
      x += widths[i] + GAP
      out.push(point(lon, lat, { ...it, band, sel, off: [cx / BADGE_TEXT, y / BADGE_TEXT] }, `${key}:${r}:${i}`))
    })
  })
}

/** Stop dots and their line badges, from the stop groups around the view */
export function stopFeatures(groups: Station[], selected: string | null) {
  const dots: Point[] = []
  const labels: Point[] = []
  for (const st of groups) {
    const stops = placedStops(st)
    const band: Band = stops.length > 0 ? 'group' : 'lone'
    const gsel = selected === st.stationId
    dots.push(point(st.lon, st.lat, { id: st.stationId, band, color: stopColor(st.routes), sel: gsel }, `g:${st.stationId}`))
    badges(labels, st.lon, st.lat, st.routes, band, gsel, `g:${st.stationId}`)
    for (const s of stops) {
      const routes = (s.routes ?? []).filter((r): r is RouteRef => r != null)
      const sel = selected === s.stopId
      dots.push(point(s.lon!, s.lat!, { id: s.stopId, band: 'stop', color: stopColor(routes), sel }, `s:${s.stopId}`))
      badges(labels, s.lon!, s.lat!, routes, 'stop', sel, `s:${s.stopId}`)
    }
  }
  return { dots: collection(dots), badges: collection(labels) }
}

/** Vehicle discs: colour, number, heading; `at` overrides the position (gliding) */
/** `full`: the trip's own vehicle, drawn at full size (disc, number, heading) at any zoom, as on web */
export function vehicleFeatures(vehicles: PlacedVehicle[], selected: string | null, at?: Map<string, [number, number]>, tripId?: string | null) {
  return collection(
    vehicles.map((v) => {
      const look = vehicleLook(v.trip?.route)
      const [lon, lat] = at?.get(v.id) ?? [v.longitude, v.latitude]
      return point(lon, lat, { id: v.id, bg: look.bg, fg: look.fg, label: look.label, long: look.long, bearing: v.bearing ?? 0, heading: v.bearing != null, sel: v.id === selected, full: !!tripId && v.trip?.tripId === tripId }, v.id)
    }),
  )
}

/** A trip's stops: the dot in the line's colour (the stop you came from dark), the time beside it */
export function tripStopFeatures(stops: TripMapStop[], color: string, selected: string | null, tones: Record<TripMapStop['status'], string>) {
  return collection(
    stops.map((s, i) => {
      const sel = selected === s.stopId
      return point(
        s.lon,
        s.lat,
        {
          id: s.stopId,
          color: s.strong ? '#111111' : color,
          faded: s.passed && !sel,
          sel,
          // The time, then web's live mark (arcs) in the label's colour: an image in the label (assets/map/live-*.png)
          label: `${formatTime(s.time)}${s.status !== 'scheduled' ? '\u2009' : ''}`,
          liveIcon: s.status !== 'scheduled' ? `live-${s.status}` : 'live-none',
          tone: tones[s.status],
          // The selected stop's label goes first, then in stop order
          rank: sel ? -1 : i,
        },
        `${s.stopId}:${s.time.getTime()}`,
      )
    }),
  )
}
