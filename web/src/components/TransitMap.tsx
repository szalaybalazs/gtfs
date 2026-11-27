import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LngLatBounds } from 'maplibre-gl'
import { lazy, useEffect, useMemo, useRef, useState } from 'react'
import type { LngLatBoundsLike } from 'maplibre-gl'
import { useLocation as useRouterLocation, useNavigate, useNavigationType } from 'react-router'
import { LayersThree } from '@mynaui/icons-react'
import { CloseIcon, LocationIcon } from './Icons'


import { recallMap, rememberMap } from '../lib/mapMemory'
import { useSheetHistory } from '../lib/useSheetHistory'
import StopInfoCard from './StopInfoCard'
import MapCard from './MapCard'
import VehicleInfoCard, { DelayStatus } from './VehicleInfoCard'
import { latestDelay } from '@gone/shared/delay'
import { useScheduleLines, useScheduleVia } from '@gone/shared/schedule/store'
import { gql, MAP_STOPS_QUERY, ROUTE_LINES_QUERY, TRIP_QUERY, VEHICLES_QUERY, type NearbyStations, type RouteRef, type TripDetails, type VehiclePosition, type Vehicles } from '@gone/shared/api'
import { prefetchStation, prefetchTripPath, tripKey } from '@gone/shared/prefetch'
import { distance } from '@gone/shared/geo'
import { BADGES_ZOOM, groupIcon, GROUPS_ZOOM, STOPS_ZOOM, vehicleIcon } from '../lib/mapIcons'
import { formatTime } from '@gone/shared/time'
import { LIVE_ICON_HTML, statusCss, type RealtimeStatus } from '@gone/shared/realtimeStatus'
import { categoryOf } from '@gone/shared/categories'
import { useMapLayers } from '@gone/shared/mapLayers'
import LayersMenu from './LayersMenu'
import { isDark } from '../lib/basemap'
import { tappedMarker, useGeoJson, useGlMap, useMarkers, VEHICLES_MIN_ZOOM, VEHICLES_FULL_ZOOM, type GlMap, type HtmlMarker } from '../lib/glmap'
import { useGeolocation } from '../lib/useGeolocation'
import { useT } from '@gone/shared/i18n'
import { track } from '../lib/analytics'

// Loaded on demand: both pages import this map
const loadTripPage = () => import('../pages/TripPage')
const loadStationPage = () => import('../pages/StationPage')
const TripSheet = lazy(loadTripPage)
const StationSheet = lazy(loadStationPage)

/**
 * Where the map opens without location access: Széll Kálmán tér.
 * TODO: on the long run, open on a view that covers all of Budapest, or make
 * the start point a setting (e.g. home stop / last viewed position).
 */
const DEFAULT_CENTER: [number, number] = [19.0236, 47.5073]

/** One trip drawn on top of the map: its path, its stops with times, and its vehicle. */
export type TripOverlay = {
  tripId: string
  color: string
  headsign: string | null
  path: [number, number][] // [lon, lat]
  stops: {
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
  }[]
}


type View = { center: { lat: number; lon: number }; bounds: LngLatBounds; zoom: number }
const round5 = (n: number) => Math.round(n * 1e5) / 1e5
const trackStop = (kind: 'stop' | 'station', id: string, lat: number, lon: number) =>
  track('map_stop_click', { kind, id, lat: round5(lat), lon: round5(lon) })

const viewOf = (map: GlMap): View => {
  const c = map.getCenter()
  return { center: { lat: c.lat, lon: c.lng }, bounds: map.getBounds(), zoom: map.getZoom() }
}

/**
 * The transit map: stop groups / stops, live vehicles, your location. Used
 * full screen on the Map page and, with a `trip` overlay, from a trip: then
 * only that trip (path, stops with times, its vehicle) shows until you ask for
 * everything else too.
 */
export default function TransitMap({
  trip,
  bounds,
  onClose,
  compact = false,
  only,
}: {
  trip?: TripOverlay
  /** Just these stops, drawn like on the main map (`current` selected): a stop group's snippet on its page */
  only?: { stops: NonNullable<NearbyStations['stationsByRadius'][number]['stops']>; current?: string | null }
  /** A small, non-interactive preview of a trip: no cards, buttons or taps (the page wraps it to open the full map) */
  compact?: boolean
  bounds?: LngLatBoundsLike
  /** Shows a ✕ (top right) that calls this */
  onClose?: () => void
}) {
  const t = useT()
  const location = useGeolocation()
  const container = useRef<HTMLDivElement>(null)
  // The Map page's own map (not a preview, nor one opened full screen over a page)
  const main = !compact && !onClose
  const route = useRouterLocation()
  const navType = useNavigationType()
  // Back onto the Map page: the view and the sheet as they were left
  const [restored] = useState(() => (main && navType === 'POP' ? recallMap(route.key) : null))
  // Only until that sheet is closed: a card opened afterwards starts small
  const [returning, setReturning] = useState(!!restored)
  const map = useGlMap(container, bounds ? { bounds, padding: compact ? 24 : 48, interactive: !compact } : { center: restored?.center ?? DEFAULT_CENTER, zoom: restored?.zoom ?? 15 })
  // With a trip: just that trip until "show everything"
  const [showAll, setShowAll] = useState(!trip && !only)
  const [layers] = useMapLayers()
  const [layersOpen, setLayersOpen] = useState(false)
  const navigate = useNavigate()
  const [view, setView] = useState<View | null>(null)
  // Which zoom band the map is in (0 groups off, 1 groups, 2 single stops). Follows the zoom live, and only changes when a threshold is crossed.
  const [band, setBand] = useState(0)
  // Badges follow the live zoom too (crossing BADGES_ZOOM mid-gesture starts the fade at once)
  const [badgesLive, setBadgesLive] = useState(false)
  // Vehicles are drawn from VEHICLES_MIN_ZOOM (as small dots first, then full markers)
  const [vehHtml, setVehHtml] = useState(false)
  const [selectedStop, setSelectedStop] = useState<string | null>(restored?.selectedStop ?? null)
  const [selected, setSelected] = useState<string | null>(restored?.selected ?? null)

  // The Map page's own sheet only (a full-screen map opened over a page closes with its ✕)
  const closeCard = () => {
    setSelected(null)
    setSelectedStop(null)
    setReturning(false)
  }
  useSheetHistory(main, !!(selected || selectedStop), closeCard)

  useEffect(() => {
    if (!map) return
    setView(viewOf(map))
    const bandOf = (z: number) => (z >= STOPS_ZOOM ? 2 : z >= GROUPS_ZOOM ? 1 : 0)
    setBand(bandOf(map.getZoom()))
    setBadgesLive(map.getZoom() >= BADGES_ZOOM)
    setVehHtml(map.getZoom() >= VEHICLES_MIN_ZOOM)
    // Live zoom: the stop groups and single stops switch the moment the threshold is crossed, not when the gesture ends
    // Vehicles' size and number switch at VEHICLES_FULL_ZOOM through CSS variables on the map (no per-marker work)
    const setVz = () => {
      // Two sizes, switched at one zoom with a CSS transition (the disc grows while the number and arrow fade and scale in, like a stop's badges)
      const full = map.getZoom() >= VEHICLES_FULL_ZOOM
      const st = map.getContainer().style
      st.setProperty('--vd', full ? '28' : '14')
      st.setProperty('--vl', full ? '1' : '0')
    }
    setVz()
    const onZoom = () => {
      setVz()
      setBand(bandOf(map.getZoom()))
      setBadgesLive(map.getZoom() >= BADGES_ZOOM)
      setVehHtml(map.getZoom() >= VEHICLES_MIN_ZOOM)
    }
    map.on('zoom', onZoom)
    // Where people look (for a heatmap): the centre once the map has settled for a moment
    let centreTimer: ReturnType<typeof setTimeout> | undefined
    const onMove = () => {
      setView(viewOf(map))
      clearTimeout(centreTimer)
      centreTimer = setTimeout(() => {
        const c = map.getCenter()
        track('map_view', { lat: Math.round(c.lat * 1e4) / 1e4, lon: Math.round(c.lng * 1e4) / 1e4, zoom: Math.round(map.getZoom() * 10) / 10 })
      }, 1500)
    }
    // Tapping empty map clears the selection
    // Tapping empty map clears a selected stop; the vehicle card stays until its ✕
    const onClick = () => {
      if (tappedMarker()) return
      setSelectedStop(null)
    }
    map.on('moveend', onMove)
    map.on('click', onClick)
    return () => {
      clearTimeout(centreTimer)
      map.off('moveend', onMove)
      map.off('zoom', onZoom)
      map.off('click', onClick)
    }
  }, [map])

  useEffect(() => {
    if (map && location.coords) map.flyTo({ center: [location.coords.lon, location.coords.lat], zoom: 15.5 })
  }, [map, location.coords])

  // Stop groups around the centre; radius covers the visible area (capped), rounded so small pans reuse the cache
  const enabled = !!view && band >= 1 && showAll && layers.stops
  const round = (n: number) => Math.round(n * 500) / 500
  const center = view ? { lat: round(view.center.lat), lon: round(view.center.lon) } : { lat: 0, lon: 0 }
  // Farthest visible corner from the (rounded) centre, plus slack: a stop group's
  // centre can sit up to ~400 m from its stops, so groups just off-screen still count
  const corner = view
    ? Math.max(
        distance(center, { lat: view.bounds.getNorth(), lon: view.bounds.getEast() }),
        distance(center, { lat: view.bounds.getSouth(), lon: view.bounds.getWest() }),
      )
    : 0
  // One query for every zoom (stops included), so zooming in never waits on a second fetch
  const radius = Math.min(1500, Math.ceil((corner + 300) / 100) * 100)
  const stations = useQuery({
    queryKey: ['mapStations', center, radius],
    queryFn: () => gql<NearbyStations>(MAP_STOPS_QUERY, { ...center, radius }),
    enabled,
    staleTime: 60 * 60_000,
    placeholderData: (prev) => prev,
  })

  // Vehicles in the visible area only (padded a little), every 30 s (the server's realtime cache)
  // Grid-aligned so small pans reuse the cache; the box always covers the view (rounding both edges to nearest could shrink it to nothing when zoomed far in)
  const r3 = (n: number) => Math.round(n * 200) / 200
  const lo = (n: number) => Math.floor(n * 200) / 200
  const hi = (n: number) => Math.ceil(n * 200) / 200
  const pad = view ? Math.max(view.bounds.getNorth() - view.bounds.getSouth(), view.bounds.getEast() - view.bounds.getWest()) * 0.2 : 0
  const tripBox =
    trip && !showAll && trip.stops.length
      ? {
          minLat: r3(Math.min(...trip.stops.map((x) => x.lat)) - 0.01),
          minLon: r3(Math.min(...trip.stops.map((x) => x.lon)) - 0.01),
          maxLat: r3(Math.max(...trip.stops.map((x) => x.lat)) + 0.01),
          maxLon: r3(Math.max(...trip.stops.map((x) => x.lon)) + 0.01),
        }
      : null
  const vbox = tripBox ?? (view
    ? {
        minLat: lo(view.bounds.getSouth() - pad),
        minLon: lo(view.bounds.getWest() - pad),
        maxLat: hi(view.bounds.getNorth() + pad),
        maxLon: hi(view.bounds.getEast() + pad),
      }
    : null)
  const vehicleQuery = useQuery({
    queryKey: ['vehicles', vbox],
    queryFn: () => gql<Vehicles>(VEHICLES_QUERY, { bbox: vbox }),
    // Zoomed far out nothing is drawn, so nothing is fetched (a trip's own vehicle excepted)
    enabled: !only && !!vbox && (!!tripBox || (view?.zoom ?? 0) >= VEHICLES_MIN_ZOOM),
    refetchInterval: 10_000,
    staleTime: 8_000,
    placeholderData: (prev) => prev,
  })
  // A vehicle never goes back in time: the query is cached per visible area, so panning or zooming back to an
  // earlier area can hand us older positions. Keep the newest fix we've seen per vehicle.
  // Keep the last known data of the tapped vehicle, so its card stays when it leaves the view
  const [lastSelected, setLastSelected] = useState<VehiclePosition | null>(restored?.vehicle ?? null)
  const fresh = (vehicleQuery.data?.vehiclePositions ?? []).find((v) => v?.id === selected) ?? null
  useEffect(() => {
    if (fresh) setLastSelected(fresh)
  }, [fresh])
  const selectedVehicle = selected ? (fresh ?? (lastSelected?.id === selected ? lastSelected : null)) : null
  const newest = useRef(new Map<string, VehiclePosition>())
  const vehicles = useMemo(
    () =>
      (vehicleQuery.data?.vehiclePositions ?? [])
        .map((v) => {
          if (!v) return v
          const ts = (x: VehiclePosition) => Number(x.timestamp) || Date.parse(x.timestamp ?? '') || 0
          const seen = newest.current.get(v.id)
          if (seen && ts(seen) > ts(v)) return seen
          newest.current.set(v.id, v)
          return v
        })
        .filter(
        (v): v is VehiclePosition & { latitude: number; longitude: number } =>
          !!v &&
          v.latitude != null &&
          v.longitude != null &&
          !!view &&
          // The trip's own vehicle always; others only with "show everything" + the Vehicles layer.
          // (Guard on trip: without one, undefined === undefined would keep trip-less vehicles.)
          ((!!trip && v.trip?.tripId === trip.tripId) || v.id === selected || (showAll && layers.vehicles && view.bounds.contains([v.longitude, v.latitude]))),
      ),
    [vehicleQuery.data, view, showAll, trip?.tripId, layers.vehicles, selected],
  )

  const groups = useMemo(() => (stations.data?.stationsByRadius ?? []).filter((s) => s.routes.length > 0), [stations.data])

  // Only the zoom thresholds matter for the icons, not the raw zoom (that would rebuild every icon on each zoom gesture)
  const stopsZoom = band >= 2
  const badgesZoom = badgesLive
  // Markers only near the visible area (the query radius reaches well beyond the screen)
  const cull = useMemo(() => {
    if (!view) return null
    const b = view.bounds
    const padLat = (b.getNorth() - b.getSouth()) * 0.25
    const padLon = (b.getEast() - b.getWest()) * 0.25
    return { s: b.getSouth() - padLat, n: b.getNorth() + padLat, w: b.getWest() - padLon, e: b.getEast() + padLon }
  }, [view])

  // Stop groups (big cards) when zoomed out, single stops (small cards with their direction) when zoomed in
  const stopMarkers = useMemo(() => {
    const markers: HtmlMarker[] = []
    for (const s of only?.stops ?? []) {
      if (s.lat == null || s.lon == null) continue
      const sel = s.stopId === only!.current
      const routes = (s.routes ?? []).filter((r) => r != null)
      markers.push({ key: `stop:${s.stopId}`, at: [s.lon, s.lat], ...groupIcon({ name: s.name ?? s.stopId, routes }, true, sel), selected: sel, z: sel ? 1000 : 0 })
    }
    if (!enabled) return markers
    for (const station of groups) {
      const stops = (station.stops ?? []).filter((s) => s.lat != null && s.lon != null && (s.routes ?? []).some(Boolean))
      if (stopsZoom && stops.length > 0) {
        for (const s of stops) {
          const sel = selectedStop === s.stopId
          if (!sel && cull && (s.lat! < cull.s || s.lat! > cull.n || s.lon! < cull.w || s.lon! > cull.e)) continue
          const routes = (s.routes ?? []).filter((r) => r != null)
          markers.push({
            key: `stop:${s.stopId}`,
            at: [s.lon!, s.lat!],
            ...groupIcon({ name: s.name ?? station.name, routes }, true, sel),
            selected: sel,
            z: sel ? 1000 : 0,
            // The card only selects; the popup at the bottom is what opens the stop
            onClick: () => (trackStop('stop', s.stopId, s.lat!, s.lon!), setSelectedStop(s.stopId), setSelected(null)),
          })
        }
      } else {
        const sel = selectedStop === station.stationId
        if (!sel && cull && (station.lat < cull.s || station.lat > cull.n || station.lon < cull.w || station.lon > cull.e)) continue
        markers.push({
          key: `group:${station.stationId}`,
          at: [station.lon, station.lat],
          // First tap shows the card (or highlights it); tapping it again opens the stop
          ...groupIcon(station, badgesZoom || sel, sel),
          selected: sel,
          z: sel ? 1000 : 0,
          onClick: () => (trackStop('station', station.stationId, station.lat, station.lon), setSelectedStop(station.stationId), setSelected(null)),
        })
      }
    }
    return markers
  }, [enabled, groups, stopsZoom, badgesZoom, cull, selectedStop, navigate, only])


  const me = useMemo<HtmlMarker[]>(
    () =>
      location.coords
        ? [
            {
              key: 'me',
              at: [location.coords.lon, location.coords.lat],
              html: '<div style="width:18px;height:18px;box-sizing:border-box;border-radius:50%;background:#2563eb;border:3px solid #fff"></div>',
              size: [18, 18],
              z: 1500,
            },
          ]
        : [],
    [location.coords],
  )

  // Lines layer: every line of the chosen types, under everything else, in its own colour
  const lineTypes = [...new Set(layers.lines.map((k) => ({ metro: 'SUBWAY', tram: 'TRAM', trolley: 'TROLLEYBUS', bus: 'BUS', night: 'BUS', boat: 'FERRY' })[k as string]).filter(Boolean))].sort()
  // From the offline schedule's file; the API only while there is none
  const storedLines = useScheduleLines()
  const linesQuery = useQuery({
    queryKey: ['routeLines', lineTypes],
    queryFn: () => gql<{ routeLines: string }>(ROUTE_LINES_QUERY, { types: lineTypes }),
    enabled: lineTypes.length > 0 && showAll && !storedLines,
    staleTime: 24 * 60 * 60_000,
  })
  const lines = useMemo(() => {
    const text = storedLines ?? linesQuery.data?.routeLines
    if (!text || lineTypes.length === 0 || !showAll) return null
    const all = JSON.parse(text) as GeoJSON.FeatureCollection
    const want = new Set(layers.lines)
    // Day vs night buses share a type; tell them apart like the Routes page does
    const features = all.features.filter((f) => want.has(categoryOf({ type: f.properties!.type, color: f.properties!.color }).key))
    return { type: 'FeatureCollection', features } as GeoJSON.FeatureCollection
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedLines, linesQuery.data, layers.lines.join(','), showAll])
  useGeoJson(map, 'route-lines', lines, [
    {
      id: 'route-lines',
      type: 'line',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-opacity': 0.85,
        // Metro a bit bolder; all thicker as you zoom in
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, ['case', ['==', ['get', 'type'], 'SUBWAY'], 2.5, 1.2], 16, ['case', ['==', ['get', 'type'], 'SUBWAY'], 7, 4]],
      },
    },
  ])

  // The selected vehicle stays on the map even when the area query no longer includes it (zoomed in past it)
  const shownVehicles = useMemo(
    () => (selectedVehicle && selectedVehicle.latitude != null && selectedVehicle.longitude != null && !vehicles.some((v) => v.id === selected) ? [...vehicles, selectedVehicle as (typeof vehicles)[number]] : vehicles),
    [vehicles, selectedVehicle, selected],
  )
  // Every vehicle is a marker from the minimum zoom; further out only the selected one (and the trip's) is drawn
  const tapVehicle = (v: (typeof shownVehicles)[number]) => {
    // Tapping the active vehicle again does nothing: the card's button opens the trip
    if (selected === v.id) return
    track('map_vehicle_click', {
      line: v.trip?.route?.shortName ?? null,
      trip_id: v.trip?.tripId ?? null,
      lat: round5(v.latitude!),
      lon: round5(v.longitude!),
    })
    setSelected(v.id)
    setSelectedStop(null)
  }
  const vehicleMarkers = useMemo<HtmlMarker[]>(
    () =>
      shownVehicles.filter((v) => vehHtml || v.id === selected || (!!trip && v.trip?.tripId === trip.tripId)).map((v) => ({
        key: `veh:${v.id}`,
        at: [v.longitude, v.latitude],
        ...vehicleIcon(v.trip?.route ?? null, v.bearing),
        selected: selected === v.id,
        // Above every stop and label (a selected stop and a trip's stops included), so a vehicle fully covers what it's over
        z: selected === v.id ? 5000 : 4000,
        // First tap: details card. Tap the same vehicle again: open its trip.
        onClick: compact ? undefined : () => tapVehicle(v),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownVehicles, band, vehHtml, selected, compact, trip],
  )

  // The trip: its path as a line in the line's colour, its stops as dots with the time it gets there
  const tripPathData = useMemo<GeoJSON.Feature | null>(
    () => (trip && trip.path.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: trip.path } } : null),
    [trip],
  )
  useGeoJson(
    map,
    'trip-path',
    tripPathData,
    [
      // The white casing lifts the line off the map; in dark mode a pure black line (night buses) keeps none, or it reads as a white outline
      { id: 'trip-path-casing', type: 'line', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': isDark() && /^#?0{3}(0{3})?$/.test(trip?.color ?? '') ? 0 : 1 } },
      { id: 'trip-path', type: 'line', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': trip?.color ?? '#2563eb', 'line-width': 5 } },
    ],
  )
  // A trip's time labels show only where they fit: a label that would cover another stop's dot or another label is left
  // off (worked out in screen pixels for the settled zoom). The selected stop's label goes first, then in stop order.
  const tripZoom = view?.zoom
  const fittingLabels = useMemo(() => {
    const out = new Set<string>()
    if (!map || !trip) return out
    const DOT_R = 7.5 + 2 // the dot and a little air
    const pts = trip.stops.map((s) => ({ s, p: map.project([s.lon, s.lat]) }))
    const placed: { l: number; t: number; r: number; b: number }[] = []
    const order = [...pts].sort((a, b) => Number(b.s.stopId === selectedStop) - Number(a.s.stopId === selectedStop))
    for (const { s, p } of order) {
      // Same box as the label below: 10 px right of the centre, 18 px tall; width estimated from the text (+ the live mark)
      const w = 10 + formatTime(s.time).length * 6.5 + (s.status !== 'scheduled' ? 12 : 0)
      const box = { l: p.x + 10, t: p.y - 9, r: p.x + 10 + w, b: p.y + 9 }
      const hitsDot = pts.some(
        (o) => o.s !== s && o.p.x + DOT_R > box.l && o.p.x - DOT_R < box.r && o.p.y + DOT_R > box.t && o.p.y - DOT_R < box.b,
      )
      const hitsLabel = placed.some((q) => q.l < box.r && q.r > box.l && q.t < box.b && q.b > box.t)
      if (hitsDot || hitsLabel) continue
      placed.push(box)
      out.add(`${s.stopId}:${s.time.getTime()}`)
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, trip, selectedStop, tripZoom])
  const tripStopMarkers = useMemo<HtmlMarker[]>(
    () =>
      (trip?.stops ?? []).flatMap((s) => {
        const sel = selectedStop === s.stopId
        const id = `${s.stopId}:${s.time.getTime()}`
        const faded = `opacity:${s.passed && !sel ? 0.5 : 1}`
        // Like any stop: the tap selects it, the card at the bottom opens it
        const onClick = compact ? undefined : () => (setSelectedStop(s.stopId), setSelected(null))
        // Same dot as the stops on the main map (in the line's colour; the stop you came from is dark), with the time instead of the platform's badges
        const dot =
          `<div style="position:absolute;left:-22px;top:-22px;width:44px;height:44px;border-radius:50%"></div>` +
          `<div style="position:absolute;left:-7.5px;top:-7.5px;width:15px;height:15px;box-sizing:border-box;border-radius:50%;background:${s.strong ? '#111' : trip!.color};border:2px solid #fff"></div>`
        // Coloured like the stop list (late red, early purple, on time green), live mark when it's realtime
        const live = s.status !== 'scheduled'
        const label = `<div style="position:absolute;left:10px;top:-9px;width:max-content;display:flex;align-items:center;gap:2px;font:600 11px/18px system-ui;padding:0 5px;border-radius:5px;background:rgb(255 255 255/.92);color:${statusCss[s.status] === 'inherit' ? '#111' : statusCss[s.status]}">${formatTime(s.time)}${live ? LIVE_ICON_HTML : ''}</div>`
        const markers: HtmlMarker[] = [
          { key: `tripstop:${id}`, at: [s.lon, s.lat], html: `<div style="${faded}">${dot}</div>`, selected: sel, z: sel ? 3000 : 800, onClick },
        ]
        // The label is its own marker, above every stop dot (vehicles stay above both)
        if (fittingLabels.has(id)) markers.push({ key: `triplabel:${id}`, at: [s.lon, s.lat], html: `<div style="${faded}">${label}</div>`, z: sel ? 3100 : 900, onClick })
        return markers
      }),
    [trip, selectedStop, compact, fittingLabels],
  )
  const allMarkers = useMemo(() => [...stopMarkers, ...tripStopMarkers, ...vehicleMarkers, ...me], [stopMarkers, tripStopMarkers, vehicleMarkers, me])
  useMarkers(map, allMarkers)


  // The tapped stop (a whole group when zoomed out, a single platform when zoomed in), for its bottom card
  const selectedStopInfo = useMemo(() => {
    if (!selectedStop) return null
    // A stop of the trip on show: its time (coloured like the stop list) and where the trip is headed
    const ts = trip?.stops.find((x) => x.stopId === selectedStop)
    if (ts) {
      const at = new Date(ts.time.getTime() - 60_000).toISOString()
      return {
        name: ts.name,
        headsigns: trip!.headsign ? [trip!.headsign] : undefined,
        routes: [] as RouteRef[],
        platforms: null,
        time: ts,
        to: `/stations/${encodeURIComponent(ts.stationId ?? ts.stopId)}?from=${encodeURIComponent(ts.stopId)}&trip=${encodeURIComponent(trip!.tripId)}&at=${encodeURIComponent(at)}`,
      }
    }
    for (const st of groups) {
      if (st.stationId === selectedStop)
        return {
            name: st.name,
          headsigns: undefined,
          routes: st.routes.filter((r): r is NonNullable<typeof r> => !!r),
          // The same platforms the station page counts: those a line serves
          platforms: (st.stops ?? []).filter((p) => (p.routes ?? []).some(Boolean)).length,
          time: null,
          to: `/stations/${encodeURIComponent(st.stationId)}`,
        }
      const p = st.stops?.find((x) => x.stopId === selectedStop)
      if (p)
        return {
          name: p.name ?? st.name,
          headsigns: p.headsigns ?? [],
          platforms: null,
          time: null,
          routes: (p.routes ?? []).filter((r): r is NonNullable<typeof r> => !!r),
          to: `/stations/${encodeURIComponent(st.stationId)}?from=${encodeURIComponent(p.stopId)}`,
        }
    }
    return null
  }, [selectedStop, groups, trip])
  // Just restored, the stops around may not be back yet
  const stopCard = selectedStopInfo ?? (restored && restored.selectedStop === selectedStop ? restored.stop : null)

  useEffect(() => {
    if (!main || !map || route.pathname !== '/map') return
    const c = map.getCenter()
    rememberMap({ key: route.key, center: [c.lng, c.lat], zoom: map.getZoom(), selected, selectedStop, vehicle: selectedVehicle, stop: stopCard })
  }, [main, map, view, route.key, route.pathname, selected, selectedStop, selectedVehicle, stopCard])

  return (
    <div className="relative h-full w-full">
      {/* isolate: markers' z-index stays inside the map, so cards and buttons always draw above them */}
      <div className="absolute inset-0 isolate">
        <div ref={container} className="h-full w-full bg-canvas" />
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={t('map.close')}
          className="absolute top-[calc(env(safe-area-inset-top)+0.75rem)] right-3 z-20 rounded-full bg-surface p-2.5 shadow-lg active:opacity-60"
        >
          <CloseIcon className="h-5 w-5" />
        </button>
      )}
      {/* Layers (like Google Maps): vehicles, stops, lines by type */}
      {showAll && (
        <button
          type="button"
          onClick={() => setLayersOpen((v) => !v)}
          aria-label={t('layers.title')}
          aria-expanded={layersOpen}
          className={`absolute right-4 bottom-[calc(env(safe-area-inset-bottom)+5.25rem)] z-10 flex h-12 w-12 items-center justify-center rounded-full bg-surface shadow-lg active:opacity-60 ${
            layersOpen ? 'text-accent' : ''
          }`}
        >
          <LayersThree className="h-5 w-5" />
        </button>
      )}
      {layersOpen && showAll && <LayersMenu onClose={() => setLayersOpen(false)} />}
      {trip && !compact && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-pressed={showAll}
          className={`absolute top-[calc(env(safe-area-inset-top)+0.75rem)] left-3 z-20 rounded-full px-4 py-2.5 text-[15px] font-semibold shadow-lg active:opacity-70 ${
            showAll ? 'bg-accent text-white' : 'bg-surface'
          }`}
        >
          {showAll ? t('map.onlyThisTrip') : t('map.showEverything')}
        </button>
      )}
      {!compact && (selectedVehicle || stopCard) && (
        <SelectionCard
          vehicle={selectedVehicle}
          stop={stopCard}
          restored={returning}
          onClose={closeCard}
        />
      )}
      {import.meta.env.DEV && !compact && map && <ZoomDebug map={map} />}
      {!compact && <button
        type="button"
        onClick={location.request}
        aria-label={t('map.showMyLocation')}
        className={`absolute right-4 z-10 flex h-12 w-12 items-center justify-center rounded-full bg-surface text-accent shadow-lg active:opacity-70 ${
          'bottom-[calc(env(safe-area-inset-bottom)+1.5rem)]'
        }`}
      >
        <LocationIcon filled={!!location.coords} className={`h-5 w-5 ${location.loading ? 'animate-pulse' : ''}`} />
      </button>}
    </div>
  )
}

/** Dev only: the live zoom level in a corner of the map */
function ZoomDebug({ map }: { map: GlMap }) {
  const [z, setZ] = useState(map.getZoom())
  useEffect(() => {
    const on = () => setZ(map.getZoom())
    map.on('zoom', on)
    return () => void map.off('zoom', on)
  }, [map])
  return (
    <div className="pointer-events-none absolute bottom-[calc(env(safe-area-inset-bottom)+6rem)] left-3 z-10 rounded-md bg-black/70 px-2 py-1 font-mono text-xs text-white">
      zoom {z.toFixed(2)}
    </div>
  )
}

export type StopSelection = { to: string; name: string; headsigns?: string[]; routes: RouteRef[]; platforms?: number | null; time?: { time: Date; status: keyof typeof statusCss } | null }

/**
 * The tapped vehicle or stop: the top of its page, as a card over the map. One component for both, so a new selection
 * updates the open card instead of replacing it.
 */
function SelectionCard({ vehicle: v, stop, restored, onClose }: { vehicle?: VehiclePosition | null; stop?: StopSelection | null; restored: boolean; onClose: () => void }) {
  const t = useT()
  // Re-render every second so the age counts up continuously between refreshes
  const [, tick] = useState(0)
  const ticking = !!v
  useEffect(() => {
    if (!ticking) return
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [ticking])
  // The vehicle's trip, for its delay (refreshed with the vehicle)
  const tripId = v?.trip?.tripId ?? null
  const d = v?.tripStartDate
  const serviceDate = d && /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : undefined
  const trip = useQuery({
    queryKey: tripKey(tripId ?? '', serviceDate),
    queryFn: () => gql<TripDetails>(TRIP_QUERY, { id: tripId, serviceDate }),
    enabled: !!tripId,
    staleTime: 10_000,
    refetchInterval: 10_000,
  })
  const delay = trip.data?.trip ? latestDelay(trip.data.trip.stops, Date.now()) : null
  const linked = v?.trip ? tripUrl(v) : null
  // Fetch what's below the header as soon as something is selected, so pulling the sheet up shows it ready.
  // (The card's own query covers the trip; departures come from the offline schedule at once.)
  const qc = useQueryClient()
  const stationId = !v && stop ? decodeURIComponent(stop.to.split('?')[0].split('/')[2]) : null
  useEffect(() => {
    if (stationId) {
      void loadStationPage()
      void prefetchStation(qc, stationId)
    }
  }, [qc, stationId])
  useEffect(() => {
    if (tripId) {
      void loadTripPage()
      void prefetchTripPath(qc, tripId, serviceDate)
    }
  }, [qc, tripId, serviceDate])
  // The stored schedule knows the via at once; the trip query then corrects where the vehicle is
  const via = useScheduleVia(tripId, serviceDate, trip.data?.trip?.stops)
  // The trip page reads the same query, so both show the same age; the map's own report covers the wait for it
  const reported = trip.data?.trip?.vehicle?.timestamp ?? v?.timestamp
  const age = reported ? Math.max(0, (Date.now() - new Date(reported).getTime()) / 1000) : null
  if (!v) {
    const s = stop!
    return (
      // The top of the stop's page, as a card over the map
      <MapCard restored={restored} onClose={onClose} action={{
        to: s.to,
        label: t('card.departures'),
        page: <StationSheet key={s.to} sheet={{ stationId: decodeURIComponent(s.to.split('?')[0].split('/')[2]), query: s.to.split('?')[1] }} />,
      }}>
        <StopInfoCard
          bare
          name={s.name}
          headsigns={s.headsigns}
          routes={s.routes}
          note={s.platforms != null ? t('card.stops', { n: s.platforms }) : undefined}
          compact={s.platforms != null}
        >
          {s.time && (
            <p className="mt-1.5 flex items-center gap-1 text-[15px] font-semibold tabular-nums" style={{ color: statusCss[s.time.status] === 'inherit' ? undefined : statusCss[s.time.status] }}>
              {formatTime(s.time.time)}
              {s.time.status !== 'scheduled' && <span dangerouslySetInnerHTML={{ __html: LIVE_ICON_HTML }} />}
            </p>
          )}
        </StopInfoCard>
      </MapCard>
    )
  }
  return (
    <MapCard restored={restored} onClose={onClose} action={linked && tripId ? { to: linked, label: t('card.openTrip'), page: <TripSheet key={tripId} sheet={{ tripId, date: serviceDate }} /> } : null}>
      <VehicleInfoCard
        bare
        route={v.trip?.route}
        headsign={v.trip?.headsign}
        model={v.vehicleModel}
        plate={v.vehicleLicensePlate}
        wheelchair={trip.data?.trip?.vehicle?.vehicleWheelchairAccessible}
        via={tripId ? via : null}
        status={trip.data?.trip ? <DelayStatus delay={delay} /> : null}
        age={age}
      >
        {age == null && <p className="mt-1.5 text-[15px] text-secondary">{t('trip.positionUnknown')}</p>}
      </VehicleInfoCard>
    </MapCard>
  )
}

/** Trip page link for a vehicle; tripStartDate comes as YYYYMMDD. */
function tripUrl(v: { trip: { tripId: string } | null; tripStartDate: string | null }) {
  const d = v?.tripStartDate
  const date = d && /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : ''
  return `/trips/${encodeURIComponent(v.trip!.tripId)}${date ? `?date=${date}` : ''}`
}
