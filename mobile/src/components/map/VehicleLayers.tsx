import { BASEMAP_FONT_BOLD } from '@gone/shared/basemapStyle'
import type { PlacedVehicle } from '@gone/shared/mapData'
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import Grown, { type GrownDot } from './Grown'
import { vehicleFeatures } from '../../lib/mapFeatures'
import { SHEET_UP_MS, useLater } from '../../lib/useLater'
import { useTween } from '../../lib/useTween'

export const VEHICLES_TAPPED = ['vehicles']
const GLIDE_MS = 1200
/** Frames of a glide: each one re-uploads every vehicle, so only as many as still look like movement */
const FRAME_MS = 50

type At = [number, number]

/**
 * Vehicles glide to their new positions instead of jumping: the positions in between, per vehicle, while it lasts. Only
 * vehicles that moved a little, near enough to be seen.
 */
function useGlide(vehicles: PlacedVehicle[]) {
  const shown = useRef(new globalThis.Map<string, At>())
  // Those that move now and where they are drawn as they start: from the very first drawing of a new list, or it showed them at their
  // new places for a frame before they set off
  const start = useMemo(() => {
    const from = new globalThis.Map<string, At>()
    if (vehicles.length > 250) return from
    for (const v of vehicles) {
      const f = shown.current.get(v.id)
      if (f && (f[0] !== v.longitude || f[1] !== v.latitude) && Math.abs(f[0] - v.longitude) < 0.03 && Math.abs(f[1] - v.latitude) < 0.02) from.set(v.id, f)
    }
    return from
  }, [vehicles])
  const [frame, setFrame] = useState<{ of: PlacedVehicle[]; at: globalThis.Map<string, At> | undefined } | null>(null)
  useEffect(() => {
    const now = new globalThis.Map(vehicles.map((v) => [v.id, [v.longitude, v.latitude] as At]))
    shown.current = now
    if (!start.size) return
    const moving = vehicles.filter((v) => start.has(v.id))
    // Interrupted by newer data, the next glide starts from where it is drawn now
    for (const [id, f] of start) now.set(id, f)
    const began = Date.now()
    const timer = setInterval(() => {
      const k = Math.min(1, (Date.now() - began) / GLIDE_MS)
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
      const at = new globalThis.Map<string, At>()
      for (const v of moving) {
        const f = start.get(v.id)!
        const p: At = k < 1 ? [f[0] + (v.longitude - f[0]) * e, f[1] + (v.latitude - f[1]) * e] : [v.longitude, v.latitude]
        at.set(v.id, p)
        now.set(v.id, p)
      }
      setFrame({ of: vehicles, at: k < 1 ? at : undefined })
      if (k >= 1) clearInterval(timer)
    }, FRAME_MS)
    return () => clearInterval(timer)
  }, [vehicles, start])
  return frame?.of === vehicles ? frame.at : start.size ? start : undefined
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
}: {
  vehicles: PlacedVehicle[]
  selected: string | null
  tripId?: string | null
  full: boolean
}) {
  const glide = useGlide(vehicles)
  // The chosen one on top of those over it: once the sheet is up, as it sends every vehicle again
  const top = useLater(selected, SHEET_UP_MS)
  const data = useMemo(() => vehicleFeatures(vehicles, top, glide, tripId), [vehicles, top, glide, tripId])
  // The selected vehicle's halo, 0.6 of its size when it starts; around the small disc zoomed out
  const halo = useMemo<GrownDot | null>(() => {
    const f = selected ? data.features.find((x) => x.properties.id === selected && x.properties.part === 'disc') : undefined
    if (!f) return null
    const to = 10.5 + (full || f.properties.full ? (f.properties.long ? 13.5 : 10.5) : 0)
    return { id: String(f.properties.id), at: f.geometry.coordinates, color: String(f.properties.bg), from: to * 0.6, to }
  }, [data, selected, full])
  const size = useTween(full ? 1 : 0)
  // 0 a dot, 1 full size; the trip's own vehicle is always full
  const p = ['case', ['get', 'full'], 1, size] as unknown as number
  // Radius with the rim: 7 as a dot, 14 (long numbers 17) full; the disc image is 28 dp across, the rim 2 dp
  const outer = (r: number): unknown => ['+', 7, ['*', p, r - 7]]
  const icon = ['match', ['get', 'part'], 'rim', ['/', ['case', ['get', 'long'], outer(17), outer(14)], 14], 'disc', ['/', ['-', ['case', ['get', 'long'], outer(17), outer(14)], 2], 14], ['*', ['case', ['get', 'long'], 48 / 42, 1], ['+', 0.5, ['*', 0.5, p]]]]
  return (
    <>
      <Grown id="vehicle-halo" dot={halo} opacity={0.3} />
      <GeoJSONSource id="vehicles" data={data}>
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
