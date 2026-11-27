import { bearing, inCone } from '@gone/shared/aim'
import { distance } from '@gone/shared/geo'
import type { Coords } from '@gone/shared/platform'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { useColors } from '../theme'

const HEIGHT = 240
/** Where you sit, from the top, and how long the cone is drawn, in pixels */
const YOU_Y = 205
const REACH = 190
/** The cone as nested triangles from you: where more overlap (near you) it is stronger, fading away from you */
const BANDS = 9

/**
 * A small plan turned so the way you point is up (web's AimMap, without the basemap): you near the bottom, the cone fading
 * away from you, the range as a ring, the platforms as dots (larger and tinted inside the cone), N on the ring.
 */
export default function AimMap({ here, spots, heading, range, angle }: { here: Coords; spots: (Coords & { stopId: string })[]; heading: number; range: number; angle: number }) {
  const c = useColors()
  const [width, setWidth] = useState(0)
  const cx = width / 2
  const half = (angle / 2) * (Math.PI / 180)
  const scale = REACH / range
  /** Screen position of a bearing and distance from you */
  const at = (deg: number, metres: number) => {
    const a = ((deg - heading) * Math.PI) / 180
    return { x: cx + metres * scale * Math.sin(a), y: YOU_Y - metres * scale * Math.cos(a) }
  }
  const north = at(0, range)
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: HEIGHT, borderRadius: 16, overflow: 'hidden', backgroundColor: c.surface }}>
      {width > 0 && (
        <>
          {/* The range ring */}
          <View
            style={{ position: 'absolute', left: cx - REACH, top: YOU_Y - REACH, width: 2 * REACH, height: 2 * REACH, borderRadius: REACH, borderWidth: 1, borderColor: c.separator }}
          />
          {Array.from({ length: BANDS }, (_, i) => {
            const r = (REACH * (i + 1)) / BANDS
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
          {spots.map((s) => {
            const d = distance(here, s)
            if (d > range * 1.3) return null
            const inside = inCone(here, s, heading, range, angle)
            const p = at(bearing(here, s), d)
            const size = inside ? 10 : 7
            return (
              <View
                key={s.stopId}
                style={{ position: 'absolute', left: p.x - size / 2, top: p.y - size / 2, width: size, height: size, borderRadius: size / 2, backgroundColor: inside ? c.accent : 'rgba(128,128,128,0.5)' }}
              />
            )
          })}
          <Text style={{ position: 'absolute', left: north.x - 8, top: north.y - 9, width: 16, textAlign: 'center', color: c.secondary, fontSize: 12, fontWeight: '700' }}>N</Text>
          {/* You */}
          <View style={{ position: 'absolute', left: cx - 9.5, top: YOU_Y - 9.5, width: 19, height: 19, borderRadius: 9.5, backgroundColor: '#0a84ff', borderWidth: 2.5, borderColor: '#fff' }} />
        </>
      )}
    </View>
  )
}
