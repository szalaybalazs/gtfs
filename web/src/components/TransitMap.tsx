import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LngLatBounds } from 'maplibre-gl'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { LngLatBoundsLike } from 'maplibre-gl'
import { useLocation as useRouterLocation, useNavigate, useNavigationType } from 'react-router'
import { LayersThree } from '@mynaui/icons-react'
import { CloseIcon, LocationIcon } from './Icons'


import { recallMap, rememberMap } from '../lib/mapMemory'
import StopInfoCard from './StopInfoCard'
import MapCard from './MapCard'
import VehicleInfoCard, { DelayStatus } from './VehicleInfoCard'
import { latestDelay } from '@gone/shared/delay'
import { tripProgress } from '@gone/shared/trip'
import { useRegionalLines, useScheduleLines } from '@gone/shared/schedule/store'
import { startCenter } from '@gone/shared/lastPosition'
import { stationsNear, useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { gql, MAP_STOPS_QUERY, ROUTE_LINES_QUERY, TRIP_QUERY, VEHICLES_QUERY, type NearbyStations, type TripDetails, type VehiclePosition, type Vehicles } from '@gone/shared/api'
import { prefetchStation, prefetchTripPath, tripKey } from '@gone/shared/prefetch'
import { BADGES_ZOOM, groupIcon, GROUPS_ZOOM, vehicleIcon } from '../lib/mapIcons'
import { useVehicleDots, VEHICLE_DOTS } from '../lib/vehicleDots'
import {
  chosenKinds,
  chosenLines,
  cullBounds,
  inBounds,
  kindGroups,
  lineTypesOf,
  mapGroups,
  newestFixes,
  placedStops,
  serviceDateOf,
  shownVehicles as filterVehicles,
  groupKey,
  stationQuery,
  stationsArea,
  stopColor,
  zoomBand,
  stopSelection,
  vehiclesBox,
  type MapView,
  type StopSelection as SharedStopSelection,
  type TripMapStop,
} from '@gone/shared/mapData'
import { formatTime } from '@gone/shared/time'
import { LIVE_ICON_HTML, statusCss } from '@gone/shared/realtimeStatus'
import { useMapLayers } from '@gone/shared/mapLayers'
import LayersMenu from './LayersMenu'
import { clearCard, tappedMarker, useGeoJson, useGlMap, useMarkers, VEHICLES_MIN_ZOOM, VEHICLES_FULL_ZOOM, type GlMap, type HtmlMarker, type LngLat } from '../lib/glmap'
import { useGeolocation, useLatestFix } from '../lib/useGeolocation'
import { useT } from '@gone/shared/i18n'
import { track } from '../lib/analytics'

// Loaded on demand: both pages import this map
const loadTripPage = () => import('../pages/TripPage')
const loadStationPage = () => import('../pages/StationPage')

/** One trip drawn on top of the map: its path, its stops with times, and its vehicle. */
export type TripOverlay = {
  tripId: string
  color: string
  headsign: string | null
  path: [number, number][] // [lon, lat]
  stops: TripMapStop[]
}


type View = MapView
const round5 = (n: number) => Math.round(n * 1e5) / 1e5
const trackStop = (kind: 'stop' | 'station', id: string, lat: number, lon: number) =>
  track('map_stop_click', { kind, id, lat: round5(lat), lon: round5(lon) })

const boundsOf = (b: LngLatBounds) => ({ north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() })
const viewOf = (map: GlMap): View => {
  const c = map.getCenter()
  return { center: { lat: c.lat, lon: c.lng }, bounds: boundsOf(map.getBounds()), zoom: map.getZoom() }
}

/** Stops further out than their markers: the same dots, smaller the more of the city is in view */
const FAR_STOPS = [
  {
    id: 'far-stops',
    type: 'circle' as const,
    minzoom: GROUPS_ZOOM,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], GROUPS_ZOOM, 3, VEHICLES_FULL_ZOOM, 5.5],
      'circle-color': ['get', 'color'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], GROUPS_ZOOM, 1, VEHICLES_FULL_ZOOM, 2],
    },
  },
] as never[]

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
  // Back onto the Map page: the view and the card as they were left
  const [restored] = useState(() => (main && navType === 'POP' ? recallMap(route.key) : null))
  const map = useGlMap(container, bounds ? { bounds, padding: compact ? 24 : 48, interactive: !compact } : { center: restored?.center ?? startCenter(), zoom: restored?.zoom ?? 15 })
  // With a trip: just that trip until "show everything"
  const [showAll, setShowAll] = useState(!trip && !only)
  const [layers] = useMapLayers()
  // The kinds of line ticked in the layers menu narrow the stops and vehicles too (none or all ticked: every kind)
  const kinds = useMemo(() => chosenKinds(layers.lines), [layers.lines])
  const [layersOpen, setLayersOpen] = useState(false)
  const navigate = useNavigate()
  const [view, setView] = useState<View | null>(null)
  // Which zoom band the map is in (0 groups off, 1 groups, 2 single stops). Follows the zoom live, and only changes when a threshold is crossed.
  const [band, setBand] = useState(0)
  // Vehicles are dots: the stops are drawn on the map itself then (hundreds fit), only the selected one is a marker
  const [far, setFar] = useState(false)
  // Badges follow the live zoom too (crossing BADGES_ZOOM mid-gesture starts the fade at once)
  const [badgesLive, setBadgesLive] = useState(false)
  // Vehicles are drawn from VEHICLES_MIN_ZOOM (as small dots first, then full markers)
  const [vehHtml, setVehHtml] = useState(false)
  const [selectedStop, setSelectedStop] = useState<string | null>(restored?.selectedStop ?? null)
  const [selected, setSelected] = useState<string | null>(restored?.selected ?? null)

  // What was just tapped, if the card it opens covers it, slides up into view
  const tapped = useRef<LngLat | null>(null)
  useEffect(() => {
    if (map && tapped.current) clearCard(map, tapped.current)
    tapped.current = null
  }, [map, selected, selectedStop])

  const closeCard = () => {
    setSelected(null)
    setSelectedStop(null)
  }

  useEffect(() => {
    if (!map) return
    setView(viewOf(map))
    setBand(zoomBand(map.getZoom()))
    setFar(map.getZoom() < VEHICLES_FULL_ZOOM)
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
    // The visible area follows a pinch too (a few times a second): zooming out, the stops and vehicles of what comes into
    // view show while the fingers are still down, not only once the zoom settles
    let viewAt = 0
    const onZoom = () => {
      setVz()
      setBand(zoomBand(map.getZoom()))
      setFar(map.getZoom() < VEHICLES_FULL_ZOOM)
      setBadgesLive(map.getZoom() >= BADGES_ZOOM)
      setVehHtml(map.getZoom() >= VEHICLES_MIN_ZOOM)
      if (performance.now() - viewAt > 200) {
        viewAt = performance.now()
        setView(viewOf(map))
      }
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

  // The Map page opens where the device last was (startCenter); the first fix of this visit (asked for as the app opens,
  // or by Home) then centres it, unless the map has been moved or something is selected by then
  const fix = useLatestFix()
  const touched = useRef(!!restored)
  useEffect(() => {
    if (!map) return
    // Only what the user does counts: our own moves have no original event
    const onUser = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) touched.current = true
    }
    map.on('movestart', onUser)
    map.on('zoomstart', onUser)
    return () => {
      map.off('movestart', onUser)
      map.off('zoomstart', onUser)
    }
  }, [map])
  useEffect(() => {
    if (!main || !map || !fix || touched.current) return
    touched.current = true
    if (!selected && !selectedStop) map.jumpTo({ center: [fix.lon, fix.lat] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [main, map, fix])
  // Your position shows as soon as any part of the app has it
  const here = location.coords ?? (main ? fix : null)

  // Stop groups around the centre; radius covers the visible area (capped), rounded so small pans reuse the cache
  const enabled = !!view && band >= 1 && showAll && layers.stops
  // From the stored stops snapshot once there is one (no request, works offline); the API only until then
  const snapshot = useStopsSnapshot()
  const { center, radius } = view ? stationsArea(view, snapshot.ready) : { center: { lat: 0, lon: 0 }, radius: 0 }
  const local = useMemo(
    () => (snapshot.ready && enabled && radius > 0 ? stationsNear(center.lat, center.lon, radius).map((x) => x.station) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot.ready, snapshot.stations, enabled, center.lat, center.lon, radius],
  )
  const stations = useQuery({
    queryKey: ['mapStations', center, radius],
    queryFn: () => gql<NearbyStations>(MAP_STOPS_QUERY, { ...center, radius }),
    // Not while the stored stops are still being read at start: they answer in a moment
    enabled: enabled && !snapshot.ready && !snapshot.pending,
    staleTime: 60 * 60_000,
    placeholderData: (prev) => prev,
  })

  // Vehicles in the visible area only (padded a little), every 30 s (the server's realtime cache)
  // Grid-aligned so small pans reuse the cache; the box always covers the view (rounding both edges to nearest could shrink it to nothing when zoomed far in)
  const tripBox = trip && !showAll && trip.stops.length ? vehiclesBox(null, trip.stops) : null
  const vbox = tripBox ?? vehiclesBox(view?.bounds ?? null)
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
      filterVehicles(newestFixes(vehicleQuery.data?.vehiclePositions ?? [], newest.current), {
        bounds: view?.bounds ?? null,
        showAll,
        layerOn: layers.vehicles,
        tripId: trip?.tripId,
        selected,
        kinds,
      }),
    [vehicleQuery.data, view, showAll, trip?.tripId, layers.vehicles, selected, kinds],
  )

  const groups = useMemo(() => local ?? mapGroups(stations.data), [local, stations.data])
  // The ones drawn: those a line of a chosen kind serves, with only those lines (the dot's colour and badges follow)
  const shownGroups = useMemo(() => kindGroups(groups, kinds), [groups, kinds])

  // Only the zoom thresholds matter for the icons, not the raw zoom (that would rebuild every icon on each zoom gesture)
  const stopsZoom = band >= 2
  const badgesZoom = badgesLive
  // Markers only near the visible area (the query radius reaches well beyond the screen)
  const cull = useMemo(() => (view ? cullBounds(view.bounds) : null), [view])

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
    for (const station of shownGroups) {
      const stops = placedStops(station)
      if (stopsZoom && stops.length > 0) {
        for (const s of stops) {
          const sel = selectedStop === s.stopId
          if (!sel && cull && !inBounds(cull, s.lat!, s.lon!)) continue
          const routes = (s.routes ?? []).filter((r) => r != null)
          markers.push({
            key: `stop:${s.stopId}`,
            at: [s.lon!, s.lat!],
            ...groupIcon({ name: s.name ?? station.name, routes }, true, sel),
            selected: sel,
            z: sel ? 1000 : 0,
            // The card only selects; the popup at the bottom is what opens the stop
            onClick: () => (trackStop('stop', s.stopId, s.lat!, s.lon!), (tapped.current = [s.lon!, s.lat!]), setSelectedStop(s.stopId), setSelected(null)),
          })
        }
      } else {
        const sel = selectedStop === groupKey(station.stationId)
        if (far && !sel) continue
        if (!sel && cull && !inBounds(cull, station.lat, station.lon)) continue
        markers.push({
          key: `group:${station.stationId}`,
          at: [station.lon, station.lat],
          // First tap shows the card (or highlights it); tapping it again opens the stop
          ...groupIcon(station, badgesZoom || sel, sel),
          selected: sel,
          z: sel ? 1000 : 0,
          onClick: () => (trackStop('station', station.stationId, station.lat, station.lon), (tapped.current = [station.lon, station.lat]), setSelectedStop(groupKey(station.stationId)), setSelected(null)),
        })
      }
    }
    return markers
  }, [enabled, shownGroups, stopsZoom, badgesZoom, cull, selectedStop, navigate, only, far])
  // (kept a little past where the markers take over, so nothing is missing while they fade in)
  const farStops = useMemo<GeoJSON.FeatureCollection | null>(
    () =>
      enabled && far
        ? { type: 'FeatureCollection', features: shownGroups.map((s) => ({ type: 'Feature', properties: { id: s.stationId, color: stopColor(s.routes) }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) }
        : null,
    [enabled, far, shownGroups],
  )


  const me = useMemo<HtmlMarker[]>(
    () =>
      here
        ? [
            {
              key: 'me',
              at: [here.lon, here.lat],
              html: '<div style="width:18px;height:18px;box-sizing:border-box;border-radius:50%;background:var(--color-accent);border:3px solid #fff"></div>',
              size: [18, 18],
              z: 1500,
            },
          ]
        : [],
    [here],
  )

  // Lines layer: every line of the chosen types, under everything else, in its own colour
  const lineTypes = lineTypesOf(layers.lines)
  // From the offline schedule's file; the API only while there is none
  const storedLines = useScheduleLines()
  // Volán's lines are a file of their own, loaded only while that layer is on
  const regionalLines = useRegionalLines(showAll && layers.lines.includes('regional'))
  const linesQuery = useQuery({
    queryKey: ['routeLines', lineTypes],
    queryFn: () => gql<{ routeLines: string }>(ROUTE_LINES_QUERY, { types: lineTypes }),
    enabled: lineTypes.length > 0 && showAll && !storedLines,
    staleTime: 24 * 60 * 60_000,
  })
  const lines = useMemo(() => {
    if (lineTypes.length === 0 || !showAll) return null
    return chosenLines([storedLines ?? linesQuery.data?.routeLines, regionalLines], layers.lines) as GeoJSON.FeatureCollection | null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedLines, regionalLines, linesQuery.data, layers.lines.join(','), showAll])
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

  useGeoJson(map, 'far-stops', farStops, FAR_STOPS)
  // A tap on (or within a finger of) one of those
  const farTap = useRef<(id: string, lon: number, lat: number, vehicle: boolean) => void>(() => {})
  farTap.current = (id, lon, lat, vehicle) => {
    if (vehicle) {
      const v = vehicles.find((x) => x.id === id)
      if (v) tapVehicle(v)
    } else (trackStop('station', id, lat, lon), (tapped.current = [lon, lat]), setSelectedStop(groupKey(id)), setSelected(null))
  }
  useEffect(() => {
    if (!map || compact) return
    // A vehicle before a stop, as it is drawn over it
    const near = (p: { x: number; y: number }, r: number) => nearIn(VEHICLE_DOTS, p, r) ?? nearIn('far-stops', p, r)
    const nearIn = (layer: string, p: { x: number; y: number }, r: number) => {
      if (!map.getLayer(layer)) return null
      const all = map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers: [layer] })
      const d = (f: (typeof all)[number]) => { const q = map.project((f.geometry as GeoJSON.Point).coordinates as LngLat); return Math.hypot(q.x - p.x, q.y - p.y) }
      return all.sort((a, b) => d(a) - d(b))[0] ?? null
    }
    const onClick = (e: { point: { x: number; y: number } }) => {
      const f = tappedMarker() ? null : near(e.point, 12)
      if (f) farTap.current(String(f.properties.id), ...((f.geometry as GeoJSON.Point).coordinates as [number, number]), f.layer.id === VEHICLE_DOTS)
    }
    const onMove = (e: { point: { x: number; y: number } }) => {
      map.getCanvas().style.cursor = map.getZoom() < VEHICLES_FULL_ZOOM && near(e.point, 6) ? 'pointer' : ''
    }
    map.on('click', onClick)
    map.on('mousemove', onMove)
    return () => {
      map.off('click', onClick)
      map.off('mousemove', onMove)
    }
  }, [map, compact])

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
    tapped.current = [v.longitude!, v.latitude!]
    setSelected(v.id)
    setSelectedStop(null)
  }
  // Zoomed out the map draws them, and only the selected one and the trip's own are markers
  const own = (v: (typeof shownVehicles)[number]) => v.id === selected || (!!trip && v.trip?.tripId === trip.tripId)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const dots = useMemo(() => (vehHtml ? shownVehicles.filter((v) => !own(v)) : []), [shownVehicles, vehHtml, selected, trip])
  useVehicleDots(map, dots, far)
  const vehicleMarkers = useMemo<HtmlMarker[]>(
    () =>
      shownVehicles.filter((v) => (vehHtml && !far) || own(v)).map((v) => ({
        key: `veh:${v.id}`,
        at: [v.longitude, v.latitude],
        // The trip's own vehicle at full size at any zoom, so it stands out from the trip's stop dots
        ...vehicleIcon(v.trip?.route ?? null, v.bearing, !!trip && v.trip?.tripId === trip.tripId),
        selected: selected === v.id,
        // (it takes over from its dot, or becomes one)
        instant: far,
        // Above every stop and label (a selected stop and a trip's stops included), so a vehicle fully covers what it's over
        z: selected === v.id ? 5000 : 4000,
        // First tap: details card. Tap the same vehicle again: open its trip.
        onClick: compact ? undefined : () => tapVehicle(v),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownVehicles, band, vehHtml, far, selected, compact, trip],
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
      // The line alone, no white casing: the owner wants no outline round the trip's line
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
        // Passed stops: the time label fades, the dot stays solid (a see-through dot over the line read as a hole)
        const faded = `opacity:${s.passed && !sel ? 0.5 : 1}`
        // Like any stop: the tap selects it, the card at the bottom opens it
        const onClick = compact ? undefined : () => ((tapped.current = [s.lon, s.lat]), setSelectedStop(s.stopId), setSelected(null))
        // Same dot as the stops on the main map (in the line's colour; the stop you came from is dark), with the time instead of the platform's badges
        const dot =
          `<div style="position:absolute;left:-22px;top:-22px;width:44px;height:44px;border-radius:50%"></div>` +
          `<div style="position:absolute;left:-7.5px;top:-7.5px;width:15px;height:15px;box-sizing:border-box;border-radius:50%;background:${s.strong ? '#111' : trip!.color};border:2px solid #fff"></div>`
        // Coloured like the stop list (late red, early purple, on time green), live mark when it's realtime
        const live = s.status !== 'scheduled'
        const label = `<div style="position:absolute;left:10px;top:-9px;width:max-content;display:flex;align-items:center;gap:2px;font:600 11px/18px system-ui;padding:0 5px;border-radius:5px;background:rgb(255 255 255/.92);color:${statusCss[s.status] === 'inherit' ? '#111' : statusCss[s.status]}">${formatTime(s.time)}${live ? LIVE_ICON_HTML : ''}</div>`
        const markers: HtmlMarker[] = [
          { key: `tripstop:${id}`, at: [s.lon, s.lat], html: dot, selected: sel, z: sel ? 3000 : 800, onClick },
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
  const selectedStopInfo = useMemo<StopSelection | null>(() => {
    const found = stopSelection(selectedStop, groups, trip)
    return found && { ...found, to: `/stations/${encodeURIComponent(found.link.stationId)}${stationQuery(found.link)}` }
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
          className="absolute top-3 right-3 z-20 rounded-full bg-surface p-2.5 shadow-lg active:opacity-60"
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
          className={`absolute top-3 left-3 z-20 rounded-full px-4 py-2.5 text-body font-semibold shadow-lg active:opacity-70 ${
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
        <LocationIcon filled={!!here} className={`h-5 w-5 ${location.loading ? 'animate-pulse' : ''}`} />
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
    <div className="pointer-events-none absolute bottom-[calc(env(safe-area-inset-bottom)+6rem)] left-3 z-10 rounded-small bg-black/70 px-2 py-1 font-mono text-tag text-white">
      zoom {z.toFixed(2)}
    </div>
  )
}

export type StopSelection = Omit<SharedStopSelection, 'link'> & { to: string }

/**
 * The tapped vehicle or stop: the top of its page, as a card over the map. One component for both, so a new selection
 * updates the open card instead of replacing it.
 */
export function SelectionCard({ vehicle: v, stop, onClose }: { vehicle?: VehiclePosition | null; stop?: StopSelection | null; onClose: () => void }) {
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
  const serviceDate = serviceDateOf(v?.tripStartDate)
  const trip = useQuery({
    queryKey: tripKey(tripId ?? '', serviceDate),
    queryFn: () => gql<TripDetails>(TRIP_QUERY, { id: tripId, serviceDate }),
    enabled: !!tripId,
    staleTime: 10_000,
    refetchInterval: 10_000,
  })
  const delay = trip.data?.trip ? latestDelay(trip.data.trip.stops, Date.now()) : null
  const linked = v?.trip ? tripUrl(v) : null
  // Fetch what's below the header as soon as something is selected, so its page opens ready.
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
  // Where it goes next (its first stop, before it sets off)
  const stops = trip.data?.trip?.stops ?? []
  const next = stops[tripProgress(stops, Date.now()).nextIndex]
  // The trip page reads the same query, so both show the same age; the map's own report covers the wait for it
  const reported = trip.data?.trip?.vehicle?.timestamp ?? v?.timestamp
  const age = reported ? Math.max(0, (Date.now() - new Date(reported).getTime()) / 1000) : null
  if (!v) {
    const s = stop!
    return (
      // The top of the stop's page, as a card over the map
      <MapCard onClose={onClose} action={{ to: s.to, label: t('card.seeDepartures') }}>
        <StopInfoCard
          bare
          name={s.name}
          headsigns={s.headsigns}
          routes={s.routes}
          note={s.platforms != null ? t('card.stops', { n: s.platforms }) : undefined}
          compact={s.platforms != null}
        >
          {s.time && (
            <p className="mt-1.5 flex items-center gap-1 text-body font-semibold tabular-nums" style={{ color: statusCss[s.time.status] === 'inherit' ? undefined : statusCss[s.time.status] }}>
              {formatTime(s.time.time)}
              {s.time.status !== 'scheduled' && <span dangerouslySetInnerHTML={{ __html: LIVE_ICON_HTML }} />}
            </p>
          )}
        </StopInfoCard>
      </MapCard>
    )
  }
  return (
    <MapCard onClose={onClose} action={linked ? { to: linked, label: t('card.seeTrip') } : null}>
      <VehicleInfoCard
        bare
        route={v.trip?.route}
        headsign={v.trip?.headsign}
        // (its type is the title when it has no destination)
        model={v.trip?.headsign ? null : v.vehicleModel}
        via={null}
        status={trip.data?.trip ? <DelayStatus delay={delay} /> : null}
        age={age}
      >
        {next && (
          <p className="mt-1.5 flex items-baseline gap-1.5 text-body text-secondary">
            {t('card.nextStop')}
            <span className="min-w-0 truncate font-medium text-label">{next.stop.name ?? next.stop.stopId}</span>
            <span className="shrink-0 tabular-nums">{formatTime(new Date(next.arrival))}</span>
          </p>
        )}
        {age == null && <p className="mt-1.5 text-body text-secondary">{t('trip.positionUnknown')}</p>}
      </VehicleInfoCard>
    </MapCard>
  )
}

/** Trip page link for a vehicle; tripStartDate comes as YYYYMMDD. */
function tripUrl(v: { trip: { tripId: string } | null; tripStartDate: string | null }) {
  const date = serviceDateOf(v?.tripStartDate) ?? ''
  return `/trips/${encodeURIComponent(v.trip!.tripId)}${date ? `?date=${date}` : ''}`
}
