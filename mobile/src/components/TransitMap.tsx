import LiveIcon from './LiveIcon'
import { gql, MAP_STOPS_QUERY, ROUTE_LINES_QUERY, TRIP_QUERY, VEHICLES_QUERY, type NearbyStations, type TripDetails, type VehiclePosition, type Vehicles } from '@gone/shared/api'
import { BASEMAP_FONT_BOLD } from '@gone/shared/basemapStyle'
import { latestDelay } from '@gone/shared/delay'
import { useT } from '@gone/shared/i18n'
import {
  BADGES_ZOOM,
  chosenKinds,
  chosenLines,
  kindGroups,
  lineTypesOf,
  mapGroups,
  newestFixes,
  serviceDateOf,
  shownVehicles,
  stationQuery,
  stationsArea,
  stopSelection,
  vehiclesBox,
  VEHICLES_FULL_ZOOM,
  VEHICLES_MIN_ZOOM,
  VEHICLES_REFRESH_MS,
  type MapView,
  type PlacedVehicle,
  type StationLink,
  type StopSelection,
  type TripMapStop,
  zoomBand,
} from '@gone/shared/mapData'
import { useMapLayers } from '@gone/shared/mapLayers'
import { track, useActive } from '@gone/shared/platform'
import { prefetchStation, prefetchTripPath, tripKey } from '@gone/shared/prefetch'
import { useRegionalLines, useScheduleLines, useScheduleVia } from '@gone/shared/schedule/store'
import { startCenter } from '@gone/shared/lastPosition'
import { formatTime } from '@gone/shared/time'
import { useNow } from '@gone/shared/useTimetable'
import {
  Camera,
  GeoJSONSource,
  Images,
  Layer,
  Map,
  type CameraRef,
  type LngLatBounds,
  type MapRef,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native'
import { stationsNear, useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Location from 'expo-location'
import { router, useFocusEffect, useNavigation } from 'expo-router'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BackHandler, Pressable, View, type NativeSyntheticEvent } from 'react-native'
import { Text } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useBasemapStyle, useDark } from '../lib/basemap'
import Credits from './map/Credits'
import { tripStopFeatures } from '../lib/mapFeatures'
import { useTabInFront } from '../lib/tabInFront'
import { standIn } from '../lib/sheet'
import { useClearCard } from '../lib/useClearCard'
import { useGeolocation } from '../lib/useGeolocation'
import { ICON, RADIUS, SPACE, TYPE, useColors, type Colors } from '../theme'
import { CloseIcon, LayersIcon, LocationIcon } from './Icons'
import LayersMenu from './LayersMenu'
import Grown, { type GrownDot } from './map/Grown'
import MapCard from './map/MapCard'
import MapTaps from './map/MapTaps'
import StandIn, { NextFrame, SHEET_PART, useStandIn } from './map/StandIn'
import StopLayers, { STOPS_TAPPED } from './map/StopLayers'
import VehicleLayers, { VEHICLES_TAPPED } from './map/VehicleLayers'
import You from './map/You'
import StopInfoCard from './StopInfoCard'
import VehicleInfoCard, { DelayStatus } from './VehicleInfoCard'

/** One trip drawn on top of the map: its path, its stops with times, and its vehicle */
export type TripOverlay = {
  tripId: string
  color: string
  headsign: string | null
  path: [number, number][] // [lon, lat]
  stops: TripMapStop[]
}

export const MAP_IMAGES = {
  'vehicle-arrow': { source: require('../../assets/map/vehicle-arrow.png'), sdf: true },
  badge: { source: require('../../assets/map/badge.png'), sdf: true },
  disc: { source: require('../../assets/map/disc.png'), sdf: true },
  // Web's live mark for trip time labels; live-none is an empty pixel
  live: { source: require('../../assets/map/live.png') },
  // The same in the status colours (a journey's stops)
  'live-onTime': { source: require('../../assets/map/live-ontime.png') },
  'live-late': { source: require('../../assets/map/live-late.png') },
  'live-early': { source: require('../../assets/map/live-early.png') },
  'live-none': { source: require('../../assets/map/live-none.png') },
  // Transparent, 18 px: a stop dot and a little air, short of its own label (which starts 9.3 px out); only for collision
  // The winter lines' snow icon inside a badge or disc
  'snow-white': { source: require('../../assets/map/snow-white.png') },
  'snow-black': { source: require('../../assets/map/snow-black.png') },
  'stop-box': { source: require('../../assets/map/stop-box.png') },
}

/** Where the main map opens, and how close it goes to your position */
const START_ZOOM = 15.5
/** What a tap can choose, on this map */
const TAPPED = [...VEHICLES_TAPPED, 'trip-stop-dots', 'trip-stop-times', ...STOPS_TAPPED]
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
const round5 = (n: number) => Math.round(n * 1e5) / 1e5
export const tripPath = (id: string, date?: string) => `/trip/${encodeURIComponent(id)}${date ? `?date=${date}` : ''}`
export const stationPath = (l: StationLink) => `/station/${encodeURIComponent(l.stationId)}${stationQuery(l)}`
const viewOf = (e: ViewStateChangeEvent): MapView => {
  const [west, south, east, north] = e.bounds
  return { center: { lon: e.center[0], lat: e.center[1] }, zoom: e.zoom, bounds: { west, south, east, north } }
}

/**
 * The transit map (web's TransitMap): recoloured basemap, stop groups / platforms by zoom, live vehicles, line shapes, your
 * location; rotates (the location button turns it north up again). With a `trip`: only that trip (path, stops with times,
 * its vehicle) until you ask for everything else too. Tapping a stop or vehicle opens a card at the bottom.
 */
/**
 * `compact`: the small preview in a page (web's compact TransitMap): fitted to `bounds` with a 24 px margin, no gestures, no
 * taps, no buttons or cards. The vehicle and stops look exactly as on the full map.
 */
export default memo(TransitMap)

function TransitMap({
  trip,
  bounds,
  onClose,
  compact = false,
  paused = false,
}: {
  trip?: TripOverlay
  bounds?: [[number, number], [number, number]]
  onClose?: () => void
  compact?: boolean
  /** Covered by something else (the full-screen map over the preview): no polling */
  paused?: boolean
}) {
  const active = useActive() && !paused
  const tabInFront = useTabInFront()
  const t = useT()
  const c = useColors()
  const dark = useDark()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const mapStyle = useBasemapStyle()
  const camera = useRef<CameraRef>(null)
  const map = useRef<MapRef>(null)
  const geo = useGeolocation()
  const [view, setView] = useState<MapView | null>(null)
  // Which zoom thresholds the map is past, followed live during a gesture (each state changes only when one is crossed)
  const [band, setBand] = useState(compact || trip ? 0 : zoomBand(START_ZOOM))
  const [fullVehicles, setFullVehicles] = useState(true)
  const [badgesOn, setBadgesOn] = useState(!trip && START_ZOOM >= BADGES_ZOOM)
  const [vehiclesOn, setVehiclesOn] = useState(!trip)
  // Which part of the map markers are kept for: follows a zoom as it happens, in half-level steps, and each settled view
  const [cull, setCull] = useState<MapView | null>(null)
  const [showAll, setShowAll] = useState(!trip)
  const [layers] = useMapLayers()
  // The kinds of line ticked in the layers menu narrow the stops and vehicles too (none or all ticked: every kind)
  const kinds = useMemo(() => chosenKinds(layers.lines), [layers.lines])
  const [layersOpen, setLayersOpen] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [selectedStop, setSelectedStop] = useState<string | null>(null)
  const [cardHeight, setCardHeight] = useState(0)
  const size = useRef({ width: 0, height: 0 })

  // ---- Your location: the main map opens there (the app asks as it starts; until that answers, where you were last) and
  // moves to the first fix unless you have moved the map since; the button asks again
  const flyOnFix = useRef(!trip && !bounds)
  useEffect(() => {
    if (trip) return
    Location.getForegroundPermissionsAsync().then(
      (p) => p.granted && geo.request(),
      () => {},
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    // Before the map is there it opens at the position anyway (`initial`), and a newer fix may still move it
    if (!geo.coords || !flyOnFix.current || !camera.current) return
    flyOnFix.current = false
    camera.current?.flyTo({ center: [geo.coords.lon, geo.coords.lat], zoom: START_ZOOM, duration: 600 })
  }, [geo.coords])
  const locate = () => {
    // Also turns the map north up again
    if (geo.coords) camera.current?.flyTo({ center: [geo.coords.lon, geo.coords.lat], zoom: Math.max(START_ZOOM, view?.zoom ?? 0), bearing: 0, duration: 800 })
    flyOnFix.current = true
    geo.request()
  }
  // ---- Selection: the card at the bottom; Android's back closes it first
  const closeCard = useCallback(() => {
    setSelected(null)
    setSelectedStop(null)
  }, [])
  // ---- Stop groups around the centre (one query for every zoom, single stops included)
  const wanted = showAll && layers.stops
  // Around the view as it is during a gesture (`cull`), so zooming in shows the stops as the threshold is crossed, not when
  // the map comes to rest
  const areaView = cull ?? view
  const stationsOn = !!areaView && band > 0 && wanted
  // From the stored stops snapshot once there is one; the API only until then
  const snapshot = useStopsSnapshot()
  const area = areaView ? stationsArea(areaView, snapshot.ready) : { center: { lat: 0, lon: 0 }, radius: 0 }
  const shownArea = useRef(area)
  if (stationsOn) shownArea.current = area
  const { center, radius } = shownArea.current
  const local = useMemo(
    () => (snapshot.ready && radius > 0 ? stationsNear(center.lat, center.lon, radius).map((x) => x.station) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot.ready, snapshot.stations, center.lat, center.lon, radius],
  )
  const stations = useQuery({
    queryKey: ['mapStations', area.center, area.radius],
    queryFn: () => gql<NearbyStations>(MAP_STOPS_QUERY, { ...area.center, radius: area.radius }),
    // Not while the stored stops are still being read at start: they answer in a moment
    enabled: stationsOn && !snapshot.ready && !snapshot.pending,
    staleTime: 60 * 60_000,
    placeholderData: (prev) => prev,
  })
  // Kept when zooming out past the stops, so the dots can shrink away
  const groups = useMemo(() => (wanted ? (local ?? mapGroups(stations.data)) : []), [wanted, local, stations.data])
  // The ones drawn: those a line of a chosen kind serves, with only those lines (the dot's colour and badges follow)
  const shownGroups = useMemo(() => kindGroups(groups, kinds), [groups, kinds])

  // ---- Vehicles in the visible area (padded), every 10 s; a trip shown alone: around its stops
  const tripBox = trip && !showAll && trip.stops.length ? vehiclesBox(null, trip.stops) : null
  const vbox = tripBox ?? vehiclesBox(view?.bounds ?? null)
  const vehicleQuery = useQuery({
    subscribed: active,
    queryKey: ['vehicles', vbox],
    queryFn: () => gql<Vehicles>(VEHICLES_QUERY, { bbox: vbox }),
    // Zoomed far out nothing is drawn, so nothing is fetched (a trip's own vehicle excepted)
    enabled: !!vbox && (!!tripBox || vehiclesOn),
    refetchInterval: VEHICLES_REFRESH_MS,
    staleTime: 8_000,
    placeholderData: (prev) => prev,
  })
  const newest = useRef(new globalThis.Map<string, VehiclePosition>())
  const [lastSelected, setLastSelected] = useState<VehiclePosition | null>(null)
  const fresh = (vehicleQuery.data?.vehiclePositions ?? []).find((v) => v?.id === selected) ?? null
  useEffect(() => {
    if (fresh) setLastSelected(fresh)
  }, [fresh])
  // The tapped vehicle's card stays when it leaves the view
  const selectedVehicle = selected ? (fresh ?? (lastSelected?.id === selected ? lastSelected : null)) : null
  const fitted = useMemo(() => (bounds ? { west: bounds[0][0], south: bounds[0][1], east: bounds[1][0], north: bounds[1][1] } : null), [bounds])
  const zoomedOut = !vehiclesOn
  const drawn = useRef<PlacedVehicle[]>([])
  const vehicles = useMemo(() => {
    const list = shownVehicles(newestFixes(vehicleQuery.data?.vehiclePositions ?? [], newest.current), {
      // Until the map reports its area (only after the camera moves: never in the compact preview), the area it was fitted to
      bounds: cull?.bounds ?? fitted,
      showAll,
      layerOn: layers.vehicles,
      tripId: trip?.tripId,
      selected,
      kinds,
    })
    // The selected one stays even when the area query no longer has it
    const sv = selectedVehicle
    if (sv && sv.latitude != null && sv.longitude != null && !list.some((v) => v.id === sv.id)) list.push(sv as PlacedVehicle)
    // Further out than the minimum zoom only the selected one (and the trip's) is drawn
    const now = zoomedOut ? list.filter((v) => v.id === selected || (!!trip && v.trip?.tripId === trip.tripId)) : list
    // The same ones (a tap changed only which is chosen): the same list, so nothing is drawn again
    if (now.length !== drawn.current.length || now.some((v, i) => v !== drawn.current[i])) drawn.current = now
    return drawn.current
  }, [vehicleQuery.data, cull, fitted, showAll, layers.vehicles, trip, selected, selectedVehicle, zoomedOut, kinds])

  // ---- Lines layer: every line of the chosen types, under everything else, from the offline schedule (the API while there is none)
  const lineTypes = lineTypesOf(layers.lines)
  const storedLines = useScheduleLines()
  const linesQuery = useQuery({
    queryKey: ['routeLines', lineTypes],
    queryFn: () => gql<{ routeLines: string }>(ROUTE_LINES_QUERY, { types: lineTypes }),
    enabled: lineTypes.length > 0 && showAll && !storedLines,
    staleTime: 24 * 60 * 60_000,
  })
  const linesText = storedLines ?? linesQuery.data?.routeLines
  // Volán's shapes are their own (big) file, fetched only while that layer is on
  const regional = useRegionalLines(showAll && layers.lines.includes('regional'))
  const linesKey = layers.lines.join(',')
  const lines = useMemo(
    () => (showAll && lineTypes.length ? chosenLines([linesText, regional], layers.lines) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [linesText, regional, linesKey, showAll],
  )

  // ---- The trip's path and stops
  const tripStops = useMemo(() => (trip ? tripStopFeatures(trip.stops, trip.color, selectedStop) : null), [trip, selectedStop])
  const chosenTripStop = useMemo<GrownDot | null>(() => {
    const s = trip && selectedStop ? trip.stops.find((x) => x.stopId === selectedStop) : undefined
    return s ? { id: s.stopId, at: [s.lon, s.lat], color: trip!.color, from: 5.5, to: 8 } : null
  }, [trip, selectedStop])
  const pathData = useMemo(
    () => (trip && trip.path.length > 1 ? { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: trip.path } } : null),
    [trip],
  )

  // The card lists every line of the stop, but only while the stop is drawn (not once its kinds are all off)
  const stopInfo = useMemo(
    () => stopSelection(selectedStop, shownGroups, trip) && stopSelection(selectedStop, groups, trip),
    [selectedStop, shownGroups, groups, trip],
  )

  const tapped = useClearCard(map, camera, size, selected ?? selectedStop, cardHeight)

  // Open only while a card is really drawn (a selected stop can leave the loaded area, or its layer be turned off)
  const cardOpen = !!(selectedVehicle || stopInfo)
  // The card's button into the selection's page
  const vehicleTrip = selectedVehicle?.trip?.tripId
  const cardAction = selectedVehicle
    ? vehicleTrip
      ? { label: t('card.openTrip'), onPress: () => go(tripPath(vehicleTrip, serviceDateOf(selectedVehicle.tripStartDate))) }
      : null
    : stopInfo
      ? { label: t('card.departures'), onPress: () => go(stationPath(stopInfo.link)) }
      : null
  // On the Map tab the selection's page comes up as a sheet over the map (the system's, see the tab's _layout.tsx) instead of
  // the card: at 42 % with the map live above it. Another tap swaps the sheet's page; back on the map, nothing is selected.
  const sheets = !onClose && !compact
  const sheetPath = !sheets ? null : selectedVehicle ? (vehicleTrip ? tripPath(vehicleTrip, serviceDateOf(selectedVehicle.tripStartDate)).replace('/trip/', '/sheet-trip/') : null) : stopInfo ? stationPath(stopInfo.link).replace('/station/', '/sheet-station/') : null
  const sheetShown = useRef<string | null>(null)
  /** Its page is open (or on its way) */
  const pushed = useRef(false)
  // Until the sheet itself is there, the map draws its first look
  const { down, raise, lower } = useStandIn()
  const [mapHeight, setMapHeight] = useState(0)
  const [taken, setTaken] = useState(false)
  useEffect(() => {
    if (!sheets) return
    standIn.taken = () => {
      lower()
      setTaken(true)
    }
    return () => {
      standIn.taken = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheets])
  // Nothing chosen (any more), or nothing with a page: away with it
  useEffect(() => {
    if (sheetPath) return
    lower()
    setTaken(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetPath, selected, selectedStop])
  const navigation = useNavigation<{ push?: (page: string, params: Record<string, string>) => void }>()
  useEffect(() => {
    if (!sheetPath || sheetShown.current === sheetPath) return
    sheetShown.current = sheetPath
    if (pushed.current) return router.replace(sheetPath as never)
    // Straight to the page: the router would work out the address first (a tenth of a second on a weak phone)
    const [, page, id, query] = /^\/(sheet-trip|sheet-station)\/([^?]+)\??(.*)$/.exec(sheetPath) ?? []
    const params = Object.fromEntries(query.split('&').filter(Boolean).map((p) => p.split('=').map(decodeURIComponent)))
    const open = () => {
      // (closed or another chosen meanwhile)
      if (sheetShown.current !== sheetPath) return
      pushed.current = true
      if (navigation.push) navigation.push(`${page}/[id]`, { ...params, id: decodeURIComponent(id) })
      else router.push(sheetPath as never)
    }
    // Once the stand-in has its card: making the page holds everything up
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(open, 0)))
  }, [sheetPath, navigation])
  useFocusEffect(
    useCallback(() => {
      if (!sheetShown.current) return
      sheetShown.current = null
      pushed.current = false
      closeCard()
    }, [closeCard]),
  )
  useFocusEffect(
    useCallback(() => {
      if (!cardOpen && !layersOpen) return
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (layersOpen) setLayersOpen(false)
        else closeCard()
        return true
      })
      return () => sub.remove()
    }, [cardOpen, layersOpen, closeCard]),
  )

  // ---- Taps
  const onTap = (f: GeoJSON.Feature | null) => {
    tapped(f ?? undefined)
    setLayersOpen(false)
    const id = f?.properties?.id
    // Tapping empty map clears a selected stop (and closes the layers card); a vehicle's card stays until its ✕
    if (!f || typeof id !== 'string') return setSelectedStop(null)
    // (only vehicles come in parts)
    if (f.properties?.part) {
      if (id === selected) return
      const v = vehicles.find((x) => x.id === id)
      if (sheets && !sheetShown.current && v?.trip?.tripId) raise()
      track('map_vehicle_click', { line: v?.trip?.route?.shortName ?? null, trip_id: v?.trip?.tripId ?? null, lat: v ? round5(v.latitude) : null, lon: v ? round5(v.longitude) : null })
      if (v) setLastSelected(v)
      setSelected(id)
      return setSelectedStop(null)
    }
    // (a trip's own stops have no kind)
    if (f.properties?.kind) {
      const [lon, lat] = f.geometry.type === 'Point' ? f.geometry.coordinates : [0, 0]
      track('map_stop_click', { kind: f.properties.band === 'stop' ? 'stop' : 'station', id, lat: round5(lat), lon: round5(lon) })
    }
    if (sheets && !sheetShown.current) raise()
    setSelectedStop(id)
    setSelected(null)
  }

  // Every zoom threshold follows the zoom as it is now, during the gesture, never only once the map settles
  const onZoom = (zoom: number) => {
    setBand(zoomBand(zoom))
    setBadgesOn(zoom >= BADGES_ZOOM)
    setFullVehicles(zoom >= VEHICLES_FULL_ZOOM)
    setVehiclesOn(zoom >= VEHICLES_MIN_ZOOM)
  }
  const onRegion = (e: NativeSyntheticEvent<ViewStateChangeEvent>) => {
    onZoom(e.nativeEvent.zoom)
    if (e.nativeEvent.userInteraction) flyOnFix.current = false
    const settled = viewOf(e.nativeEvent)
    setView(settled)
    setCull(settled)
  }
  const onMoving = (e: NativeSyntheticEvent<ViewStateChangeEvent>) => {
    const now = viewOf(e.nativeEvent)
    if (e.nativeEvent.userInteraction) flyOnFix.current = false
    onZoom(now.zoom)
    setCull((old) => (old && Math.abs(now.zoom - old.zoom) < 0.5 ? old : now))
  }
  // Opening a page from a full-screen map shown over another page (a trip's): close that first
  const go = (path: string) => {
    onClose?.()
    router.push(path as never)
  }

  const initial = bounds
    ? {
        bounds: [bounds[0][0], bounds[0][1], bounds[1][0], bounds[1][1]] as LngLatBounds,
        padding: compact ? { top: 24, right: 24, bottom: 24, left: 24 } : { top: 64, right: 48, bottom: 48, left: 48 },
      }
    : { center: geo.coords ? ([geo.coords.lon, geo.coords.lat] as [number, number]) : startCenter(), zoom: START_ZOOM }

  return (
    <View onLayout={(e) => {
      size.current = e.nativeEvent.layout
      setMapHeight(e.nativeEvent.layout.height)
    }} style={{ flex: 1, backgroundColor: dark ? '#242528' : '#f7f7ef' }}>
      {mapStyle && (
        <MapTaps map={map} layers={compact ? null : TAPPED} onTap={onTap}>
        <Map
          ref={map}
          style={{ flex: 1 }}
          mapStyle={mapStyle}
          logo={false}
          compass={false}
          attribution={false}
          touchPitch={false}
          dragPan={!compact}
          touchZoom={!compact}
          doubleTapZoom={!compact}
          touchRotate={!compact}
          // The preview sits in a scrolling page: a texture view scrolls with it without tearing
          androidView={compact ? 'texture' : 'surface'}
          onRegionDidChange={onRegion}
          onRegionIsChanging={onMoving}
        >
          <Camera ref={camera} initialViewState={initial} />
          <Images images={MAP_IMAGES} />

          {/* Both always there, empty until their data arrives: MapLibre puts a layer added later on top, so a path fetched
              after the map appeared would cover the stops and vehicles */}
          <GeoJSONSource id="route-lines" data={(lines as GeoJSON.FeatureCollection | null) ?? EMPTY}>
            <Layer
              key="route-lines"
              id="route-lines"
              type="line"
              layout={{ 'line-join': 'round', 'line-cap': 'round' }}
              paint={{
                'line-color': ['get', 'color'],
                'line-opacity': 0.85,
                // Metro a bit bolder; all thicker as you zoom in
                'line-width': ['interpolate', ['linear'], ['zoom'], 10, ['case', ['==', ['get', 'type'], 'SUBWAY'], 2.5, 1.2], 16, ['case', ['==', ['get', 'type'], 'SUBWAY'], 7, 4]],
              }}
            />
          </GeoJSONSource>
          <GeoJSONSource id="trip-path" data={pathData ?? EMPTY}>
            <Layer key="trip-path" id="trip-path" type="line" layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': trip?.color ?? '#2563eb', 'line-width': 5 }} />
          </GeoJSONSource>

          <StopLayers groups={shownGroups} bounds={cull?.bounds ?? null} band={band} badgesOn={badgesOn} far={!fullVehicles} selected={selectedStop} />

          {tripStops && (
            <GeoJSONSource id="trip-stops" data={tripStops}>
              <Layer
                key="trip-stop-dots"
                id="trip-stop-dots"
                type="circle"
                paint={{
                  'circle-radius': 5.5,
                  'circle-color': ['get', 'color'],
                  'circle-stroke-color': '#ffffff',
                  'circle-stroke-width': 2,
                  // Solid even when passed (only its time label fades), as on web
                }}
              />
              {/* Times only on the full map, not the small preview */}
              {!compact && (
                <>
                  {/* A time label only where it fits: MapLibre's collision leaves off one that would cover another (selected first) */}
                  <Layer
                    key="trip-stop-times"
                    id="trip-stop-times"
                    type="symbol"
                    layout={{
                      'text-field': ['format', ['get', 'label'], {}, ['image', ['get', 'liveIcon']], {}],
                      'text-font': [BASEMAP_FONT_BOLD],
                      'text-size': 11,
                      'text-anchor': 'left',
                      'text-offset': [1.45, 0],
                      'icon-image': 'badge',
                      'icon-text-fit': 'both',
                      'icon-text-fit-padding': [3, 6, 3, 6],
                      'symbol-sort-key': ['get', 'rank'],
                      'text-padding': 1,
                      // No extra margin round the label's background, so it doesn't clip its own dot's box (it starts 9.3 px out)
                      'icon-padding': [0],
                    }}
                    paint={{
                      'text-color': '#111111',
                      // The background stays solid (the line must not show through); a passed stop's time fades
                      'icon-color': '#ffffff',
                      'text-opacity': ['case', ['get', 'faded'], 0.5, 1],
                    }}
                  />
                  {/* Invisible boxes over the stop dots, above the labels (MapLibre places the top layer first): as on web, a time label that would cover any stop dot is left
                      off, not only one that would cover another label (circle layers don't take part in label collision) */}
                  <Layer
                    key="trip-stop-boxes"
                    id="trip-stop-boxes"
                    type="symbol"
                    layout={{ 'icon-image': 'stop-box', 'icon-allow-overlap': true, 'icon-ignore-placement': false, 'icon-padding': [0] }}
                  />
                </>
              )}
            </GeoJSONSource>
          )}
          <Grown id="trip-stop-chosen" dot={chosenTripStop} stroke={2} />

          <VehicleLayers vehicles={vehicles} selected={selected} tripId={trip?.tripId} full={fullVehicles} />

          {/* (the moving one draws without a pause: not behind another tab) */}
          <You at={geo.coords} still={compact || !tabInFront} />
        </Map>
        </MapTaps>
      )}

      {compact ? <Credits still /> : <Credits bottom={SPACE.xs} />}
      {/* Top: ✕ for a map opened over a page, and a trip's "show everything" (none in the compact preview) */}
      {!compact && onClose && (
        <RoundButton onPress={onClose} label={t('map.close')} style={{ position: 'absolute', top: insets.top + 12, right: 12 }} c={c}>
          <CloseIcon size={ICON.m} color={c.label} />
        </RoundButton>
      )}
      {trip && !compact && (
        <Pressable
          onPress={() => setShowAll((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ selected: showAll }}
          style={({ pressed }) => ({
            position: 'absolute',
            top: insets.top + 12,
            left: 12,
            borderRadius: RADIUS.pill,
            paddingHorizontal: SPACE.gutter,
            paddingVertical: SPACE.s,
            backgroundColor: showAll ? c.accent : c.surface,
            elevation: 4,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ color: showAll ? '#ffffff' : c.label, ...TYPE.body, fontWeight: '600' }}>{showAll ? t('map.onlyThisTrip') : t('map.showEverything')}</Text>
        </Pressable>
      )}

      {/* Right: layers and your location; above the card when one is open */}
      {!compact && <View style={{ position: 'absolute', right: 16, bottom: (cardOpen ? cardHeight : 0) + 16 + (onClose ? insets.bottom : 0), gap: SPACE.m, alignItems: 'center' }}>
        {showAll && (
          <RoundButton onPress={() => setLayersOpen((v) => !v)} label={t('layers.title')} c={c}>
            <LayersIcon size={ICON.m} color={layersOpen ? c.accent : c.label} />
          </RoundButton>
        )}
        <RoundButton onPress={locate} label={t('map.showMyLocation')} c={c}>
          <LocationIcon filled={!!geo.coords} size={ICON.m} color={c.accent} style={{ opacity: geo.loading ? 0.5 : 1 }} />
        </RoundButton>
      </View>}
      {layersOpen && showAll && !compact && <LayersMenu style={{ position: 'absolute', right: 76, bottom: (cardOpen ? cardHeight : 0) + 16 }} />}

      {/* The holder stays, so the card can slide out; one card for any selection, so switching only changes its content */}
      {!compact && (
        <View pointerEvents="box-none" onLayout={(e) => setCardHeight(e.nativeEvent.layout.height)} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
          {cardOpen && !sheetPath && (
            <MapCard onClose={closeCard} bottom={onClose ? insets.bottom : 0} action={cardAction}>
              {selectedVehicle ? <VehicleCard key={selectedVehicle.id} v={selectedVehicle} qc={qc} /> : <StopCard stop={stopInfo!} qc={qc} />}
            </MapCard>
          )}
        </View>
      )}
      {sheets && mapHeight > 0 && (
        <StandIn down={down} height={mapHeight * SHEET_PART}>
          {sheetPath && !taken && <NextFrame>
          {selectedVehicle ? (
            <VehicleInfoCard
              route={selectedVehicle.trip?.route}
              headsign={selectedVehicle.trip?.headsign}
              model={selectedVehicle.vehicleModel}
              plate={selectedVehicle.vehicleLicensePlate}
              reportedAt={selectedVehicle.timestamp ? new Date(selectedVehicle.timestamp).getTime() : null}
            />
          ) : (
            stopInfo && <StopInfoCard name={stopInfo.name} headsigns={stopInfo.platforms != null ? undefined : stopInfo.headsigns} routes={stopInfo.routes} note={stopInfo.platforms != null ? t('station.groupNote', { n: stopInfo.platforms }) : undefined} compact={stopInfo.platforms != null} />
          )}
          </NextFrame>}
        </StandIn>
      )}
    </View>
  )
}

export function RoundButton({ onPress, label, children, style, c }: { onPress: () => void; label: string; children: ReactNode; style?: object; c: Colors }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [
        { width: 48, height: 48, borderRadius: RADIUS.sheet, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface, elevation: 4, opacity: pressed ? 0.7 : 1 },
        style,
      ]}
    >
      {children}
    </Pressable>
  )
}

type CardProps = { qc: ReturnType<typeof useQueryClient> }

export function StopCard({ stop: s, qc }: CardProps & { stop: StopSelection }) {
  const t = useT()
  const c = useColors()
  const stationId = s.link.stationId
  // Fetch the page's header as soon as it is selected, so opening it shows it ready
  useEffect(() => void prefetchStation(qc, stationId), [qc, stationId])
  const tone = s.time ? ({ scheduled: c.label, onTime: c.live, late: c.late, early: c.early } as const)[s.time.status] : c.label
  return (
      <StopInfoCard name={s.name} headsigns={s.headsigns} routes={s.routes} note={s.platforms != null ? t('card.stops', { n: s.platforms }) : undefined} compact={s.platforms != null}>
        {s.time && (
          <View style={{ marginTop: SPACE.xs, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
            <Text style={{ color: tone, ...TYPE.body, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{formatTime(s.time.time)}</Text>
            {s.time.status !== 'scheduled' && <LiveIcon size={ICON.xs} color={tone} />}
          </View>
        )}
      </StopInfoCard>
  )
}

export function VehicleCard({ v, qc }: CardProps & { v: VehiclePosition }) {
  const t = useT()
  const c = useColors()
  const now = useNow(10_000)
  const tripId = v.trip?.tripId ?? null
  const serviceDate = serviceDateOf(v.tripStartDate)
  const active = useActive()
  const trip = useQuery({
    subscribed: active,
    queryKey: tripKey(tripId ?? '', serviceDate),
    queryFn: () => gql<TripDetails>(TRIP_QUERY, { id: tripId, serviceDate }),
    enabled: !!tripId,
    staleTime: 10_000,
    refetchInterval: 10_000,
  })
  useEffect(() => {
    if (tripId) void prefetchTripPath(qc, tripId, serviceDate)
  }, [qc, tripId, serviceDate])
  const delay = trip.data?.trip ? latestDelay(trip.data.trip.stops, now.getTime()) : null
  // The stored schedule knows the via at once; the trip query then corrects where the vehicle is
  const via = useScheduleVia(tripId, serviceDate, trip.data?.trip?.stops, v.trip?.route?.routeId ?? trip.data?.trip?.route?.routeId)
  // The trip page reads the same query, so both show the same age
  const reported = trip.data?.trip?.vehicle?.timestamp ?? v.timestamp
  return (
      <View style={{ paddingHorizontal: SPACE.gutter, paddingBottom: SPACE.s }}>
        <VehicleInfoCard
          bare
          route={v.trip?.route}
          headsign={v.trip?.headsign}
          model={v.vehicleModel}
          plate={v.vehicleLicensePlate}
          wheelchair={trip.data?.trip?.vehicle?.vehicleWheelchairAccessible}
          via={tripId ? via : null}
          status={trip.data?.trip ? <DelayStatus delay={delay} /> : null}
          reportedAt={reported ? new Date(reported).getTime() : null}
        >
          {!reported && <Text style={{ marginTop: SPACE.xs, color: c.secondary, ...TYPE.body }}>{t('trip.positionUnknown')}</Text>}
        </VehicleInfoCard>
      </View>
  )
}
