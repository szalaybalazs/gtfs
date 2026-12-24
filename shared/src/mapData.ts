import type { NearbyStations, RouteRef, RouteType, Station, VehiclePosition } from './api'
import { CATEGORIES, categoryOf, replacesCategory, type Category } from './categories'
import { distance, hex } from './geo'
import type { MapLayers } from './mapLayers'
import type { RealtimeStatus } from './realtimeStatus'
import { hasSnow, withoutSnow } from './snow'

/**
 * The transit map's data side, shared by web (HTML markers, maplibre-gl) and Android (style layers): which stops at which
 * zoom, the areas to fetch, the newest fix per vehicle, marker colours, the tapped stop's card.
 */

/**
 * Zoom levels (MapLibre, 512 px tiles): stop groups from GROUPS_ZOOM, their line badges from BADGES_ZOOM, single stops from STOPS_ZOOM.
 * Stops stay well after vehicles have become dots (VEHICLES_FULL_ZOOM), as on iOS (owner, 2026-12-24): a vehicle's dot has its arrow.
 */
export const GROUPS_ZOOM = 12.5
export const BADGES_ZOOM = 15
export const STOPS_ZOOM = 16
/** Below this zoom vehicles are not drawn (or even fetched): too many and too small to be of use */
export const VEHICLES_MIN_ZOOM = 11
/** From here vehicles are full size, with their number; below, small dots */
export const VEHICLES_FULL_ZOOM = 14
/** Vehicles refresh this often (the server's realtime cache) */
export const VEHICLES_REFRESH_MS = 10_000

/**
 * Where the map opens until a location fix comes (or without location access): central Budapest (as iOS).
 */
export const DEFAULT_CENTER: [number, number] = [19.0402, 47.4979]

/** The visible area, in degrees */
export type Bounds = { north: number; south: number; east: number; west: number }
export type MapView = { center: { lat: number; lon: number }; bounds: Bounds; zoom: number }

export const inBounds = (b: Bounds, lat: number, lon: number) => lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east

/** 0 below the stop groups, 1 stop groups, 2 single stops */
export const zoomBand = (z: number) => (z >= STOPS_ZOOM ? 2 : z >= GROUPS_ZOOM ? 1 : 0)

/** The API gives stop groups this far around a point at most; the stored ones have no such limit */
const API_RADIUS = 1500
/**
 * Stop groups around the centre: the radius covers the visible area, rounded so small pans reuse the cache (coarser further
 * out). One query for every zoom (stops included), so zooming in never waits on a second fetch. `stored`: for the snapshot on the
 * device; without it the API's limit holds.
 */
export function stationsArea(view: MapView, stored: boolean) {
  const per = view.zoom < VEHICLES_FULL_ZOOM ? 100 : 500
  const round = (n: number) => Math.round(n * per) / per
  const center = { lat: round(view.center.lat), lon: round(view.center.lon) }
  // Farthest visible corner from the (rounded) centre, plus slack: a stop group's centre can sit up to ~400 m from its
  // stops, so groups just off-screen still count
  const corner = Math.max(
    distance(center, { lat: view.bounds.north, lon: view.bounds.east }),
    distance(center, { lat: view.bounds.south, lon: view.bounds.west }),
  )
  const radius = Math.min(stored ? 12_000 : API_RADIUS, Math.ceil((corner + 300) / 100) * 100)
  return { center, radius }
}

export type Bbox = { minLat: number; minLon: number; maxLat: number; maxLon: number }

/**
 * The box to ask vehicles for: the visible area padded by a fifth, grid-aligned so small pans reuse the cache (both
 * edges rounded outwards, so it always covers the view). With a trip shown alone: the box around its stops.
 */
export function vehiclesBox(bounds: Bounds | null, tripStops?: { lat: number; lon: number }[] | null): Bbox | null {
  const r3 = (n: number) => Math.round(n * 200) / 200
  const lo = (n: number) => Math.floor(n * 200) / 200
  const hi = (n: number) => Math.ceil(n * 200) / 200
  if (tripStops && tripStops.length)
    return {
      minLat: r3(Math.min(...tripStops.map((x) => x.lat)) - 0.01),
      minLon: r3(Math.min(...tripStops.map((x) => x.lon)) - 0.01),
      maxLat: r3(Math.max(...tripStops.map((x) => x.lat)) + 0.01),
      maxLon: r3(Math.max(...tripStops.map((x) => x.lon)) + 0.01),
    }
  if (!bounds) return null
  const pad = Math.max(bounds.north - bounds.south, bounds.east - bounds.west) * 0.2
  return { minLat: lo(bounds.south - pad), minLon: lo(bounds.west - pad), maxLat: hi(bounds.north + pad), maxLon: hi(bounds.east + pad) }
}

/** The visible area plus a quarter on each side: markers outside it are left off */
export function cullBounds(b: Bounds): Bounds {
  const padLat = (b.north - b.south) * 0.25
  const padLon = (b.east - b.west) * 0.25
  return { south: b.south - padLat, north: b.north + padLat, west: b.west - padLon, east: b.east + padLon }
}

/** When a vehicle's position is from (ms; 0: not said) */
export const fixTime = (x: VehiclePosition) => Number(x.timestamp) || Date.parse(x.timestamp ?? '') || 0

/**
 * A vehicle never goes back in time: the query is cached per visible area, so panning or zooming back to an earlier area can
 * hand us older positions. `seen` keeps the newest fix per vehicle (kept by the caller across renders).
 */
export function newestFixes(list: (VehiclePosition | null)[], seen: Map<string, VehiclePosition>): (VehiclePosition | null)[] {
  return list.map((v) => {
    if (!v) return v
    const known = seen.get(v.id)
    if (known && fixTime(known) > fixTime(v)) return known
    seen.set(v.id, v)
    return v
  })
}

export type PlacedVehicle = VehiclePosition & { latitude: number; longitude: number }

/**
 * The vehicles to draw: the trip's own one always, the tapped one always, others only with "show everything", the Vehicles
 * layer on, and inside the view.
 */
export function shownVehicles(
  list: (VehiclePosition | null)[],
  o: { bounds: Bounds | null; showAll: boolean; layerOn: boolean; tripId?: string | null; selected?: string | null; kinds?: Set<Category['key']> | null },
): PlacedVehicle[] {
  // Of the kinds chosen in the layers menu; a vehicle without a line belongs to no kind and stays (as on iOS)
  const ofKind = (v: VehiclePosition) => !o.kinds || !v.trip?.route || o.kinds.has(layerKind(v.trip.route))
  return list.filter(
    (v): v is PlacedVehicle =>
      !!v &&
      v.latitude != null &&
      v.longitude != null &&
      !!o.bounds &&
      // Guard on tripId: without one, undefined === undefined would keep trip-less vehicles
      ((!!o.tripId && v.trip?.tripId === o.tripId) || v.id === o.selected || (o.showAll && o.layerOn && inBounds(o.bounds, v.latitude, v.longitude) && ofKind(v))),
  )
}

/** The most prominent vehicle type at a stop decides its colour and pictogram. */
export function mainCategory(routes: RouteRef[]): Category {
  const keys = new Set(routes.map((r) => categoryOf(r).key))
  return CATEGORIES.find((c) => keys.has(c.key)) ?? CATEGORIES[CATEGORIES.length - 1]
}

/** Variants (56A, 56É…) are left out when the base line (56) is there too. */
export function baseLines(routes: RouteRef[]): RouteRef[] {
  const names = new Set(routes.map((r) => r.shortName))
  return routes.filter((r) => {
    const m = /^(\d+)\p{L}$/u.exec(r.shortName ?? '')
    return !(m && names.has(m[1]))
  })
}

/** A stop's dot colour: its first line's (a metro platform is metro-coloured), else the main kind of vehicle there */
export function stopColor(routes: RouteRef[]): string {
  const c = mainCategory(routes)
  const first = baseLines(routes)[0]
  return first ? hex(first.color, c.color) : c.color
}

/** A stop's badges in rows: one row up to four, else two even rows; `more` when there are more than fit (a grey "…" badge). */
export function badgeRows(allRoutes: RouteRef[], max = 8): { rows: RouteRef[][]; more: boolean } {
  const routes = baseLines(allRoutes)
  const shown = routes.slice(0, max)
  const perRow = shown.length > 4 ? Math.ceil(shown.length / 2) : Math.max(shown.length, 1)
  const rows: RouteRef[][] = []
  for (let i = 0; i < shown.length; i += perRow) rows.push(shown.slice(i, i + perRow))
  return { rows, more: routes.length > shown.length && rows.length > 0 }
}

/** No line assigned: a grey-slate of its own, so it doesn't read as one of the line colours */
export const UNASSIGNED_VEHICLE = '#6b727e'

/** A vehicle marker's colours and number */
export function vehicleLook(route: RouteRef | null | undefined) {
  const c = route ? categoryOf(route) : CATEGORIES[CATEGORIES.length - 1]
  const label = withoutSnow(route?.shortName ?? '').replace(/[<>&"]/g, '')
  return {
    bg: route ? hex(route.color, c.color) : UNASSIGNED_VEHICLE,
    fg: hex(route?.textColor, '#ffffff'),
    label,
    snow: hasSnow(route?.shortName),
    /** Long numbers get a bigger disc */
    long: label.length > 3,
  }
}

/** GTFS-realtime's YYYYMMDD start date as the YYYY-MM-DD service date pages take */
export const serviceDateOf = (d: string | null | undefined) => (d && /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : undefined)

/** The route types the API's line shapes are asked for, from the layers menu's line categories */
export function lineTypesOf(lines: MapLayers['lines']): RouteType[] {
  const byKey: Partial<Record<Category['key'], RouteType>> = { metro: 'SUBWAY', tram: 'TRAM', trolley: 'TROLLEYBUS', bus: 'BUS', night: 'BUS', boat: 'FERRY', hev: 'RAIL', train: 'RAIL', regional: 'BUS' }
  return [...new Set(lines.map((k) => byKey[k]).filter((x): x is RouteType => !!x))].sort()
}

type LineFeature = { type: 'Feature'; properties: { type?: RouteType; color?: string; [k: string]: unknown } | null; geometry: unknown }
export type LineCollection = { type: 'FeatureCollection'; features: LineFeature[] }

/**
 * The line shapes to draw (GeoJSON texts: the offline schedule's or the API's, and Volán's own): those of the chosen
 * categories. Day and night buses share a type; they are told apart like the Routes page does.
 */
export function chosenLines(texts: (string | null | undefined)[], lines: MapLayers['lines']): LineCollection | null {
  if (lines.length === 0 || !texts.some(Boolean)) return null
  const want = new Set(lines)
  const all = texts.flatMap((text) => (text ? (JSON.parse(text) as LineCollection).features : []))
  return { type: 'FeatureCollection', features: all.filter((f) => want.has(categoryOf({ type: f.properties?.type, color: f.properties?.color, kind: typeof f.properties?.kind === 'string' ? f.properties.kind : null }).key)) }
}

/** Stop groups worth drawing: those some line serves */
export const mapGroups = (data: NearbyStations | undefined) => (data?.stationsByRadius ?? []).filter((s) => s.routes.length > 0)

/** A line's kind for the layers menu: a replacement bus counts as what it replaces (as on the Routes page, and on iOS) */
export const layerKind = (r: RouteRef): Category['key'] => replacesCategory(r) ?? categoryOf(r).key

/**
 * The kinds the layers menu narrows the map to, or null when it shows every kind: with none ticked (the default: no line
 * shapes, every stop and vehicle) and with all of them ticked.
 */
export function chosenKinds(lines: MapLayers['lines']): Set<Category['key']> | null {
  const want = new Set(lines)
  return want.size === 0 || CATEGORIES.every((c) => want.has(c.key)) ? null : want
}

/**
 * The stop groups to draw under the chosen kinds: a group (and each platform in it) stays while one of its lines is of a
 * kind that is on, with only those lines left, so its dot's colour and its badges follow what is shown. A stop without
 * lines shows only when nothing is narrowed.
 */
export function kindGroups(groups: Station[], kinds: Set<Category['key']> | null): Station[] {
  if (!kinds) return groups
  const on = (r: RouteRef | null): r is RouteRef => !!r && kinds.has(layerKind(r))
  return groups.flatMap((g) => {
    const routes = g.routes.filter(on)
    if (routes.length === 0) return []
    const stops = g.stops?.map((s) => ({ ...s, routes: (s.routes ?? []).filter(on) })).filter((s) => s.routes.length > 0)
    return [{ ...g, routes, ...(g.stops ? { stops } : {}) }]
  })
}

/** A group's platforms with a position and a line */
export const placedStops = (station: Station) => (station.stops ?? []).filter((s) => s.lat != null && s.lon != null && (s.routes ?? []).some(Boolean))

/** One stop of a trip on the map */
export type TripMapStop = {
  stopId: string
  stationId: string | null
  name: string
  lat: number
  lon: number
  time: Date
  passed: boolean
  strong?: boolean
  /** Realtime status of this time (colours the label; live data gets the live mark) */
  status: RealtimeStatus
}

/** The selection key of a whole stop group: a platform can have the very same id as its group (Clark Ádám tér), so groups are told apart */
export const groupKey = (stationId: string) => `station:${stationId}`

/** Where a stop's card leads: the stop group's page, maybe with the platform, the trip and the time you get there */
export type StationLink = { stationId: string; from?: string; trip?: string; at?: string }

/** The tapped stop (a whole group when zoomed out, a single platform when zoomed in), for its bottom card */
export type StopSelection = {
  link: StationLink
  name: string
  headsigns?: string[]
  routes: RouteRef[]
  platforms?: number | null
  time?: { time: Date; status: RealtimeStatus } | null
}

export function stopSelection(
  selected: string | null,
  groups: Station[],
  trip?: { tripId: string; headsign: string | null; stops: TripMapStop[] } | null,
): StopSelection | null {
  if (!selected) return null
  // A stop of the trip on show: its time (coloured like the stop list) and where the trip is headed
  const ts = trip?.stops.find((x) => x.stopId === selected)
  if (ts && trip) {
    const at = new Date(ts.time.getTime() - 60_000).toISOString()
    return {
      name: ts.name,
      headsigns: trip.headsign ? [trip.headsign] : undefined,
      routes: [],
      platforms: null,
      time: ts,
      link: { stationId: ts.stationId ?? ts.stopId, from: ts.stopId, trip: trip.tripId, at },
    }
  }
  for (const st of groups) {
    if (groupKey(st.stationId) === selected)
      return {
        name: st.name,
        headsigns: undefined,
        routes: st.routes.filter((r): r is NonNullable<typeof r> => !!r),
        // The same platforms the station page counts: those a line serves
        platforms: (st.stops ?? []).filter((p) => (p.routes ?? []).some(Boolean)).length,
        time: null,
        link: { stationId: st.stationId },
      }
    const p = st.stops?.find((x) => x.stopId === selected)
    if (p)
      return {
        name: p.name ?? st.name,
        headsigns: p.headsigns ?? [],
        platforms: null,
        time: null,
        routes: (p.routes ?? []).filter((r): r is NonNullable<typeof r> => !!r),
        link: { stationId: st.stationId, from: p.stopId },
      }
  }
  return null
}

/** The query string of a station link (`?from=…&trip=…&at=…`, or '') */
export function stationQuery(l: StationLink) {
  const q = [l.from && `from=${encodeURIComponent(l.from)}`, l.trip && `trip=${encodeURIComponent(l.trip)}`, l.at && `at=${encodeURIComponent(l.at)}`].filter(Boolean)
  return q.length ? `?${q.join('&')}` : ''
}
