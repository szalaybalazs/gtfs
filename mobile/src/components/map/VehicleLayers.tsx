import { BASEMAP_FONT_BOLD } from '@gone/shared/basemapStyle'
import type { PlacedVehicle } from '@gone/shared/mapData'
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native'
import { memo, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { vehicleFeatures } from '../../lib/mapFeatures'
import { useTween } from '../../lib/useTween'

const GLIDE_MS = 1200
/** Frames of a glide: each one re-uploads every vehicle, so only as many as still look like movement */
const FRAME_MS = 50
const NO_HALO = { type: 'FeatureCollection' as const, features: [] }

/**
 * Vehicles glide to their new positions instead of jumping: the positions in between, per vehicle, while it lasts. Only
 * vehicles that moved a little, near enough to be seen.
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
    if (!moving.length || vehicles.length > 250) {
      setFrame(undefined)
      return
    }
    const start = Date.now()
    const step = () => {
      const k = Math.min(1, (Date.now() - start) / GLIDE_MS)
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
    // The first frame at once, so nothing shows the new position before gliding to it
    step()
    const timer = setInterval(() => step() && clearInterval(timer), FRAME_MS)
    return () => clearInterval(timer)
  }, [vehicles])
  return frame
}

/**
 * A disc in the line's colour with its number and a heading arrow on the rim. One symbol layer holds arrow, white rim and
 * disc, ordered per vehicle, so an overlapping vehicle covers the one under it whole, number included. Zoomed out
 * (`full` false) discs shrink to dots (except the trip's own vehicle) that keep a small arrow: it tells them from stops.
 */
export default memo(function VehicleLayers({
  vehicles,
  selected,
  tripId,
  full,
  onPress,
}: {
  vehicles: PlacedVehicle[]
  selected: string | null
  tripId?: string | null
  full: boolean
  onPress: ComponentProps<typeof GeoJSONSource>['onPress']
}) {
  const glide = useGlide(vehicles)
  const data = useMemo(() => vehicleFeatures(vehicles, selected, glide, tripId), [vehicles, selected, glide, tripId])
  // Nothing selected: the same empty object every frame, so a glide uploads no halo
  const halos = useMemo(() => (selected ? { ...data, features: data.features.filter((f) => f.properties.sel && f.properties.part === 'disc') } : NO_HALO), [data, selected])
  const size = useTween(full ? 1 : 0)
  const halo = useTween(selected ? 1 : 0, 180)
  // 0 a dot, 1 full size; the trip's own vehicle is always full
  const p = ['case', ['get', 'full'], 1, size] as unknown as number
  // Radius with the rim: 7 as a dot, 14 (long numbers 17) full; the disc image is 28 dp across, the rim 2 dp
  const outer = (r: number): unknown => ['+', 7, ['*', p, r - 7]]
  const icon = ['match', ['get', 'part'], 'rim', ['/', ['case', ['get', 'long'], outer(17), outer(14)], 14], 'disc', ['/', ['-', ['case', ['get', 'long'], outer(17), outer(14)], 2], 14], ['*', ['case', ['get', 'long'], 48 / 42, 1], ['+', 0.5, ['*', 0.5, p]]]]
  return (
    <>
      {/* The selected vehicle's halo, from its own small source so selecting redraws nothing else; it shrinks with the disc */}
      <GeoJSONSource id="vehicle-halo" data={halos}>
        <Layer key="vehicle-halo" id="vehicle-halo" type="circle" paint={{ 'circle-radius': ['*', ['+', 10.5, ['*', p, ['case', ['get', 'long'], 13.5, 10.5]]], 0.6 + 0.4 * halo] as unknown as number, 'circle-color': ['get', 'bg'], 'circle-opacity': 0.3 * halo }} />
      </GeoJSONSource>
      <GeoJSONSource id="vehicles" data={data} onPress={onPress}>
        <Layer
          key="vehicles"
          id="vehicles"
          type="symbol"
          layout={{
            'symbol-sort-key': ['get', 'order'],
            'icon-image': ['match', ['get', 'part'], 'arrow', 'vehicle-arrow', 'disc'],
            'icon-size': icon as unknown as number,
            'icon-rotate': ['case', ['==', ['get', 'part'], 'arrow'], ['get', 'bearing'], 0],
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
            'text-field': ['case', ['!=', ['get', 'part'], 'disc'], '', ['has', 'snow'], ['format', ['get', 'label'], {}, ['image', ['get', 'snow']], {}], ['get', 'label']],
            'text-font': [BASEMAP_FONT_BOLD],
            'text-size': ['*', ['case', ['get', 'long'], 9, 11], ['+', 0.6, ['*', 0.4, p]]],
            'text-allow-overlap': true,
            'text-ignore-placement': true,
          }}
          paint={{
            'icon-color': ['case', ['==', ['get', 'part'], 'rim'], '#ffffff', ['get', 'bg']],
            'text-color': ['get', 'fg'],
            'text-opacity': p,
          }}
        />
      </GeoJSONSource>
    </>
  )
})
