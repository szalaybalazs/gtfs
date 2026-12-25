import type { MapRef } from '@maplibre/maplibre-react-native'
import { useRef, type ReactNode, type RefObject } from 'react'
import { View, type GestureResponderEvent } from 'react-native'

/** Half a finger: what is this near counts as touched (the library's own box) */
const REACH = 22
/** Moved further, or held longer, it was no tap */
const SLOP = 10
const HOLD_MS = 400
/** A second touch this soon and near is a double tap's: it zooms */
const DOUBLE_MS = 300

/**
 * Taps on a map that fills its window, told as the finger lifts: MapLibre's own `onPress` first waits out a possible double tap, a
 * third of a second each time. `layers`: what can be tapped (those not on the map now are left out by it). `onTap` gets the topmost
 * feature there, null for the empty map.
 */
export default function MapTaps({ map, layers, onTap, children }: { map: RefObject<MapRef | null>; layers: string[] | null; onTap: (feature: GeoJSON.Feature | null) => void; children: ReactNode }) {
  const down = useRef<{ x: number; y: number; at: number } | null>(null)
  const last = useRef({ x: 0, y: 0, at: 0 })
  if (!layers) return children
  const far = (e: GestureResponderEvent, p: { x: number; y: number }, by: number) => Math.hypot(e.nativeEvent.pageX - p.x, e.nativeEvent.pageY - p.y) > by
  return (
    <View
      style={{ flex: 1 }}
      onTouchStart={(e) => {
        const { pageX: x, pageY: y, timestamp: at, touches } = e.nativeEvent
        const second = at - last.current.at < DOUBLE_MS && !far(e, last.current, 2 * REACH)
        down.current = touches.length > 1 || second ? null : { x, y, at }
      }}
      onTouchMove={(e) => {
        if (down.current && far(e, down.current, SLOP)) down.current = null
      }}
      onTouchCancel={() => (down.current = null)}
      onTouchEnd={(e) => {
        const d = down.current
        down.current = null
        if (!d || e.nativeEvent.timestamp - d.at > HOLD_MS) return
        last.current = { x: d.x, y: d.y, at: e.nativeEvent.timestamp }
        const at = (by: number) => map.current!.queryRenderedFeatures([[d.x - by, d.y - by], [d.x + by, d.y + by]], { layers })
        // Right under the finger first: among several close together, the one touched, not the topmost near it
        if (map.current)
          void at(2)
            .then((found) => (found.length ? found : at(REACH)))
            .then((found) => onTap(found[0] ?? null))
            .catch(() => {})
      }}
    >
      {children}
    </View>
  )
}
