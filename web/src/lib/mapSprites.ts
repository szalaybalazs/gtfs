import { useEffect, useMemo, useRef, useState } from 'react'
import type { RouteRef } from '@gone/shared/api'
import { hex } from '@gone/shared/geo'
import { BADGES_ZOOM, badgeRows, GROUPS_ZOOM, stopColor, VEHICLES_FULL_ZOOM, VEHICLES_MIN_ZOOM, vehicleLook, type PlacedVehicle } from '@gone/shared/mapData'
import { hasSnow, SNOW_PATH, withoutSnow } from '@gone/shared/snow'
import { useGeoJson, type GlMap, type LngLat } from './glmap'

/**
 * The main map's stops and vehicles, drawn by the map itself on the GPU (as on Android) from small pictures made here. As HTML markers
 * each was several elements, and a layer of its own on iOS, moved every frame: 430 of them made panning lag (owner's iPhone, 2026-12-24).
 * Only what is selected, your own place and a trip's own stops and vehicle are markers.
 */

const RATIO = 3
type Draw = (g: CanvasRenderingContext2D) => void
/** `size`: in CSS px. The canvas stays in memory (`willReadFrequently`): read back from the GPU each picture took some 10 ms */
function picture(w: number, h: number, draw: Draw): ImageData | null {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * RATIO)
  canvas.height = Math.ceil(h * RATIO)
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!g) return null
  g.scale(RATIO, RATIO)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  draw(g)
  return g.getImageData(0, 0, canvas.width, canvas.height)
}
const triangle = (g: CanvasRenderingContext2D, fill: string, tip: number, base: number, half: number) => {
  g.fillStyle = fill
  g.beginPath()
  g.moveTo(0, -tip)
  g.lineTo(half, -base)
  g.lineTo(-half, -base)
  g.fill()
}
const disc = (g: CanvasRenderingContext2D, fill: string, r: number) => {
  g.fillStyle = fill
  g.beginPath()
  g.arc(0, 0, r, 0, 2 * Math.PI)
  g.fill()
}
let snow: Path2D | null = null
/** A line's number, with BKK's snowflake after it, around x */
function label(g: CanvasRenderingContext2D, text: string, flake: boolean, x: number, y: number, em: number) {
  const w = g.measureText(text).width, f = flake ? em * 0.9 + 1 : 0
  g.fillText(text, x - f / 2, y)
  if (!flake) return
  g.save()
  g.translate(x - f / 2 + w / 2 + 1, y - em * 0.45)
  g.scale((em * 0.9) / 24, (em * 0.9) / 24)
  g.fill((snow ??= new Path2D(SNOW_PATH)))
  g.restore()
}

// A picture's name says all that is drawn: `sprite:<kind>|…`, its parts encoded
const PREFIX = 'sprite:'
const name = (kind: string, ...parts: string[]) => PREFIX + [kind, ...parts.map(encodeURIComponent)].join('|')
type Badge = [label: string, bg: string, fg: string, snow: 0 | 1]
const BADGE_FONT = '700 10px system-ui, sans-serif'
const BADGE_H = 14, GAP = 2

/** Sizes as vehicleIcon's and groupIcon's (mapIcons.ts), which draw the same as markers */
function make(id: string): ImageData | null {
  const [kind, ...p] = id.slice(PREFIX.length).split('|').map(decodeURIComponent)
  const centred = (box: number, draw: Draw) => picture(box, box, (g) => (g.translate(box / 2, box / 2), draw(g)))
  // Zoomed out: a dot with a small arrow
  if (kind === 'dot')
    return centred(28, (g) => {
      if (p[1] === '1') (triangle(g, '#ffffff', 12.6, 7.1, 3.9), triangle(g, p[0], 11.3, 7.4, 2.8))
      disc(g, '#ffffff', 7)
      disc(g, p[0], 5)
    })
  if (kind === 'arrow') {
    const more = p[1] === '1' ? 3 : 0
    return centred(54, (g) => (triangle(g, '#ffffff', 23 + more, 13 + more, 7), triangle(g, p[0], 20.5 + more, 13.5 + more, 5)))
  }
  if (kind === 'vehicle') {
    const [bg, fg, text, flake, long] = p, r = long === '1' ? 17 : 14, em = long === '1' ? 9 : 11
    return centred(2 * r + 2, (g) => {
      disc(g, '#ffffff', r)
      disc(g, bg, r - 2)
      g.fillStyle = fg
      g.font = `700 ${em}px system-ui, sans-serif`
      label(g, text, flake === '1', 0, 0.5, em)
    })
  }
  if (kind === 'badges') {
    const rows = JSON.parse(p[0]) as Badge[][]
    const probe = document.createElement('canvas').getContext('2d')!
    probe.font = BADGE_FONT
    const widths = rows.map((row) => row.map(([text, , , flake]) => Math.max(14, probe.measureText(text).width + 8 + (flake ? 10 : 0))))
    const total = widths.map((row) => row.reduce((a, b) => a + b, 0) + GAP * (row.length - 1))
    const w = Math.max(...total) + 2
    return picture(w, rows.length * (BADGE_H + GAP), (g) => {
      g.font = BADGE_FONT
      rows.forEach((row, r) => {
        let x = (w - total[r]) / 2
        row.forEach(([text, bg, fg, flake], i) => {
          g.fillStyle = bg
          g.beginPath()
          g.roundRect(x, r * (BADGE_H + GAP), widths[r][i], BADGE_H, 3)
          g.fill()
          g.fillStyle = fg
          label(g, text, !!flake, x + widths[r][i] / 2, r * (BADGE_H + GAP) + BADGE_H / 2 + 0.5, 10)
          x += widths[r][i] + GAP
        })
      })
    })
  }
  return null
}

/** The pictures are made when the map first asks for them (again after a change of style) */
export function useSprites(map: GlMap | null) {
  useEffect(() => {
    if (!map) return
    const add = ({ id }: { id: string }) => {
      const image = id.startsWith(PREFIX) && !map.hasImage(id) ? make(id) : null
      if (image) map.addImage(id, image, { pixelRatio: RATIO })
    }
    map.on('styleimagemissing', add)
    return () => void map.off('styleimagemissing', add)
  }, [map])
}

const over = { 'icon-allow-overlap': true, 'icon-ignore-placement': true }

// ---- Stops

export const STOP_DOTS = 'stop-dots', STOP_BADGES = 'stop-badges'
export const STOP_LAYERS = [
  {
    id: STOP_DOTS,
    type: 'circle' as const,
    minzoom: GROUPS_ZOOM,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], GROUPS_ZOOM, 3, VEHICLES_FULL_ZOOM, 5.5],
      'circle-color': ['get', 'color'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], GROUPS_ZOOM, 1, VEHICLES_FULL_ZOOM, 2],
    },
  },
  {
    id: STOP_BADGES,
    type: 'symbol' as const,
    minzoom: BADGES_ZOOM - 0.2,
    filter: ['has', 'badges'],
    layout: { ...over, 'icon-image': ['get', 'badges'], 'icon-anchor': 'top', 'icon-offset': [0, 13.5] },
    // They come and go with the zoom, not in one frame
    paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], BADGES_ZOOM - 0.2, 0, BADGES_ZOOM, 1] },
  },
] as never[]
/** `badges`: only close up, where few are in view */
export function stopFeature(s: { id: string; kind: 'group' | 'stop'; lat: number; lon: number; routes: RouteRef[] }, badges: boolean): GeoJSON.Feature {
  const { rows, more } = badges ? badgeRows(s.routes) : { rows: [], more: false }
  const drawn = rows.map((r) => r.map((x): Badge => [withoutSnow(x.shortName ?? ''), hex(x.color, '#000000'), hex(x.textColor, '#ffffff'), hasSnow(x.shortName) ? 1 : 0]))
  if (more && drawn.length) drawn[drawn.length - 1].push(['…', '#6b7280', '#ffffff', 0])
  return {
    type: 'Feature',
    properties: { id: s.id, kind: s.kind, color: stopColor(s.routes), ...(drawn.length ? { badges: name('badges', JSON.stringify(drawn)) } : {}) },
    geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
  }
}

// ---- Vehicles

export const VEHICLE_DOTS = 'vehicle-dots', VEHICLES = 'vehicles'
const Z = VEHICLES_FULL_ZOOM
const VEHICLE_LAYERS = [
  {
    id: VEHICLE_DOTS,
    type: 'symbol' as const,
    minzoom: VEHICLES_MIN_ZOOM,
    maxzoom: Z + 0.12,
    filter: ['has', 'dot'],
    layout: { ...over, 'icon-image': ['get', 'dot'], 'icon-rotate': ['get', 'bearing'], 'icon-rotation-alignment': 'map' },
    paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], Z, 1, Z + 0.12, 0] },
  },
  {
    // Two pictures each, the arrow and the disc on it, in one order: an overlapping vehicle covers the one under it whole
    id: VEHICLES,
    type: 'symbol' as const,
    minzoom: Z - 0.12,
    layout: {
      ...over,
      'symbol-sort-key': ['get', 'order'],
      'icon-image': ['get', 'near'],
      'icon-rotate': ['case', ['has', 'dot'], 0, ['get', 'bearing']],
      'icon-rotation-alignment': 'map',
      // The disc grows out of the dot
      'icon-size': ['interpolate', ['linear'], ['zoom'], Z - 0.12, 0.5, Z + 0.12, 1],
    },
    paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], Z - 0.12, 0, Z, 1] },
  },
] as never[]

const GLIDE_MS = 1500, FRAME_MS = 50
/** More than this move at once: they jump, as a glide sends every vehicle to the map again each frame */
const GLIDE_MAX = 400

/** Draws these vehicles and glides them to their new positions */
export function useVehicleLayer(map: GlMap | null, vehicles: PlacedVehicle[]) {
  const at = useRef(new Map<string, LngLat>())
  const [moving, setMoving] = useState<Map<string, LngLat> | null>(null)
  useEffect(() => {
    const from = at.current
    const to = new Map(vehicles.map((v) => [v.id, [v.longitude, v.latitude] as LngLat]))
    at.current = to
    const moved = document.hidden ? [] : [...to].filter(([id, p]) => { const f = from.get(id); return f && (f[0] !== p[0] || f[1] !== p[1]) })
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
  }, [vehicles, map])

  const data = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: vehicles.flatMap((v, i): GeoJSON.Feature[] => {
        const { bg, fg, label, snow, long } = vehicleLook(v.trip?.route), arrow = v.bearing != null
        const geometry: GeoJSON.Point = { type: 'Point', coordinates: moving?.get(v.id) ?? [v.longitude, v.latitude] }
        const props = { id: v.id, bearing: v.bearing ?? 0 }
        return [
          ...(arrow ? [{ type: 'Feature' as const, properties: { ...props, order: 2 * i, near: name('arrow', bg, long ? '1' : '0') }, geometry }] : []),
          { type: 'Feature', properties: { ...props, order: 2 * i + 1, near: name('vehicle', bg, fg, label, snow ? '1' : '0', long ? '1' : '0'), dot: name('dot', bg, arrow ? '1' : '0') }, geometry },
        ]
      }),
    }),
    [vehicles, moving],
  )
  useGeoJson(map, 'map-vehicles', data, VEHICLE_LAYERS)
}
