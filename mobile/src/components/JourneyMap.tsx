import { BASEMAP_FONT_BOLD } from '@gone/shared/basemapStyle'
import { hex } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { serviceDateOf, VEHICLES_FULL_ZOOM } from '@gone/shared/mapData'
import { boxWith, journeyShape, journeyStops, journeyStopSelection, usesRegional } from '@gone/shared/planner/journeyMap'
import { useWalkPaths } from '@gone/shared/planner/osmFootRouter'
import { pathLines } from '@gone/shared/planner/ridePath'
import type { LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { useRegionalLines, useScheduleLines } from '@gone/shared/schedule/store'
import { useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { formatTime } from '@gone/shared/time'
import { Camera, GeoJSONSource, Images, Layer, Map, NativeUserLocation, type CameraRef, type MapRef, type ViewStateChangeEvent } from '@maplibre/maplibre-react-native'
import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useMemo, useRef, useState } from 'react'
import { View, type NativeSyntheticEvent } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useBasemapStyle, useDark } from '../lib/basemap'
import { walkDots } from '../lib/mapFeatures'
import { useClearCard } from '../lib/useClearCard'
import { useGeolocation } from '../lib/useGeolocation'
import { useStable } from '../lib/useStable'
import { SPACE, useColors } from '../theme'
import { CloseIcon } from './Icons'
import JourneySummary from './JourneySummary'
import MapCard from './map/MapCard'
import VehicleLayers from './map/VehicleLayers'
import { MAP_IMAGES, RoundButton, StopCard, stationPath, tripPath, VehicleCard } from './TransitMap'

/** The label colours: they sit on white in either theme */
const TONES = { scheduled: '#111111', onTime: '#16a34a', late: '#dc2626', early: '#9333ea' } as const
const MARKS = { scheduled: 'live-none', onTime: 'live-onTime', late: 'live-late', early: 'live-early' } as const
type Tap = NativeSyntheticEvent<{ features: GeoJSON.Feature[] }>

/**
 * A journey on the map (web's JourneyMap): rides along their line's own path in its colour, walks dotted, the stops with their
 * times, and the vehicles you are about to take or could take instead. Without `onClose`: the small preview, no gestures. Full
 * screen, the card at the bottom is the journey (its button leads back to the details), or the stop or vehicle tapped.
 */
export default function JourneyMap({ live, onClose }: { live: LiveJourney; onClose?: () => void }) {
  const big = !!onClose
  const t = useT()
  const c = useColors()
  const dark = useDark()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const mapStyle = useBasemapStyle()
  const geo = useGeolocation()
  const { journey, baseMs, vehicles } = live
  // 'journey', 'veh:<id>' or a stop's key; null: no card
  const [selected, setSelected] = useState<string | null>('journey')
  const regional = useRegionalLines(usesRegional(journey))
  const stored = useScheduleLines()
  const paths = useMemo(() => pathLines([stored, regional]), [stored, regional])
  // Live times change the journey every few seconds, its way seldom: the lines are only worked out again for the latter
  const rides = journey.legs.map((l) => (l.kind === 'ride' ? `${l.tripId}|${l.serviceDate}|${l.from.stopId}` : '')).join('>')
  const walks = useWalkPaths(journey)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { data, bounds } = useMemo(() => journeyShape(journey, paths, walks), [rides, paths, walks])
  // With the vehicles coming to where you board (those known as the map opens)
  const [wide] = useState(() => (big ? boxWith(bounds, vehicles.map((v) => [v.longitude, v.latitude])) : bounds))
  const [full, setFull] = useState(false)
  // The walks' dots are placed again at every tenth of a zoom level, so they keep their distance on the screen (as iOS)
  const map = useRef<MapRef>(null)
  const camera = useRef<CameraRef>(null)
  const size = useRef({ width: 0, height: 0 })
  const [cardHeight, setCardHeight] = useState(0)
  const [dotZoom, setDotZoom] = useState(14)
  // (no closer than zoom 18: a long walk would become thousands of dots)
  const spaceDots = (zoom: number) => setDotZoom(Math.round(Math.min(18, zoom) * 10) / 10)
  const dots = useMemo(() => walkDots(data.features, dotZoom), [data, dotZoom])
  const onZoom = (e: NativeSyntheticEvent<ViewStateChangeEvent>) => {
    setFull(e.nativeEvent.zoom >= VEHICLES_FULL_ZOOM - 3)
    spaceDots(e.nativeEvent.zoom)
  }

  const stops = useMemo(() => journeyStops({ journey, baseMs }), [journey, baseMs])
  const stopData = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: stops.map((s) => ({
        type: 'Feature',
        id: s.key,
        properties: {
          id: s.key,
          color: hex(s.ride.color, '#666666'),
          sel: selected === s.key,
          label: `${formatTime(new Date(s.time))}${s.status !== 'scheduled' ? ' ' : ''}`,
          tone: TONES[s.status],
          mark: MARKS[s.status],
          // Where you get on: the time above the dot; where you get off: below, so a change shows both
          off: [1.2, s.boarding ? -1.1 : 1.1],
        },
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      })),
    }),
    [stops, selected],
  )
  const tapped = useClearCard(map, camera, size, selected === 'journey' ? null : selected, cardHeight)
  const idOf = (e: Tap) => {
    e.stopPropagation()
    tapped(e.nativeEvent.features[0])
    const id = e.nativeEvent.features[0]?.properties?.id
    return typeof id === 'string' ? id : null
  }
  const tapStop = (e: Tap) => {
    const id = idOf(e)
    if (id) setSelected(id)
  }
  const tapVehicle = useStable((e: Tap) => {
    const id = idOf(e)
    if (id) setSelected(`veh:${id}`)
  })

  const { stations } = useStopsSnapshot()
  const picked = selected?.startsWith('veh:') ? selected.slice(4) : null
  const vehicle = picked ? (vehicles.find((v) => v.id === picked) ?? null) : null
  const stop = useMemo(() => journeyStopSelection(stops, selected, stations), [stops, selected, stations])
  const go = (path: string) => {
    onClose?.()
    router.push(path as never)
  }
  const vehicleTrip = vehicle?.trip?.tripId
  const action = vehicle
    ? vehicleTrip
      ? { label: t('card.openTrip'), onPress: () => go(tripPath(vehicleTrip, serviceDateOf(vehicle.tripStartDate))) }
      : null
    : stop
      ? { label: t('card.departures'), onPress: () => go(stationPath(stop.link)) }
      : { label: t('plan.details'), onPress: () => onClose?.() }
  // The stop or vehicle's card gives way to the journey's, whose own ✕ leaves just the map
  const closeCard = () => setSelected(vehicle || stop ? 'journey' : null)

  return (
    <View onLayout={(e) => (size.current = e.nativeEvent.layout)} style={{ flex: 1, backgroundColor: dark ? '#232326' : '#f4f2ed' }}>
      {/* (the full map waits a frame for the card's height, to show the whole journey above it) */}
      {mapStyle && (!big || cardHeight > 0) && (
        <Map
          ref={map}
          style={{ flex: 1 }}
          mapStyle={mapStyle}
          logo={false}
          compass={false}
          attribution={big}
          attributionPosition={{ top: insets.top + 12, left: 8 }}
          touchPitch={false}
          dragPan={big}
          touchZoom={big}
          doubleTapZoom={big}
          touchRotate={big}
          androidView={big ? 'surface' : 'texture'}
          onPress={() => setSelected('journey')}
          // (the preview reports no region until it moves)
          onDidFinishLoadingMap={() => void map.current?.getZoom().then(spaceDots, () => {})}
          onRegionDidChange={onZoom}
          onRegionIsChanging={onZoom}
        >
          <Camera ref={camera} initialViewState={{ bounds: wide, padding: big ? { top: insets.top + 64, right: 72, bottom: cardHeight + 40, left: 40 } : { top: 32, right: 32, bottom: 32, left: 32 } }} />
          <Images images={MAP_IMAGES} />
          <GeoJSONSource id="journey-walks" data={dots}>
            <Layer id="journey-walk" type="circle" paint={{ 'circle-radius': 2.5, 'circle-color': '#8e8e93' }} />
          </GeoJSONSource>
          <GeoJSONSource id="journey" data={data as GeoJSON.FeatureCollection}>
            <Layer id="journey-ride-edge" type="line" filter={['==', ['get', 'kind'], 'ride']} layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#ffffff', 'line-width': 7 }} />
            <Layer id="journey-ride" type="line" filter={['==', ['get', 'kind'], 'ride']} layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': ['get', 'color'], 'line-width': 4.5 }} />
            <Layer id="journey-via" type="circle" minzoom={12.5} filter={['==', ['get', 'kind'], 'via']} paint={{ 'circle-radius': 2, 'circle-color': '#ffffff' }} />
            <Layer id="journey-end" type="circle" filter={['==', ['get', 'kind'], 'end']} paint={{ 'circle-radius': 5.5, 'circle-color': ['get', 'color'], 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff' }} />
          </GeoJSONSource>
          <GeoJSONSource id="journey-stops" data={stopData} onPress={big ? tapStop : undefined}>
            <Layer id="journey-stop-dots" type="circle" paint={{ 'circle-radius': ['case', ['get', 'sel'], 7, 5], 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 }} />
            <Layer
              id="journey-stop-times"
              type="symbol"
              layout={{
                visibility: big ? 'visible' : 'none',
                'text-field': ['format', ['get', 'label'], {}, ['image', ['get', 'mark']], {}],
                'text-font': [BASEMAP_FONT_BOLD],
                'text-size': 11,
                'text-anchor': 'left',
                'text-offset': ['get', 'off'],
                'text-allow-overlap': true,
                'text-ignore-placement': true,
                'icon-image': 'badge',
                'icon-text-fit': 'both',
                'icon-text-fit-padding': [3, 6, 3, 6],
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              }}
              paint={{ 'text-color': ['get', 'tone'], 'icon-color': '#ffffff' }}
            />
          </GeoJSONSource>
          <VehicleLayers vehicles={vehicles} selected={picked} full={big && full} onPress={big ? tapVehicle : undefined} />
          {geo.coords && <NativeUserLocation />}
        </Map>
      )}
      {big && (
        <RoundButton onPress={onClose!} label={t('map.close')} style={{ position: 'absolute', top: insets.top + 12, right: 12 }} c={c}>
          <CloseIcon size={20} color={c.label} />
        </RoundButton>
      )}
      {big && (
        <View pointerEvents="box-none" onLayout={(e) => setCardHeight(e.nativeEvent.layout.height)} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
          {(vehicle || stop || selected) && (
            <MapCard onClose={closeCard} bottom={insets.bottom} action={action}>
              {vehicle ? (
                <VehicleCard key={vehicle.id} v={vehicle} qc={qc} />
              ) : stop ? (
                <StopCard stop={stop} qc={qc} />
              ) : (
                <View style={{ paddingHorizontal: SPACE.gutter, paddingBottom: 12 }}>
                  <JourneySummary chosen planned={live} now={null} />
                </View>
              )}
            </MapCard>
          )}
        </View>
      )}
    </View>
  )
}
