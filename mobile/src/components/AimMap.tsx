import { inCone } from '@gone/shared/aim'
import { distance } from '@gone/shared/geo'
import type { Coords } from '@gone/shared/platform'
import { Camera, GeoJSONSource, Layer, Map } from '@maplibre/maplibre-react-native'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { useBasemapStyle, useDark } from '../lib/basemap'
import { RADIUS, useColors } from '../theme'

const HEIGHT = 240
/** Where you sit, from the top: three quarters down (as iOS) */
const YOU_Y = 180
/** The cone as nested triangles from you: where more overlap (near you) it is stronger, fading away from you */
const BANDS = 9
/** Metres per point at zoom 0 on the equator (512 px tiles) */
const MPP0 = 78_271.517

/**
 * A small map turned so the way you point is up (web's and iOS's AimMap): you near the bottom, the cone fading away from
 * you, the platforms as dots (larger and tinted inside the cone). The cone never turns on screen; the map does.
 */
export default function AimMap({ here, spots, heading, range, angle }: { here: Coords; spots: (Coords & { stopId: string })[]; heading: number; range: number; angle: number }) {
  const c = useColors()
  const dark = useDark()
  const mapStyle = useBasemapStyle()
  const [width, setWidth] = useState(0)
  const cx = width / 2
  const half = (angle / 2) * (Math.PI / 180)
  // The longest cone that fits: below the top edge, and its full width within the map's
  const reach = Math.min(YOU_Y * 0.92, (cx * 0.95) / Math.sin(half))
  // The zoom at which `range` metres are `reach` points long
  const zoom = Math.log2((MPP0 * Math.cos((here.lat * Math.PI) / 180) * reach) / range)
  const data = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: spots
        .filter((s) => distance(here, s) <= range * 1.3)
        .map((s) => ({
          type: 'Feature',
          properties: { inside: distance(here, s) <= range && inCone(here, s, heading, range, angle) },
          geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        })),
    }),
    [spots, here, heading, range, angle],
  )
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: HEIGHT, borderRadius: RADIUS.card, overflow: 'hidden', backgroundColor: dark ? '#232326' : '#f4f2ed' }}>
      {width > 0 && (
        <>
          {/* Twice as tall as down to you, so its centre (you) sits there; the rest is clipped */}
          {mapStyle && (
            <Map
              style={{ position: 'absolute', left: 0, right: 0, top: 0, height: YOU_Y * 2 }}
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
              androidView="texture"
            >
              <Camera center={[here.lon, here.lat]} zoom={zoom} bearing={heading} duration={150} easing="linear" />
              <GeoJSONSource id="aim-stops" data={data}>
                <Layer
                  id="aim-stop-dots"
                  type="circle"
                  paint={{ 'circle-radius': ['case', ['get', 'inside'], 5, 3.5], 'circle-color': ['case', ['get', 'inside'], c.accent, '#808080'], 'circle-opacity': ['case', ['get', 'inside'], 1, 0.6] }}
                />
              </GeoJSONSource>
            </Map>
          )}
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>
            {Array.from({ length: BANDS }, (_, i) => {
              const r = (reach * (i + 1)) / BANDS
              const h = r * Math.cos(half)
              const w = r * Math.sin(half)
              return (
                <View
                  key={i}
                  style={{
                    position: 'absolute',
                    left: cx - w,
                    top: YOU_Y - h,
                    width: 0,
                    height: 0,
                    borderLeftWidth: w,
                    borderRightWidth: w,
                    borderTopWidth: h,
                    borderLeftColor: 'transparent',
                    borderRightColor: 'transparent',
                    borderTopColor: c.accent,
                    opacity: 0.07,
                  }}
                />
              )
            })}
            {/* You */}
            <View style={{ position: 'absolute', left: cx - 8, top: YOU_Y - 8, width: 16, height: 16, borderRadius: 8, backgroundColor: '#0a84ff', borderWidth: 2.5, borderColor: '#fff' }} />
          </View>
        </>
      )}
    </View>
  )
}
