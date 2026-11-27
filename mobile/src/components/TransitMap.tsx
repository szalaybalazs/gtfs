import LiveIcon from './LiveIcon'
import { gql, MAP_STOPS_QUERY, ROUTE_LINES_QUERY, TRIP_QUERY, VEHICLES_QUERY, type NearbyStations, type TripDetails, type VehiclePosition, type Vehicles } from '@gone/shared/api'
import { BASEMAP_FONT_BOLD } from '@gone/shared/basemapStyle'
import { latestDelay } from '@gone/shared/delay'
import { useT } from '@gone/shared/i18n'
import {
  BADGES_ZOOM,
  chosenLines,
  DEFAULT_CENTER,
  GROUPS_ZOOM,
  lineTypesOf,
  mapGroups,
  newestFixes,
  serviceDateOf,
  shownVehicles,
  stationQuery,
  stationsArea,
  STOPS_ZOOM,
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
} from '@gone/shared/mapData'
import { useMapLayers } from '@gone/shared/mapLayers'
import { track } from '@gone/shared/platform'
import { prefetchStation, prefetchTripPath, tripKey } from '@gone/shared/prefetch'
import { useScheduleLines, useScheduleVia } from '@gone/shared/schedule/store'
import { formatTime } from '@gone/shared/time'
import { useNow } from '@gone/shared/useTimetable'
import {
  Camera,
  GeoJSONSource,
  Images,
  Layer,
  Map,
  NativeUserLocation,
  type CameraRef,
  type CircleLayerSpecification,
  type SymbolLayerSpecification,
  type LngLatBounds,
  type TrackUserLocation,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Location from 'expo-location'
import { router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BackHandler, Pressable, Text, View, type NativeSyntheticEvent } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useBasemapStyle, useDark } from '../lib/basemap'
import { stopFeatures, tripStopFeatures, vehicleFeatures, BADGE_TEXT } from '../lib/mapFeatures'
import { useGeolocation } from '../lib/useGeolocation'
import { SPACE, useColors, type Colors } from '../theme'
import { CloseIcon, CompassIcon, Icon, LayersIcon, LocationIcon } from './Icons'
import LayersMenu from './LayersMenu'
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

const IMAGES = {
  'vehicle-arrow': { source: require('../../assets/map/vehicle-arrow.png'), sdf: true },
  badge: { source: require('../../assets/map/badge.png'), sdf: true },
  // Web's live mark for trip time labels, one per label colour (the tones below); live-none is an empty pixel
  'live-onTime': { source: require('../../assets/map/live-onTime.png') },
  'live-late': { source: require('../../assets/map/live-late.png') },
  'live-early': { source: require('../../assets/map/live-early.png') },
  'live-none': { source: require('../../assets/map/live-none.png') },
  // Transparent, 18 px: a stop dot and a little air, short of its own label (which starts 9.3 px out); only for collision
  'stop-box': { source: require('../../assets/map/stop-box.png') },
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5
const tripPath = (id: string, date?: string) => `/trip/${encodeURIComponent(id)}${date ? `?date=${date}` : ''}`
const stationPath = (l: StationLink) => `/station/${encodeURIComponent(l.stationId)}${stationQuery(l)}`
const viewOf = (e: ViewStateChangeEvent): MapView => {
  const [west, south, east, north] = e.bounds
  return { center: { lon: e.center[0], lat: e.center[1] }, zoom: e.zoom, bounds: { west, south, east, north } }
}

/**
 * Vehicles glide to their new positions (1.5 s) instead of jumping: the positions in between, per vehicle, while it lasts.
 * Few frames (15 a second) and only for vehicles that moved a little, so the GeoJSON source isn't flooded.
 */
function useGlide(vehicles: PlacedVehicle[]) {
  const shown = useRef(new globalThis.Map<string, [number, number]>())
  const [frame, setFrame] = useState<globalThis.Map<string, [number, number]> | undefined>(undefined)
  useEffect(() => {
    const from = shown.current
    const to = new globalThis.Map(vehicles.map((v) => [v.id, [v.longitude, v.latitude] as [number, number]]))
    const moving = [...to].filter(([id, p]) => {
      const f = from.get(id)
      return f && (f[0] !== p[0] || f[1] !== p[1]) && Math.abs(f[0] - p[0]) < 0.03 && Math.abs(f[1] - p[1]) < 0.02
    })
    const now = new globalThis.Map(to)
    shown.current = now
    if (!moving.length || vehicles.length > 600) {
      setFrame(undefined)
      return
    }
    const start = Date.now()
    const DURATION = 1500
    const step = () => {
      const k = Math.min(1, (Date.now() - start) / DURATION)
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
      const m = new globalThis.Map<string, [number, number]>()
      for (const [id, p] of moving) {
        const f = from.get(id)!
        const at: [number, number] = [f[0] + (p[0] - f[0]) * e, f[1] + (p[1] - f[1]) * e]
        m.set(id, at)
        // Interrupted by newer data: the next glide starts from where it is drawn now
        now.set(id, at)
      }
      if (k >= 1) {
        for (const [id, p] of moving) now.set(id, p)
        setFrame(undefined)
      } else setFrame(m)
      return k >= 1
    }
    const timer = setInterval(() => step() && clearInterval(timer), 66)
    return () => clearInterval(timer)
  }, [vehicles])
  return frame
}

/**
 * The transit map (web's TransitMap): recoloured basemap, stop groups / platforms by zoom, live vehicles, line shapes, your
 * location; rotates, with a compass and a follow-me button (as on iOS). With a `trip`: only that trip (path, stops with times,
 * its vehicle) until you ask for everything else too. Tapping a stop or vehicle opens a card at the bottom.
 */
/**
 * `compact`: the small preview in a page (web's compact TransitMap): fitted to `bounds` with a 24 px margin, no gestures, no
 * taps, no buttons or cards. The vehicle and stops look exactly as on the full map.
 */
export default function TransitMap({ trip, bounds, onClose, compact = false }: { trip?: TripOverlay; bounds?: [[number, number], [number, number]]; onClose?: () => void; compact?: boolean }) {
  const t = useT()
  const c = useColors()
  const dark = useDark()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const mapStyle = useBasemapStyle()
  const camera = useRef<CameraRef>(null)
  const geo = useGeolocation()
  const [view, setView] = useState<MapView | null>(null)
  const [bearing, setBearing] = useState(0)
  const [follow, setFollow] = useState<TrackUserLocation | undefined>(undefined)
  const [showAll, setShowAll] = useState(!trip)
  const [layers] = useMapLayers()
  const [layersOpen, setLayersOpen] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [selectedStop, setSelectedStop] = useState<string | null>(null)
  const [cardHeight, setCardHeight] = useState(0)

  // ---- Your location: shown at once when already allowed (the main map flies there); the buttons ask otherwise
  const flyOnFix = useRef(!trip)
  useEffect(() => {
    if (trip) return
    Location.getForegroundPermissionsAsync().then(
      (p) => p.granted && geo.request(),
      () => {},
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!geo.coords || !flyOnFix.current) return
    flyOnFix.current = false
    camera.current?.flyTo({ center: [geo.coords.lon, geo.coords.lat], zoom: 15.5, duration: 1000 })
  }, [geo.coords])
  const locate = () => {
    setFollow(undefined)
    if (geo.coords) camera.current?.flyTo({ center: [geo.coords.lon, geo.coords.lat], zoom: Math.max(15.5, view?.zoom ?? 0), duration: 800 })
    flyOnFix.current = true
    geo.request()
  }
  // Off → follow → follow with the compass (the map turns with you) → off
  const toggleFollow = () => {
    if (!geo.coords) geo.request()
    setFollow((f) => (f == null ? 'default' : f === 'default' ? 'heading' : undefined))
  }
  const resetNorth = () => {
    if (follow === 'heading') setFollow('default')
    void camera.current?.setStop({ bearing: 0, duration: 300 })
  }

  // ---- Selection: the card at the bottom; Android's back closes it first
  const closeCard = useCallback(() => {
    setSelected(null)
    setSelectedStop(null)
  }, [])
  const cardOpen = !!(selected || selectedStop)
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

  // ---- Stop groups around the centre (one query for every zoom, single stops included)
  const stationsOn = !!view && view.zoom >= GROUPS_ZOOM && showAll && layers.stops
  const area = view ? stationsArea(view) : { center: { lat: 0, lon: 0 }, radius: 0 }
  const stations = useQuery({
    queryKey: ['mapStations', area.center, area.radius],
    queryFn: () => gql<NearbyStations>(MAP_STOPS_QUERY, { ...area.center, radius: area.radius }),
    enabled: stationsOn,
    staleTime: 60 * 60_000,
    placeholderData: (prev) => prev,
  })
  const groups = useMemo(() => (stationsOn ? mapGroups(stations.data) : []), [stationsOn, stations.data])

  // ---- Vehicles in the visible area (padded), every 10 s; a trip shown alone: around its stops
  const tripBox = trip && !showAll && trip.stops.length ? vehiclesBox(null, trip.stops) : null
  const vbox = tripBox ?? vehiclesBox(view?.bounds ?? null)
  const vehicleQuery = useQuery({
    queryKey: ['vehicles', vbox],
    queryFn: () => gql<Vehicles>(VEHICLES_QUERY, { bbox: vbox }),
    // Zoomed far out nothing is drawn, so nothing is fetched (a trip's own vehicle excepted)
    enabled: !!vbox && (!!tripBox || (view?.zoom ?? 0) >= VEHICLES_MIN_ZOOM),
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
  const zoomedOut = (view?.zoom ?? 0) < VEHICLES_MIN_ZOOM
  const vehicles = useMemo(() => {
    const list = shownVehicles(newestFixes(vehicleQuery.data?.vehiclePositions ?? [], newest.current), {
      // Until the map reports its area (only after the camera moves: never in the compact preview), the area it was fitted to
      bounds: view?.bounds ?? fitted,
      showAll,
      layerOn: layers.vehicles,
      tripId: trip?.tripId,
      selected,
    })
    // The selected one stays even when the area query no longer has it
    const sv = selectedVehicle
    if (sv && sv.latitude != null && sv.longitude != null && !list.some((v) => v.id === sv.id)) list.push(sv as PlacedVehicle)
    // Further out than the minimum zoom only the selected one (and the trip's) is drawn
    return zoomedOut ? list.filter((v) => v.id === selected || (!!trip && v.trip?.tripId === trip.tripId)) : list
  }, [vehicleQuery.data, view, fitted, showAll, layers.vehicles, trip, selected, selectedVehicle, zoomedOut])
  const glide = useGlide(vehicles)
  const vehicleData = useMemo(() => vehicleFeatures(vehicles, selected, glide, trip?.tripId), [vehicles, selected, glide, trip?.tripId])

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
  const linesKey = layers.lines.join(',')
  const lines = useMemo(
    () => (showAll && lineTypes.length ? chosenLines(linesText, layers.lines) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [linesText, linesKey, showAll],
  )

  // ---- Stops and their badges, the trip's path and stops
  const stopData = useMemo(() => stopFeatures(groups, selectedStop), [groups, selectedStop])
  const tones = useMemo(() => ({ scheduled: '#111111', onTime: '#15803d', late: '#dc2626', early: '#9333ea' }), [])
  const tripStops = useMemo(() => (trip ? tripStopFeatures(trip.stops, trip.color, selectedStop, tones) : null), [trip, selectedStop, tones])
  const pathData = useMemo(
    () => (trip && trip.path.length > 1 ? { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: trip.path } } : null),
    [trip],
  )

  const stopInfo = useMemo(() => stopSelection(selectedStop, groups, trip), [selectedStop, groups, trip])

  // ---- Taps
  const idOf = (e: NativeSyntheticEvent<{ features: GeoJSON.Feature[] }>) => {
    e.stopPropagation()
    const id = e.nativeEvent.features[0]?.properties?.id
    return typeof id === 'string' ? id : null
  }
  const tapStop = (e: NativeSyntheticEvent<{ features: GeoJSON.Feature[] }>) => {
    const id = idOf(e)
    if (!id) return
    const f = e.nativeEvent.features[0]
    const [lon, lat] = f.geometry.type === 'Point' ? f.geometry.coordinates : [0, 0]
    track('map_stop_click', { kind: f.properties?.band === 'stop' ? 'stop' : 'station', id, lat: round5(lat), lon: round5(lon) })
    setSelectedStop(id)
    setSelected(null)
    setLayersOpen(false)
  }
  const tapVehicle = (e: NativeSyntheticEvent<{ features: GeoJSON.Feature[] }>) => {
    const id = idOf(e)
    if (!id || id === selected) return
    const v = vehicles.find((x) => x.id === id)
    track('map_vehicle_click', { line: v?.trip?.route?.shortName ?? null, trip_id: v?.trip?.tripId ?? null, lat: v ? round5(v.latitude) : null, lon: v ? round5(v.longitude) : null })
    setSelected(id)
    setSelectedStop(null)
    setLayersOpen(false)
  }
  const tapTripStop = (e: NativeSyntheticEvent<{ features: GeoJSON.Feature[] }>) => {
    const id = idOf(e)
    if (!id) return
    setSelectedStop(id)
    setSelected(null)
  }

  const onRegion = (e: NativeSyntheticEvent<ViewStateChangeEvent>) => setView(viewOf(e.nativeEvent))
  const onTurn = (e: NativeSyntheticEvent<ViewStateChangeEvent>) => {
    const b = Math.round(e.nativeEvent.bearing)
    setBearing((prev) => (prev === b ? prev : b))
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
    : { center: DEFAULT_CENTER, zoom: 15 }
  const north = Math.abs(((bearing % 360) + 360) % 360) < 1 || Math.abs(((bearing % 360) + 360) % 360) > 359

  return (
    <View style={{ flex: 1, backgroundColor: dark ? '#232326' : '#f4f2ed' }}>
      {mapStyle && (
        <Map
          style={{ flex: 1 }}
          mapStyle={mapStyle}
          logo={false}
          compass={false}
          attributionPosition={{ bottom: 8, left: 8 }}
          touchPitch={false}
          dragPan={!compact}
          touchZoom={!compact}
          doubleTapZoom={!compact}
          touchRotate={!compact}
          onPress={() => {
            // Tapping empty map clears a selected stop (and closes the layers card); a vehicle's card stays until its ✕
            setSelectedStop(null)
            setLayersOpen(false)
          }}
          onRegionDidChange={onRegion}
          onRegionIsChanging={onTurn}
        >
          <Camera
            ref={camera}
            initialViewState={initial}
            trackUserLocation={follow}
            onTrackUserLocationChange={(e) => setFollow(e.nativeEvent.trackUserLocation ?? undefined)}
          />
          <Images images={IMAGES} />

          {lines && (
            <GeoJSONSource id="route-lines" data={lines as GeoJSON.FeatureCollection}>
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
          )}

          {pathData && (
            <GeoJSONSource id="trip-path" data={pathData}>
              <Layer key="trip-path" id="trip-path" type="line" layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': trip?.color ?? '#2563eb', 'line-width': 5 }} />
            </GeoJSONSource>
          )}

          {/* Stop groups when zoomed out, single platforms (small dots with their lines) when zoomed in; the switch is the layers' zoom range */}
          <GeoJSONSource id="stops" data={stopData.dots} onPress={compact ? undefined : tapStop}>
            <Layer key="stop-groups" id="stop-groups" type="circle" minzoom={GROUPS_ZOOM} maxzoom={STOPS_ZOOM} filter={['in', ['get', 'band'], ['literal', ['group', 'lone']]]} paint={DOT_PAINT} />
            <Layer key="stop-platforms" id="stop-platforms" type="circle" minzoom={STOPS_ZOOM} filter={['in', ['get', 'band'], ['literal', ['stop', 'lone']]]} paint={DOT_PAINT} />
          </GeoJSONSource>
          <GeoJSONSource id="stop-badges" data={stopData.badges}>
            {/* Zoomed out only the selected group's badges; from BADGES_ZOOM every group's; from STOPS_ZOOM the platforms' */}
            <Layer key="badges-selected" id="badges-selected" type="symbol" minzoom={GROUPS_ZOOM} maxzoom={BADGES_ZOOM} filter={['all', ['==', ['get', 'sel'], true], ['in', ['get', 'band'], ['literal', ['group', 'lone']]]]} layout={BADGE_LAYOUT} paint={BADGE_PAINT} />
            <Layer key="badges-groups" id="badges-groups" type="symbol" minzoom={BADGES_ZOOM} maxzoom={STOPS_ZOOM} filter={['in', ['get', 'band'], ['literal', ['group', 'lone']]]} layout={BADGE_LAYOUT} paint={BADGE_PAINT} />
            <Layer key="badges-platforms" id="badges-platforms" type="symbol" minzoom={STOPS_ZOOM} filter={['in', ['get', 'band'], ['literal', ['stop', 'lone']]]} layout={BADGE_LAYOUT} paint={BADGE_PAINT} />
          </GeoJSONSource>

          {tripStops && (
            <GeoJSONSource id="trip-stops" data={tripStops} onPress={compact ? undefined : tapTripStop}>
              <Layer
                key="trip-stop-dots"
                id="trip-stop-dots"
                type="circle"
                paint={{
                  'circle-radius': ['case', ['get', 'sel'], 8, 5.5],
                  'circle-color': ['get', 'color'],
                  'circle-stroke-color': '#ffffff',
                  'circle-stroke-width': 2,
                  // Solid even when passed (only its time label fades), as on web
                }}
              />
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
                  'text-offset': [1.3, 0],
                  'icon-image': 'badge',
                  'icon-text-fit': 'both',
                  'icon-text-fit-padding': [2, 5, 2, 5],
                  'symbol-sort-key': ['get', 'rank'],
                  'text-padding': 1,
                  // No extra margin round the label's background, so it doesn't clip its own dot's box (it starts 9.3 px out)
                  'icon-padding': [0],
                }}
                paint={{
                  'text-color': ['get', 'tone'],
                  'icon-color': 'rgba(255,255,255,0.92)',
                  'text-opacity': ['case', ['get', 'faded'], 0.5, 1],
                  'icon-opacity': ['case', ['get', 'faded'], 0.5, 1],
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
            </GeoJSONSource>
          )}

          {/* Vehicles above everything: a disc in the line's colour with its number and a heading arrow on the rim (full size from VEHICLES_FULL_ZOOM) */}
          <GeoJSONSource id="vehicles" data={vehicleData} onPress={compact ? undefined : tapVehicle}>
            <Layer key="vehicle-halo" id="vehicle-halo" type="circle" filter={['==', ['get', 'sel'], true]} paint={{ 'circle-radius': ['case', ['get', 'long'], 24, 21], 'circle-color': ['get', 'bg'], 'circle-opacity': 0.3 }} />
            <Layer
              key="vehicle-arrows"
              id="vehicle-arrows"
              type="symbol"
              minzoom={VEHICLES_FULL_ZOOM}
              filter={['all', ['==', ['get', 'heading'], true], ['!=', ['get', 'full'], true]]}
              layout={{
                'icon-image': 'vehicle-arrow',
                'icon-size': ['case', ['get', 'long'], 48 / 42, 1],
                'icon-rotate': ['get', 'bearing'],
                'icon-rotation-alignment': 'map',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              }}
              // A white edge like the disc's rim: the arrow points along the trip's own line, in the same colour
              paint={{ 'icon-color': ['get', 'bg'], 'icon-halo-color': '#ffffff', 'icon-halo-width': 1.5 }}
            />
            {/* The trip's own vehicle: its arrow (and number, below) at any zoom */}
            <Layer
              key="vehicle-arrows-full"
              id="vehicle-arrows-full"
              type="symbol"
              filter={['all', ['==', ['get', 'heading'], true], ['==', ['get', 'full'], true]]}
              layout={{
                'icon-image': 'vehicle-arrow',
                'icon-size': ['case', ['get', 'long'], 48 / 42, 1],
                'icon-rotate': ['get', 'bearing'],
                'icon-rotation-alignment': 'map',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              }}
              // A white edge like the disc's rim: the arrow points along the trip's own line, in the same colour
              paint={{ 'icon-color': ['get', 'bg'], 'icon-halo-color': '#ffffff', 'icon-halo-width': 1.5 }}
            />
            <Layer
              key="vehicle-discs"
              id="vehicle-discs"
              type="circle"
              paint={{
                // Zoomed out a dot, except the trip's own vehicle (full size at any zoom, so it stands out from the stop dots)
                'circle-radius': ['step', ['zoom'], ['case', ['get', 'full'], ['case', ['get', 'long'], 15, 12], 5], VEHICLES_FULL_ZOOM, ['case', ['get', 'long'], 15, 12]],
                'circle-color': ['get', 'bg'],
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 2,
              }}
            />
            <Layer
              key="vehicle-numbers"
              id="vehicle-numbers"
              type="symbol"
              minzoom={VEHICLES_FULL_ZOOM}
              filter={['!=', ['get', 'full'], true]}
              layout={{
                'text-field': ['get', 'label'],
                'text-font': [BASEMAP_FONT_BOLD],
                'text-size': ['case', ['get', 'long'], 9, 11],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': ['get', 'fg'] }}
            />
            <Layer
              key="vehicle-numbers-full"
              id="vehicle-numbers-full"
              type="symbol"
              filter={['==', ['get', 'full'], true]}
              layout={{
                'text-field': ['get', 'label'],
                'text-font': [BASEMAP_FONT_BOLD],
                'text-size': ['case', ['get', 'long'], 9, 11],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
              }}
              paint={{ 'text-color': ['get', 'fg'] }}
            />
          </GeoJSONSource>

          {geo.coords && <NativeUserLocation mode={follow === 'heading' ? 'heading' : 'default'} />}
        </Map>
      )}

      {/* Top: ✕ for a map opened over a page, and a trip's "show everything" (none in the compact preview) */}
      {!compact && onClose && (
        <RoundButton onPress={onClose} label={t('map.close')} style={{ position: 'absolute', top: insets.top + 12, right: 12 }} c={c}>
          <CloseIcon size={20} color={c.label} />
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
            borderRadius: 999,
            paddingHorizontal: 16,
            paddingVertical: 10,
            backgroundColor: showAll ? c.accent : c.surface,
            elevation: 4,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ color: showAll ? '#ffffff' : c.label, fontSize: 15, fontWeight: '600' }}>{showAll ? t('map.onlyThisTrip') : t('map.showEverything')}</Text>
        </Pressable>
      )}

      {/* Right: compass (when turned), layers, follow, locate; above the card when one is open */}
      {!compact && <View style={{ position: 'absolute', right: 16, bottom: (cardOpen ? cardHeight : 0) + 16 + (onClose ? insets.bottom : 0), gap: 12, alignItems: 'center' }}>
        {!north && (
          <RoundButton onPress={resetNorth} label={t('map.resetNorth')} c={c}>
            <View style={{ transform: [{ rotate: `${-bearing}deg` }] }}>
              {/* Android only: a north arrow (Mynaui navigation, solid) */}
              <LocationIcon filled size={20} color={c.late} />
            </View>
          </RoundButton>
        )}
        {showAll && (
          <RoundButton onPress={() => setLayersOpen((v) => !v)} label={t('layers.title')} c={c}>
            <LayersIcon size={20} color={layersOpen ? c.accent : c.label} />
          </RoundButton>
        )}
        <RoundButton onPress={toggleFollow} label={t('map.followMe')} c={c}>
          {/* Android only: crosshair to follow, compass while the map turns with you */}
          {follow === 'heading' ? <CompassIcon size={20} color={c.accent} /> : <Icon name="Crosshair" size={20} color={follow ? c.accent : c.label} />}
        </RoundButton>
        <RoundButton onPress={locate} label={t('map.showMyLocation')} c={c}>
          <LocationIcon filled={!!geo.coords} size={20} color={c.accent} style={{ opacity: geo.loading ? 0.5 : 1 }} />
        </RoundButton>
      </View>}
      {layersOpen && showAll && !compact && <LayersMenu style={{ position: 'absolute', right: 76, bottom: (cardOpen ? cardHeight : 0) + 16 }} />}

      {!compact && (selectedVehicle || stopInfo) && (
        <View onLayout={(e) => setCardHeight(e.nativeEvent.layout.height)} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
          {selectedVehicle ? (
            <VehicleCard v={selectedVehicle} onClose={closeCard} go={go} qc={qc} bottom={onClose ? insets.bottom : 0} />
          ) : (
            <StopCard stop={stopInfo!} onClose={closeCard} go={go} qc={qc} bottom={onClose ? insets.bottom : 0} />
          )}
        </View>
      )}
    </View>
  )
}

const DOT_PAINT: CircleLayerSpecification['paint'] = {
  'circle-radius': ['case', ['get', 'sel'], 9.5, 5.5],
  'circle-color': ['get', 'color'],
  'circle-stroke-color': '#ffffff',
  'circle-stroke-width': 2,
}

const BADGE_LAYOUT: SymbolLayerSpecification['layout'] = {
  'text-field': ['get', 'label'],
  'text-font': [BASEMAP_FONT_BOLD],
  'text-size': BADGE_TEXT,
  'text-offset': ['get', 'off'],
  'icon-image': 'badge',
  'icon-text-fit': 'both',
  'icon-text-fit-padding': [1, 4, 1, 4],
  'text-allow-overlap': true,
  'text-ignore-placement': true,
  'icon-allow-overlap': true,
  'icon-ignore-placement': true,
}

const BADGE_PAINT: SymbolLayerSpecification['paint'] = { 'text-color': ['get', 'fg'], 'icon-color': ['get', 'bg'] }

function RoundButton({ onPress, label, children, style, c }: { onPress: () => void; label: string; children: ReactNode; style?: object; c: Colors }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [
        { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface, elevation: 4, opacity: pressed ? 0.7 : 1 },
        style,
      ]}
    >
      {children}
    </Pressable>
  )
}

/** The bottom card's frame (web's MapCard, without the pull-up to full screen): handle, ✕, content, the button into the page */
function Card({ onClose, action, children, bottom }: { onClose: () => void; action: { label: string; onPress: () => void } | null; children: ReactNode; bottom: number }) {
  const t = useT()
  const c = useColors()
  return (
    <View style={{ backgroundColor: c.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: 16 + bottom, elevation: 12 }}>
      <View style={{ height: 36, alignItems: 'center' }}>
        <View style={{ marginTop: 8, width: 36, height: 4, borderRadius: 2, backgroundColor: c.separator }} />
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('card.close')}
          hitSlop={8}
          style={({ pressed }) => ({ position: 'absolute', top: 8, right: 12, borderRadius: 999, backgroundColor: c.fill, padding: 6, opacity: pressed ? 0.6 : 1 })}
        >
          <CloseIcon size={16} color={c.label} />
        </Pressable>
      </View>
      {children}
      {action && (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          style={({ pressed }) => ({ marginTop: 4, marginHorizontal: SPACE.gutter, borderRadius: 14, backgroundColor: c.accent, paddingVertical: 14, alignItems: 'center', opacity: pressed ? 0.6 : 1 })}
        >
          <Text style={{ color: '#ffffff', fontSize: 17, fontWeight: '600' }}>{action.label}</Text>
        </Pressable>
      )}
    </View>
  )
}

type CardProps = { onClose: () => void; go: (path: string) => void; qc: ReturnType<typeof useQueryClient>; bottom: number }

function StopCard({ stop: s, onClose, go, qc, bottom }: CardProps & { stop: StopSelection }) {
  const t = useT()
  const c = useColors()
  const stationId = s.link.stationId
  // Fetch the page's header as soon as it is selected, so opening it shows it ready
  useEffect(() => void prefetchStation(qc, stationId), [qc, stationId])
  const tone = s.time ? ({ scheduled: c.label, onTime: c.live, late: c.late, early: c.early } as const)[s.time.status] : c.label
  return (
    <Card onClose={onClose} bottom={bottom} action={{ label: t('card.departures'), onPress: () => go(stationPath(s.link)) }}>
      <StopInfoCard name={s.name} headsigns={s.headsigns} routes={s.routes} note={s.platforms != null ? t('card.stops', { n: s.platforms }) : undefined} compact={s.platforms != null}>
        {s.time && (
          <View style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <Text style={{ color: tone, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{formatTime(s.time.time)}</Text>
            {s.time.status !== 'scheduled' && <LiveIcon size={14} color={tone} />}
          </View>
        )}
      </StopInfoCard>
    </Card>
  )
}

function VehicleCard({ v, onClose, go, qc, bottom }: CardProps & { v: VehiclePosition }) {
  const t = useT()
  const c = useColors()
  // Ticks every second, so the age counts up between refreshes
  const now = useNow(1_000)
  const tripId = v.trip?.tripId ?? null
  const serviceDate = serviceDateOf(v.tripStartDate)
  const trip = useQuery({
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
  const via = useScheduleVia(tripId, serviceDate, trip.data?.trip?.stops)
  // The trip page reads the same query, so both show the same age
  const reported = trip.data?.trip?.vehicle?.timestamp ?? v.timestamp
  const age = reported ? Math.max(0, (now.getTime() - new Date(reported).getTime()) / 1000) : null
  return (
    <Card onClose={onClose} bottom={bottom} action={tripId ? { label: t('card.openTrip'), onPress: () => go(tripPath(tripId, serviceDate)) } : null}>
      <View style={{ paddingHorizontal: SPACE.gutter, paddingBottom: 8 }}>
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
          {age == null && <Text style={{ marginTop: 6, color: c.secondary, fontSize: 15 }}>{t('trip.positionUnknown')}</Text>}
        </VehicleInfoCard>
      </View>
    </Card>
  )
}
