import { Camera, GeoJSONSource, Layer, Map, type LngLatBounds } from '@maplibre/maplibre-react-native'
import { useT } from '@gone/shared/i18n'
import { useMemo } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from './Text'
import { useBasemapStyle, useDark } from '../lib/basemap'
import Credits from './map/Credits'
import { RADIUS, SPACE, TYPE, useColors } from '../theme'

const PADDING = { top: 24, right: 24, bottom: 24, left: 24 }

type Stop = { stopId: string; lat: number; lon: number; name?: string | null }

/**
 * A small, non-interactive map of these stops (and optionally a trip's path) on the recoloured basemap; `onPress` opens it full
 * screen (`hint`: a small label in the corner that says so). `current` marks one stop (dark, larger); `vehicle` draws a
 * vehicle's disc.
 */
export default function MiniMap({
  stops,
  path,
  color,
  height = 200,
  onPress,
  hint,
  current,
  vehicle,
}: {
  stops: Stop[]
  path?: [number, number][] | null
  color?: string | null
  height?: number
  onPress?: () => void
  hint?: string
  current?: string | null
  vehicle?: { lat: number; lon: number; color?: string | null } | null
}) {
  const t = useT()
  const c = useColors()
  const dark = useDark()
  const mapStyle = useBasemapStyle()
  const tint = color ?? c.accent
  const pts = stops.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon))
  // Everything shown fits: the stops, the path and the vehicle; a lone stop gets a little area around it
  const bounds = useMemo<LngLatBounds | null>(() => {
    const lons = [...pts.map((s) => s.lon), ...(path ?? []).map((p) => p[0]), ...(vehicle ? [vehicle.lon] : [])]
    const lats = [...pts.map((s) => s.lat), ...(path ?? []).map((p) => p[1]), ...(vehicle ? [vehicle.lat] : [])]
    if (!lons.length) return null
    // One spot (a single stop, or platforms at the same coordinates) gets a little area
    const pad = Math.max(...lons) - Math.min(...lons) < 0.0005 && Math.max(...lats) - Math.min(...lats) < 0.0005 ? 0.002 : 0
    return [Math.min(...lons) - pad, Math.min(...lats) - pad, Math.max(...lons) + pad, Math.max(...lats) + pad]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(pts.map((s) => [s.lon, s.lat])), path, vehicle?.lat, vehicle?.lon])
  const stopData = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: pts.map((s) => ({ type: 'Feature', id: s.stopId, properties: { cur: s.stopId === current }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(pts), current],
  )
  const pathData = useMemo<GeoJSON.Feature | null>(
    () => (path && path.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path } } : null),
    [path],
  )
  const vehicleData = useMemo<GeoJSON.Feature | null>(
    () => (vehicle ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [vehicle.lon, vehicle.lat] } } : null),
    [vehicle?.lat, vehicle?.lon], // eslint-disable-line react-hooks/exhaustive-deps
  )
  return (
    <View style={{ height, borderRadius: RADIUS.card, overflow: 'hidden', backgroundColor: dark ? '#242528' : '#f7f7ef' }}>
      {mapStyle && bounds && (
        <Map
          style={{ flex: 1 }}
          mapStyle={mapStyle}
          logo={false}
          compass={false}
          attribution={false}
          dragPan={false}
          touchZoom={false}
          doubleTapZoom={false}
          doubleTapHoldZoom={false}
          touchRotate={false}
          touchPitch={false}
          // A small map in a scrolling page: a texture view scrolls with it without tearing
          androidView="texture"
        >
          {/* Controlled: refits when the stops or the path arrive later */}
          <Camera bounds={bounds} padding={PADDING} duration={0} />
          {/* Always there: a layer added when the path arrives would cover the stops */}
          <GeoJSONSource id="mini-path" data={pathData ?? { type: 'FeatureCollection', features: [] }}>
            <Layer id="mini-path-casing" type="line" layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': dark && /^#?0{3}(0{3})?$/.test(tint) ? 0 : 1 }} />
            <Layer id="mini-path-line" type="line" layout={{ 'line-join': 'round', 'line-cap': 'round' }} paint={{ 'line-color': tint, 'line-width': 4 }} />
          </GeoJSONSource>
          <GeoJSONSource id="mini-stops" data={stopData}>
            <Layer
              id="mini-stop-dots"
              type="circle"
              paint={{
                'circle-radius': ['case', ['get', 'cur'], 6.5, 4.5],
                'circle-color': ['case', ['get', 'cur'], '#111111', tint],
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 2,
              }}
            />
          </GeoJSONSource>
          {vehicleData && (
            <GeoJSONSource id="mini-vehicle" data={vehicleData}>
              <Layer id="mini-vehicle-disc" type="circle" paint={{ 'circle-radius': 8, 'circle-color': vehicle?.color ?? tint, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 }} />
            </GeoJSONSource>
          )}
        </Map>
      )}
      <Credits still />
      {/* Above the map: the whole card is one button (the map itself takes no gestures) */}
      {onPress && (
        <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t('map.openFullScreen')} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>
          {hint && (
            <View style={{ position: 'absolute', right: 8, bottom: 8, borderRadius: RADIUS.pill, backgroundColor: c.surface, opacity: 0.92, paddingHorizontal: SPACE.m, paddingVertical: SPACE.xs, elevation: 2 }}>
              <Text style={{ color: c.label, ...TYPE.note, fontWeight: '600' }}>{hint}</Text>
            </View>
          )}
        </Pressable>
      )}
    </View>
  )
}
