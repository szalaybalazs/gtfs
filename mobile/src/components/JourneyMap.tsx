import { hex } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { serviceDateOf, VEHICLES_FULL_ZOOM } from '@gone/shared/mapData'
import type { ExitRef } from '@gone/shared/planner/exits'
import { boxWith, EXIT_ZOOM, journeyLabels, journeyShape, journeyStops, journeyStopSelection, usesRegional, type LabelPlaces, type LabelView } from '@gone/shared/planner/journeyMap'
import { exitName, rideRoute } from '@gone/shared/planner/usePlanner'
import { useWalkPaths } from '@gone/shared/planner/osmFootRouter'
import { pathLines } from '@gone/shared/planner/ridePath'
import type { LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { useRegionalLines, useScheduleLines } from '@gone/shared/schedule/store'
import { useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { Camera, GeoJSONSource, Images, Layer, Map, Marker, type CameraRef, type MapRef, type ViewStateChangeEvent } from '@maplibre/maplibre-react-native'
import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useMemo, useRef, useState } from 'react'
import { Text, View, type NativeSyntheticEvent } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useBasemapStyle, useDark } from '../lib/basemap'
import Credits from './map/Credits'
import { walkDots } from '../lib/mapFeatures'
import { useClearCard } from '../lib/useClearCard'
import { useGeolocation } from '../lib/useGeolocation'
import { useStable } from '../lib/useStable'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import { CloseIcon, WalkIcon } from './Icons'
import LiveIcon from './LiveIcon'
import MapCard from './map/MapCard'
import VehicleLayers from './map/VehicleLayers'
import You from './map/You'
import { MAP_IMAGES, RoundButton, StopCard, stationPath, tripPath, VehicleCard } from './TransitMap'

type Tap = NativeSyntheticEvent<{ features: GeoJSON.Feature[] }>

/**
 * A journey on the map (web's JourneyMap): rides along their line's own path in its colour, walks dotted, the stops with their
 * times, and the vehicles you are about to take or could take instead. Without `onClose`: the small preview, no gestures. Full
 * screen, the stops say when, on what and for how long (no card with the journey: that is the page it was opened from; owner,
 * 2026-12-23); a stop or vehicle tapped has its card.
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
  // 'veh:<id>' or a stop's key; null: no card
  const [selected, setSelected] = useState<string | null>(null)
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
  const [view, setView] = useState<LabelView | null>(null)
  const [dotZoom, setDotZoom] = useState(14)
  // (no closer than zoom 18: a long walk would become thousands of dots)
  const spaceDots = (zoom: number) => setDotZoom(Math.round(Math.min(18, zoom) * 10) / 10)
  const dots = useMemo(() => walkDots(data.features, dotZoom), [data, dotZoom])
  // As the map opens: no region is reported until it moves
  const first = async () => {
    const m = map.current
    if (!m) return
    try {
      const [zoom, center] = [await m.getZoom(), await m.getCenter()]
      spaceDots(zoom)
      setView((v) => v ?? { zoom, bearing: 0, center: center as [number, number], ...size.current })
    } catch {
      // (closed meanwhile)
    }
  }
  const onZoom = (e: NativeSyntheticEvent<ViewStateChangeEvent>, rest = false) => {
    setFull(e.nativeEvent.zoom >= VEHICLES_FULL_ZOOM - 3)
    spaceDots(e.nativeEvent.zoom)
    const { zoom, bearing, center } = e.nativeEvent
    // The labels: at rest, and while the zoom changes
    setView((v) => (v && !rest && Math.abs(v.zoom - zoom) < 0.12 ? v : { zoom, bearing, center: center as [number, number], ...size.current }))
  }

  const stops = useMemo(() => journeyStops({ journey, baseMs }), [journey, baseMs])
  const exitText = (e: ExitRef, entering: boolean) => exitName(t, e, entering)
  const places = useRef<LabelPlaces>(new globalThis.Map())
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const labels = useMemo(() => (big && view ? journeyLabels({ journey, baseMs }, data.features, view, (n) => `${n} ${t('unit.min')}`, exitText, places.current) : []), [big, journey, baseMs, data, view, t])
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
        },
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      })),
    }),
    [stops, selected],
  )
  const tapped = useClearCard(map, camera, size, selected, cardHeight)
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
      : null
  const closeCard = () => setSelected(null)

  return (
    <View onLayout={(e) => (size.current = e.nativeEvent.layout)} style={{ flex: 1, backgroundColor: dark ? '#242528' : '#f7f7ef' }}>
      {mapStyle && (
        <Map
          ref={map}
          style={{ flex: 1 }}
          mapStyle={mapStyle}
          logo={false}
          compass={false}
          attribution={false}
          touchPitch={false}
          dragPan={big}
          touchZoom={big}
          doubleTapZoom={big}
          touchRotate={big}
          androidView={big ? 'surface' : 'texture'}
          onPress={() => setSelected(null)}
          // (the preview reports no region until it moves)
          onDidFinishLoadingMap={() => void first()}
          onRegionDidChange={(e) => onZoom(e, true)}
          onRegionIsChanging={(e) => onZoom(e)}
        >
          <Camera ref={camera} initialViewState={{ bounds: wide, padding: big ? { top: insets.top + 64, right: 72, bottom: insets.bottom + 56, left: 40 } : { top: 32, right: 32, bottom: 32, left: 32 } }} />
          <Images images={MAP_IMAGES} />
          <GeoJSONSource id="journey-walks" data={dots}>
            <Layer id="journey-walk" type="circle" paint={{ 'circle-radius': 2.5, 'circle-color': '#8e8e93' }} />
          </GeoJSONSource>
          <GeoJSONSource id="journey" data={data as GeoJSON.FeatureCollection}>
            <Layer id="journey-ride-edge" type="line" filter={['==', ['get', 'kind'], 'ride']} layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#ffffff', 'line-width': 7 }} />
            <Layer id="journey-ride" type="line" filter={['==', ['get', 'kind'], 'ride']} layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': ['get', 'color'], 'line-width': 4.5 }} />
            {/* What is walked inside a metro station, faint, and its exits */}
            <Layer id="journey-inside" type="line" filter={['==', ['get', 'kind'], 'inside']} layout={{ 'line-cap': 'round' }} paint={{ 'line-color': '#8e8e93', 'line-width': 3, 'line-opacity': 0.4 }} />
            <Layer id="journey-exit" type="circle" minzoom={EXIT_ZOOM} filter={['==', ['get', 'kind'], 'exit']} paint={{ 'circle-radius': 4.5, 'circle-color': '#ffffff', 'circle-stroke-width': 2.5, 'circle-stroke-color': '#1c1c1e' }} />
            <Layer id="journey-via" type="circle" minzoom={12.5} filter={['==', ['get', 'kind'], 'via']} paint={{ 'circle-radius': 2, 'circle-color': '#ffffff' }} />
            <Layer id="journey-end" type="circle" filter={['==', ['get', 'kind'], 'end']} paint={{ 'circle-radius': 5.5, 'circle-color': ['get', 'color'], 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff' }} />
          </GeoJSONSource>
          <GeoJSONSource id="journey-stops" data={stopData} onPress={big ? tapStop : undefined}>
            <Layer id="journey-stop-dots" type="circle" paint={{ 'circle-radius': ['case', ['get', 'sel'], 7, 5], 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 }} />
          </GeoJSONSource>
          {labels.map((l) => (
            <Marker key={l.key} id={l.key} lngLat={l.at} offset={[l.dx, l.dy]}>
              <View pointerEvents="none" style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, height: 20, paddingLeft: l.ride ? 3 : 4, paddingRight: 4, borderRadius: RADIUS.small, backgroundColor: l.kind === 'exit' ? '#1c1c1e' : '#ffffff' }}>
                {/* (its margins take off the empty edges of its drawing, so its gaps are the text's) */}
                {l.kind === 'walk' && <WalkIcon size={ICON.xs} color="#111111" style={{ marginLeft: -0.26 * ICON.xs, marginRight: -0.21 * ICON.xs }} />}
                {l.ride && (
                  <View style={{ borderRadius: 3, minWidth: 14, alignItems: 'center', paddingHorizontal: SPACE.xs, backgroundColor: hex(l.ride.color, '#666666') }}>
                    <Text allowFontScaling={false} style={{ fontSize: 10, lineHeight: 14, fontWeight: '700', color: hex(rideRoute(l.ride).textColor, '#ffffff') }}>{l.ride.line}</Text>
                  </View>
                )}
                <Text allowFontScaling={false} style={{ ...TYPE.tag, fontWeight: '600', color: l.kind === 'exit' ? '#ffffff' : '#111111' }}>{l.text}</Text>
                {l.live && <LiveIcon size={ICON.xs} color="#111111" />}
              </View>
            </Marker>
          ))}
          <VehicleLayers vehicles={vehicles} selected={picked} full={big && full} onPress={big ? tapVehicle : undefined} />
          <You at={geo.coords} still={!big} />
        </Map>
      )}
      {big ? <Credits top={insets.top + SPACE.m} /> : <Credits still />}
      {big && (
        <RoundButton onPress={onClose!} label={t('map.close')} style={{ position: 'absolute', top: insets.top + 12, right: 12 }} c={c}>
          <CloseIcon size={ICON.m} color={c.label} />
        </RoundButton>
      )}
      {big && (
        <View pointerEvents="box-none" onLayout={(e) => setCardHeight(e.nativeEvent.layout.height)} style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
          {(vehicle || stop) && (
            <MapCard onClose={closeCard} bottom={insets.bottom} action={action}>
              {vehicle ? (
                <VehicleCard key={vehicle.id} v={vehicle} qc={qc} />
              ) : (
                stop && <StopCard stop={stop} qc={qc} />
              )}
            </MapCard>
          )}
        </View>
      )}
    </View>
  )
}
