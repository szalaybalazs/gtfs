import type { Coords } from '@gone/shared/platform'
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native'
import * as Location from 'expo-location'
import { useEffect, useState } from 'react'
import { useColors } from '../../theme'

/** As the system's own mark */
const BLUE = '#4a90e2'

/** Where you are now, told as you move while the map is in sight (`on`) */
function useFollowed(at: Coords | null, on: boolean) {
  const [now, setNow] = useState<Coords | null>(null)
  const known = !!at
  useEffect(() => {
    if (!on || !known) return
    let live = true
    let sub: Location.LocationSubscription | undefined
    Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 2_000, distanceInterval: 4 }, (p) => live && setNow({ lat: p.coords.latitude, lon: p.coords.longitude })).then(
      (s) => (live ? (sub = s) : s.remove()),
      () => {},
    )
    return () => {
      live = false
      sub?.remove()
    }
  }, [on, known])
  // (asked anew, from the button: that one)
  useEffect(() => setNow(null), [at])
  return now ?? at
}

/**
 * Where you are. Our own dot, drawn again only when you move: MapLibre's (`NativeUserLocation`) pulses without a pause, which took over
 * half of a weak phone's every frame. `still`: a preview's; `hidden`: the map is out of
 * sight. Neither follows.
 */
export default function You({ at, still, hidden = false }: { at: Coords | null; still: boolean; hidden?: boolean }) {
  const { accent } = useColors()
  const here = useFollowed(at, !still && !hidden)
  if (!here) return null
  return (
    <GeoJSONSource id="you" data={{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [here.lon, here.lat] } }}>
      <Layer key="you-edge" id="you-edge" type="circle" paint={{ 'circle-radius': 12, 'circle-color': '#000000', 'circle-opacity': 0.18, 'circle-blur': 0.5 }} />
      <Layer key="you" id="you" type="circle" paint={{ 'circle-radius': 7, 'circle-color': still ? accent : BLUE, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 }} />
    </GeoJSONSource>
  )
}
