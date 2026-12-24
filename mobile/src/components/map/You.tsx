import type { Coords } from '@gone/shared/platform'
import { GeoJSONSource, Layer, NativeUserLocation } from '@maplibre/maplibre-react-native'
import { useColors } from '../../theme'

/**
 * Where you are. The system's own mark follows you, but keeps its map drawing without a pause, seen or not: a `still`
 * preview in a page has a plain dot instead.
 */
export default function You({ at, still }: { at: Coords | null; still: boolean }) {
  const { accent } = useColors()
  if (!at) return null
  if (!still) return <NativeUserLocation />
  return (
    <GeoJSONSource id="you" data={{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [at.lon, at.lat] } }}>
      <Layer key="you" id="you" type="circle" paint={{ 'circle-radius': 6, 'circle-color': accent, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }} />
    </GeoJSONSource>
  )
}
