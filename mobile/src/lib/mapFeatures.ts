import type { RouteRef, Station } from '@gone/shared/api'
import { hex } from '@gone/shared/geo'
import { badgeRows, groupKey, placedStops, stopColor, vehicleLook, type PlacedVehicle, type TripMapStop } from '@gone/shared/mapData'
import { hasSnow, withoutSnow } from '@gone/shared/snow'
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

/** Badge size (bold 10 px text with 2 × 5 padding, 2 px gaps) */
const BADGE_H = 16
const GAP = 2
/** text-size of the badges: text-offset is in ems of it */
export const BADGE_TEXT = 10
/** Noto Sans Bold's advance widths (the badges' map font, from its glyph files), in 24ths of the text size */
const ADVANCES: Record<number, string> = {
  6: ' .',
  7: 'jil-J',
  9: 'IfÍ/',
  10: 'r',
  11: 'stz',
  12: 'c',
  13: '0123456789EFLSTZÉvxy+*',
  14: 'Yakeo',
  15: 'CKPRVbdghnpqu',
  16: 'AXÁ',
  17: 'DG',
  18: 'HUÚÜŰ',
  19: 'NOQÓÖŐ',
  20: 'w…',
  22: 'M',
  23: 'Wm',
}
const ADVANCE = new Map(Object.entries(ADVANCES).flatMap(([w, chars]) => [...chars].map((ch) => [ch, Number(w)] as const)))
/** The width MapLibre draws a badge at, so neighbours sit exactly GAP apart */
const badgeWidth = (label: string) => 10 + ([...label].reduce((sum, ch) => sum + (ADVANCE.get(ch) ?? 14), 0) * BADGE_TEXT) / 24
/** The first row's centre below the dot (web: dot radius 7.5 + 2 + 4 px padding + half a badge) */
const FIRST_ROW_Y = 7.5 + 2 + 4 + BADGE_H / 2

/** BKK's snowflake in a line name is drawn as the snow icon, after the number: white or black, whichever the text is */
export const snowImage = (fg: string) => (/^#(f|e|d)/i.test(fg) ? 'snow-white' : 'snow-black')
const SNOW_WIDTH = 10

function badges(out: Point[], lon: number, lat: number, routes: RouteRef[], band: Band, id: string, key: string) {
  const { rows, more } = badgeRows(routes)
  rows.forEach((row, r) => {
    const items: { label: string; bg: string; fg: string; snow?: string }[] = row.map((x) => {
      const fg = hex(x.textColor, '#ffffff')
      return { label: withoutSnow(x.shortName ?? ''), bg: hex(x.color, '#000000'), fg, ...(hasSnow(x.shortName) ? { snow: snowImage(fg) } : {}) }
    })
    if (more && r === rows.length - 1) items.push({ label: '…', bg: '#6b7280', fg: '#ffffff' })
    const widths = items.map((i) => badgeWidth(i.label) + (i.snow ? SNOW_WIDTH : 0))
    const total = widths.reduce((a, b) => a + b, 0) + GAP * (items.length - 1)
    let x = -total / 2
    const y = FIRST_ROW_Y + r * (BADGE_H + GAP)
    items.forEach((it, i) => {
      const cx = x + widths[i] / 2
      x += widths[i] + GAP
      // Drawing order, one per badge: each badge's background and text are drawn together, so a text never lands on a
      // neighbour's badge
      const order = out.length
      out.push(point(lon, lat, { ...it, id, kind: 'badge', order, band, off: [cx / BADGE_TEXT, y / BADGE_TEXT] }, `${key}:${r}:${i}`))
    })
  })
}

/**
 * Stops from the groups around the view: each one's dot and, attached to it (same stop, band and selection), its line
 * badges, in one collection so they can only appear, split and disappear together. `only`: badges for this one alone (null: for all)
 */
export function stopFeatures(groups: Station[], platforms: boolean, only: string | null = null) {
  const out: Point[] = []
  for (const st of groups) {
    const placed = placedStops(st)
    const stops = platforms ? placed : []
    const band: Band = placed.length > 0 ? 'group' : 'lone'
    out.push(point(st.lon, st.lat, { id: groupKey(st.stationId), kind: 'dot', band, color: stopColor(st.routes) }, `g:${st.stationId}`))
    if (only == null || only === groupKey(st.stationId)) badges(out, st.lon, st.lat, st.routes, band, groupKey(st.stationId), `g:${st.stationId}`)
    for (const s of stops) {
      const routes = (s.routes ?? []).filter((r): r is RouteRef => r != null)
      out.push(point(s.lon!, s.lat!, { id: s.stopId, kind: 'dot', band: 'stop', color: stopColor(routes) }, `s:${s.stopId}`))
      badges(out, s.lon!, s.lat!, routes, 'stop', s.stopId, `s:${s.stopId}`)
    }
  }
  return collection(out)
}

/**
 * Vehicles, three features each (heading arrow, white rim, disc with the number), numbered in drawing order so each vehicle
 * stacks whole over the one before; the selected one on top. `at` overrides positions (gliding). `full`: the trip's own
 * vehicle, drawn at full size at any zoom, as on web.
 */
export function vehicleFeatures(vehicles: PlacedVehicle[], selected: string | null, at?: Map<string, [number, number]>, tripId?: string | null) {
  const top = (v: PlacedVehicle) => (v.id === selected ? 1 : 0)
  return collection(
    [...vehicles]
      .sort((a, b) => top(a) - top(b))
      .flatMap((v, i) => {
        const look = vehicleLook(v.trip?.route)
        const [lon, lat] = at?.get(v.id) ?? [v.longitude, v.latitude]
        const props = { id: v.id, bg: look.bg, fg: look.fg, label: look.label, ...(look.snow ? { snow: snowImage(look.fg) } : {}), long: look.long, bearing: v.bearing ?? 0, sel: v.id === selected, full: !!tripId && v.trip?.tripId === tripId }
        const parts = v.bearing != null ? ['arrow', 'rim', 'disc'] : ['rim', 'disc']
        return parts.map((part) => point(lon, lat, { ...props, part, order: i * 3 + (part === 'arrow' ? 0 : part === 'rim' ? 1 : 2) }, `${v.id}:${part}`))
      }),
  )
}

/** A trip's stops: the dot in the line's colour, the time beside it (one colour; the live mark tells realtime) */
export function tripStopFeatures(stops: TripMapStop[], color: string, selected: string | null) {
  return collection(
    stops.map((s, i) => {
      const sel = selected === s.stopId
      return point(
        s.lon,
        s.lat,
        {
          id: s.stopId,
          color,
          faded: s.passed && !sel,
          sel,
          // The time, then web's live mark (arcs) in the label's colour: an image in the label (assets/map/live.png)
          label: `${formatTime(s.time)}${s.status !== 'scheduled' ? '\u2009' : ''}`,
          liveIcon: s.status !== 'scheduled' ? 'live' : 'live-none',
          // The selected stop's label goes first, then in stop order
          rank: sel ? -1 : i,
        },
        `${s.stopId}:${s.time.getTime()}`,
      )
    }),
  )
}

/** A walk's dots are 5 px wide and 2.6 widths apart */
const DOT_GAP = 13

/**
 * The walks among a journey's lines as dots, DOT_GAP apart on the screen at this zoom. A dashed line would not do: MapLibre
 * stretches its dashes up to twice as long between two whole zoom levels.
 */
export function walkDots(features: { properties: Record<string, string>; geometry: { type: string; coordinates: unknown } }[], zoom: number): Points {
  // Web Mercator in points (512 px tiles)
  const world = 512 * 2 ** zoom
  const x = (lon: number) => (lon / 360) * world
  const y = (lat: number) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * world
  const dots: Point[] = []
  for (const f of features) {
    if (f.properties.kind !== 'walk' || f.geometry.type !== 'LineString') continue
    const way = f.geometry.coordinates as [number, number][]
    // How far into this stretch the next dot is
    let next = 0
    for (let i = 1; i < way.length; i++) {
      const [a, b] = [way[i - 1], way[i]]
      const length = Math.hypot(x(b[0]) - x(a[0]), y(b[1]) - y(a[1]))
      for (; next < length; next += DOT_GAP) {
        const k = next / length
        dots.push(point(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, {}))
      }
      next -= length
    }
  }
  return collection(dots)
}
