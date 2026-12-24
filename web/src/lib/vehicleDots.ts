import { useEffect, useMemo, useRef, useState } from 'react'
import { VEHICLES_MIN_ZOOM, vehicleLook, type PlacedVehicle } from '@gone/shared/mapData'
import { useGeoJson, type GlMap, type LngLat } from './glmap'

/**
 * Zoomed out, vehicles are dots drawn by the map itself, one picture each (arrow, white rim and disc in the line's colour), as on
 * Android. Hundreds are in view there: as HTML markers each was several elements, and a layer of its own on iOS, moved every frame,
 * which made panning lag (owner's iPhone, 2026-12-24).
 */
export const VEHICLE_DOTS = 'vehicle-dots'
const LAYERS = [
  {
    id: VEHICLE_DOTS,
    type: 'symbol' as const,
    minzoom: VEHICLES_MIN_ZOOM,
    layout: {
      'icon-image': ['get', 'image'],
      'icon-rotate': ['get', 'bearing'],
      'icon-rotation-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  },
] as never[]

const PREFIX = 'vehicle-dot:'
const BOX = 28, RATIO = 3
/** `vehicle-dot:#009ee3:1`: the colour, and whether it has a heading arrow (pointing up). Sizes as vehicleIcon's (mapIcons.ts) shrunk to a dot */
function draw(id: string): ImageData | null {
  const [color, arrow] = id.slice(PREFIX.length).split(':')
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = BOX * RATIO
  const g = canvas.getContext('2d')
  if (!g) return null
  g.scale(RATIO, RATIO)
  g.translate(BOX / 2, BOX / 2)
  const triangle = (fill: string, tip: number, base: number, half: number) => {
    g.fillStyle = fill
    g.beginPath()
    g.moveTo(0, -tip)
    g.lineTo(half, -base)
    g.lineTo(-half, -base)
    g.fill()
  }
  if (arrow === '1') {
    triangle('#ffffff', 12.6, 7.1, 3.9)
    triangle(color, 11.3, 7.4, 2.8)
  }
  const disc = (fill: string, r: number) => {
    g.fillStyle = fill
    g.beginPath()
    g.arc(0, 0, r, 0, 2 * Math.PI)
    g.fill()
  }
  disc('#ffffff', 7)
  disc(color, 5)
  return g.getImageData(0, 0, canvas.width, canvas.height)
}

const GLIDE_MS = 1500, FRAME_MS = 50
/** More than this move at once: they jump, as a glide sends every vehicle to the map again each frame */
const GLIDE_MAX = 400

/** `on`: the map is zoomed out to the dots. They stay a moment longer than that, while the markers that replace them fade in. */
export function useVehicleDots(map: GlMap | null, vehicles: PlacedVehicle[], on: boolean) {
  const [shown, setShown] = useState(on)
  useEffect(() => {
    if (on) return setShown(true)
    const timer = setTimeout(() => setShown(false), 250)
    return () => clearTimeout(timer)
  }, [on])

  // The pictures are made when the map first asks for them (again after a change of style)
  useEffect(() => {
    if (!map) return
    const make = ({ id }: { id: string }) => {
      const image = id.startsWith(PREFIX) && !map.hasImage(id) ? draw(id) : null
      if (image) map.addImage(id, image, { pixelRatio: RATIO })
    }
    map.on('styleimagemissing', make)
    return () => void map.off('styleimagemissing', make)
  }, [map])

  // Gliding to new positions, as the markers do
  const at = useRef(new Map<string, LngLat>())
  const [moving, setMoving] = useState<Map<string, LngLat> | null>(null)
  useEffect(() => {
    const from = at.current
    const to = new Map(vehicles.map((v) => [v.id, [v.longitude, v.latitude] as LngLat]))
    at.current = to
    const moved = shown && !document.hidden ? [...to].filter(([id, p]) => { const f = from.get(id); return f && (f[0] !== p[0] || f[1] !== p[1]) }) : []
    setMoving(null)
    if (!moved.length || moved.length > GLIDE_MAX) return
    const now = new Map(to)
    at.current = now
    const start = performance.now()
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / GLIDE_MS), e = 1 - (1 - t) ** 3
      // Not while the map itself moves: that is when every frame counts
      if (t < 1 && map?.isMoving()) return
      const m = new Map<string, LngLat>()
      for (const [id, p] of moved) {
        const f = from.get(id)!
        const q: LngLat = [f[0] + (p[0] - f[0]) * e, f[1] + (p[1] - f[1]) * e]
        m.set(id, q)
        now.set(id, q)
      }
      setMoving(t < 1 ? m : null)
      if (t >= 1) clearInterval(timer)
    }
    const timer = setInterval(step, FRAME_MS)
    step()
    return () => clearInterval(timer)
  }, [vehicles, shown, map])

  const data = useMemo<GeoJSON.FeatureCollection | null>(
    () =>
      shown
        ? {
            type: 'FeatureCollection',
            features: vehicles.map((v) => ({
              type: 'Feature',
              properties: { id: v.id, image: `${PREFIX}${vehicleLook(v.trip?.route).bg}:${v.bearing != null ? 1 : 0}`, bearing: v.bearing ?? 0 },
              geometry: { type: 'Point', coordinates: moving?.get(v.id) ?? [v.longitude, v.latitude] },
            })),
          }
        : null,
    [shown, vehicles, moving],
  )
  useGeoJson(map, VEHICLE_DOTS, data, LAYERS)
}
