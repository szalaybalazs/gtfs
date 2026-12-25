import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native'
import { memo, useRef } from 'react'

export type GrownDot = { id: string; at: [number, number]; color: string; from: number; to: number }
const NONE: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

/**
 * The mark of what is selected (a stop's dot grown, a vehicle's halo), eased by the map itself: a layer's plain values change over
 * `transition` on its own thread, so it runs smoothly while the page behind the tap is being made (values set frame by frame from here
 * stood still meanwhile). Two layers take turns: the last one shrinks away as the next one grows.
 */
export default memo(function Grown({ id, dot, opacity = 1, stroke = 0 }: { id: string; dot: GrownDot | null; opacity?: number; stroke?: number }) {
  const slots = useRef<{ dots: [GrownDot | null, GrownDot | null]; on: 0 | 1 }>({ dots: [null, null], on: 0 })
  const s = slots.current
  if (dot) {
    if (s.dots[s.on]?.id !== dot.id) s.on = s.on ? 0 : 1
    s.dots[s.on] = dot
  }
  return ([0, 1] as const).map((i) => <Slot key={i} id={`${id}-${i}`} dot={s.dots[i]} on={!!dot && s.on === i} opacity={opacity} stroke={stroke} />)
})

const EASE = { duration: 180, delay: 0 }

function Slot({ id, dot, on, opacity, stroke }: { id: string; dot: GrownDot | null; on: boolean; opacity: number; stroke: number }) {
  return (
    <GeoJSONSource id={id} data={dot ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: dot.at } } : NONE}>
      <Layer
        key={id}
        id={id}
        type="circle"
        paint={{
          'circle-radius': dot ? (on ? dot.to : dot.from) : 0,
          'circle-radius-transition': EASE,
          'circle-color': dot?.color ?? '#000000',
          'circle-color-transition': { duration: 0, delay: 0 },
          'circle-opacity': on ? opacity : 0,
          'circle-opacity-transition': EASE,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': stroke,
          'circle-stroke-opacity': on && stroke ? 1 : 0,
          'circle-stroke-opacity-transition': EASE,
        }}
      />
    </GeoJSONSource>
  )
}
