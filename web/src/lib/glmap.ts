import maplibregl, { type GeoJSONSourceSpecification, type LayerSpecification, type LngLatBoundsLike, type Map as GlMap } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useBasemapStyle } from './basemap'

/**
 * Native MapLibre maps. Everything we draw (lines, outlines, stops, vehicles)
 * lives inside MapLibre itself, so it moves with the map in the same frame
 * when panning and pinching (the old Leaflet overlays lagged behind).
 */
export type { GlMap }
export type LngLat = [number, number] // [lon, lat]

type Options = {
  center?: LngLat
  zoom?: number
  bounds?: LngLatBoundsLike
  padding?: number | { top: number; right: number; bottom: number; left: number }
  interactive?: boolean
}

/** OpenStreetMap's and OpenMapTiles' licences ask to be named in sight, with a link; OpenFreeMap gives the tiles */
const CREDITS = [
  ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
  ['© OpenMapTiles', 'https://www.openmaptiles.org/'],
  ['OpenFreeMap', 'https://openfreemap.org'],
] as const
/** Who made the map: always there, as small words on it (Apple Maps' "Legal"; owner, 2026-12-24); a tap shows the links */
function credits(m: GlMap, interactive: boolean) {
  const box = document.createElement('div')
  box.className = 'map-credits'
  const words = document.createElement(interactive ? 'button' : 'span')
  words.textContent = '© OpenStreetMap · OpenMapTiles'
  box.append(words)
  if (interactive) {
    const list = document.createElement('div')
    list.hidden = true
    for (const [text, url] of CREDITS) {
      const a = document.createElement('a')
      Object.assign(a, { href: url, target: '_blank', rel: 'noreferrer', textContent: text })
      list.append(a)
    }
    words.setAttribute('aria-expanded', 'false')
    const show = (on: boolean) => {
      list.hidden = !on
      words.setAttribute('aria-expanded', String(on))
    }
    words.addEventListener('click', () => show(!!list.hidden))
    m.on('movestart', () => show(false))
    m.on('click', () => show(false))
    box.prepend(list)
  }
  m.getContainer().append(box)
}

/** Creates the map once the style has loaded; follows light/dark by swapping the style. */
export function useGlMap(container: RefObject<HTMLDivElement | null>, { center, zoom, bounds, padding = 24, interactive = true }: Options) {
  const style = useBasemapStyle()
  const [map, setMap] = useState<GlMap | null>(null)
  const ref = useRef<GlMap | null>(null)
  const applied = useRef<unknown>(null)

  useEffect(() => {
    if (!style || !container.current || applied.current === style) return
    applied.current = style
    if (ref.current) {
      // Theme changed: new colours, same view. Our sources/layers re-add on 'style.load'.
      // diff: false so 'style.load' fires and our sources/layers get re-added (the diff path drops them silently)
      ref.current.setStyle(style, { diff: false })
      return
    }
    const m = new maplibregl.Map({
      container: container.current,
      style,
      center: center ?? [19.0402, 47.4979],
      zoom: zoom ?? 13,
      bounds,
      fitBoundsOptions: { padding, maxZoom: 16 },
      interactive,
      // Our own, bottom left (`credits`): the map's buttons sit bottom right
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      // Crisp on phones without rendering more than needed
      pixelRatio: Math.min(window.devicePixelRatio, 2),
    })
    m.touchZoomRotate.disableRotation()
    credits(m, interactive)
    ref.current = m
    if (import.meta.env.DEV) (window as unknown as { __map?: GlMap }).__map = m
    m.on('load', () => {
      setMap(m)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style])

  useEffect(
    () => () => {
      ref.current?.remove()
      ref.current = null
      applied.current = null
    },
    [],
  )
  return map
}

/** A tapped marker that the bottom card (MapCard, beside the map) covers: the map slides up until it is in the middle of what stays in view (as iOS). Call once the card is there: it may still grow as its content comes, and is followed for a moment. */
export function clearCard(map: GlMap, at: LngLat) {
  const card = map.getContainer().parentElement?.parentElement?.querySelector<HTMLElement>('[data-map-card]')
  if (!card) return
  const clear = () => {
    const p = map.project(at), free = card.offsetTop
    if (p.y > free - 48 && p.x > card.offsetLeft - 24 && p.x < card.offsetLeft + card.offsetWidth + 24) map.panBy([0, p.y - free / 2], { duration: 300 })
  }
  const grown = new ResizeObserver(clear)
  grown.observe(card)
  const stop = () => {
    clearTimeout(end)
    grown.disconnect()
    map.off('dragstart', stop)
  }
  const end = setTimeout(stop, 1500)
  map.on('dragstart', stop)
}

/** A GeoJSON source with its layers, kept up to date and re-added after a style swap. */
export function useGeoJson(map: GlMap | null, id: string, data: GeoJSON.GeoJSON | null, layers: Omit<LayerSpecification, 'source'>[], before?: string) {
  const latest = useRef({ data, layers })
  latest.current = { data, layers }

  useEffect(() => {
    if (!map) return
    const add = () => {
      const { data, layers } = latest.current
      const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
      const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined
      if (source) source.setData(data ?? empty)
      else map.addSource(id, { type: 'geojson', data: data ?? empty } as GeoJSONSourceSpecification)
      for (const l of layers) if (!map.getLayer(l.id)) map.addLayer({ ...l, source: id } as LayerSpecification, before && map.getLayer(before) ? before : undefined)
    }
    add()
    map.on('style.load', add)
    return () => {
      map.off('style.load', add)
      if (!map.getStyle()) return
      for (const l of latest.current.layers) if (map.getLayer(l.id)) map.removeLayer(l.id)
      if (map.getSource(id)) map.removeSource(id)
    }
  }, [map, id, before])

  useEffect(() => {
    if (!map) return
    const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined
    source?.setData(data ?? { type: 'FeatureCollection', features: [] })
  }, [map, id, data])
}

export type HtmlMarker = {
  key: string
  at: LngLat
  html: string
  /** Box size and the point inside it that sits on the coordinate (like Leaflet's iconSize/iconAnchor). */
  size?: [number, number]
  anchor?: [number, number]
  z?: number
  onClick?: () => void
  /** When the position changes, glide there along whichever of these paths ([lon, lat]) it's on, instead of jumping (vehicles) */
  paths?: LngLat[][] | null
  /** Glide to new positions at all (straight line if there's no path) */
  animate?: boolean
  /** Where a new marker starts from, gliding to `at` (stops branching out of their group) */
  from?: LngLat
  glideMs?: number
  /** Selected: grows a little with a short spring (CSS transition on the existing element, so the marker isn't rebuilt) */
  selected?: boolean
  /** A stop's line badges: shown or hidden in place (fade and scale), so zooming doesn't swap them in one frame */
  badges?: boolean
  /** Appear at once, not fading in from nothing (a vehicle taking over from its dot on the vehicle layer) */
  instant?: boolean
}

const GLIDE_MS = 1500
const FADE_MS = 220

/** Distance along `path` of the point on it nearest to `p`, plus how far off the path `p` is (in degrees-ish, lat-scaled). */
function project(path: LngLat[], p: LngLat) {
  const k = Math.cos((p[1] * Math.PI) / 180)
  let best = { along: 0, off: Infinity }
  let acc = 0
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i]
    const dx = (bx - ax) * k, dy = by - ay
    const len2 = dx * dx + dy * dy
    const tt = len2 ? Math.max(0, Math.min(1, (((p[0] - ax) * k) * dx + (p[1] - ay) * dy) / len2)) : 0
    const off = Math.hypot((ax + (bx - ax) * tt - p[0]) * k, ay + (by - ay) * tt - p[1])
    const seg = Math.sqrt(len2)
    if (off < best.off) best = { along: acc + seg * tt, off }
    acc += seg
  }
  return best
}

/** The point at distance `d` along `path` (same units as project) */
function pointAt(path: LngLat[], d: number): LngLat {
  const k = Math.cos((path[0][1] * Math.PI) / 180)
  let acc = 0
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i]
    const seg = Math.hypot((bx - ax) * k, by - ay)
    if (acc + seg >= d) {
      const tt = seg ? (d - acc) / seg : 0
      return [ax + (bx - ax) * tt, ay + (by - ay) * tt]
    }
    acc += seg
  }
  return path[path.length - 1]
}

/**
 * A function of t in [0, 1] giving the in-between position from `from` to `to`:
 * along the path when both lie on it and `to` is ahead (≤ ~3 km), otherwise a straight line.
 */
function glide(from: LngLat, to: LngLat, paths?: LngLat[][] | null): (t: number) => LngLat {
  for (const path of paths ?? []) {
    if (path.length < 2) continue
    const a = project(path, from), b = project(path, to)
    const near = 0.0008 // ~80 m off the path still counts as on it
    if (a.off < near && b.off < near && b.along >= a.along && b.along - a.along < 0.03) {
      return (t) => pointAt(path, a.along + (b.along - a.along) * t)
    }
  }
  return (t) => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
}

/** Taps on markers shouldn't also count as taps on the empty map. */
let lastMarkerTap = 0
export const tappedMarker = () => Date.now() - lastMarkerTap < 300

/** HTML markers, diffed by key so panning doesn't rebuild them. */
export function useMarkers(map: GlMap | null, items: HtmlMarker[]) {
  const store = useRef(new Map<string, { marker: maplibregl.Marker; el: HTMLDivElement; inner: HTMLDivElement; html: string; item: HtmlMarker; at: LngLat; anim?: number; leaving?: number }>())

  useEffect(() => {
    if (!map) return
    const seen = new Set<string>()
    for (const item of items) {
      seen.add(item.key)
      let entry = store.current.get(item.key)
      const isNew = !entry
      if (!entry) {
        const el = document.createElement('div')
        el.style.cssText = 'width:0;height:0;overflow:visible;cursor:pointer'
        const inner = document.createElement('div')
        inner.style.position = 'absolute'
        // Fade and grow in from the pin point; reversed on removal
        inner.style.cssText += `;opacity:${item.instant ? 1 : 0};scale:${item.instant ? 1 : 0.6};transition:opacity ${FADE_MS}ms,scale ${FADE_MS}ms,transform 200ms cubic-bezier(.34,1.56,.64,1);transform-origin:0 0`
        el.appendChild(inner)
        if (!item.instant) requestAnimationFrame(() => requestAnimationFrame(() => ((inner.style.opacity = '1'), (inner.style.scale = '1'))))
        const marker = new maplibregl.Marker({ element: el, anchor: 'top-left' }).setLngLat(item.from ?? item.at).addTo(map)
        entry = { marker, el, inner, html: '', item, at: item.from ?? item.at }
        const e = entry
        el.addEventListener('click', (ev) => {
          ev.stopPropagation()
          lastMarkerTap = Date.now()
          e.item.onClick?.()
        })
        store.current.set(item.key, entry)
      }
      if (entry.leaving) {
        // Came back while fading out
        clearTimeout(entry.leaving)
        entry.leaving = undefined
        entry.el.style.pointerEvents = ''
        entry.inner.querySelectorAll<HTMLElement>('[data-disc]').forEach((d) => (d.style.pointerEvents = 'auto'))
        entry.inner.style.opacity = '1'
        entry.inner.style.scale = '1'
      }
      entry.item = item
      const moved = entry.at[0] !== item.at[0] || entry.at[1] !== item.at[1]
      if (moved && item.animate && !document.hidden) {
        // Glide from where it is now (mid-glide included) to the new spot
        if (entry.anim) cancelAnimationFrame(entry.anim)
        const current = entry.marker.getLngLat()
        const at = glide([current.lng, current.lat], item.at, item.paths)
        const start = performance.now()
        const e = entry
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / (item.glideMs ?? GLIDE_MS))
          e.marker.setLngLat(at(1 - (1 - t) ** 3))
          e.anim = t < 1 ? requestAnimationFrame(step) : undefined
        }
        entry.anim = requestAnimationFrame(step)
      } else if (moved || !item.animate) {
        if (entry.anim) cancelAnimationFrame(entry.anim)
        entry.marker.setLngLat(item.at)
      }
      entry.at = item.at
      if (entry.html !== item.html) {
        entry.inner.innerHTML = item.html
        entry.html = item.html
        // A vehicle takes taps on its disc only (see vehicleIcon): its marker box must not catch them
        entry.inner.style.pointerEvents = entry.inner.querySelector('[data-disc]') ? 'none' : ''
      }
      const [w, h] = item.size ?? [0, 0]
      const [ax, ay] = item.anchor ?? [w / 2, h / 2]
      entry.inner.style.left = `${-ax}px`
      entry.inner.style.top = `${-ay}px`
      // Grow around the pin point; `scale` is the fade, `transform` the selection, so they don't fight
      entry.inner.style.transformOrigin = `${ax}px ${ay}px`
      // A stop scales only its dot (so its labels stay); a vehicle lifts slightly and grows its halo behind it.
      // Both change in place (not rebuilt), so the transition runs. A marker that appears already selected (a vehicle taking over from
      // its dot on the vehicle layer) first shows unselected and then grows, so the selection is animated too.
      const dot = entry.inner.querySelector<HTMLElement>('[data-dot]')
      const halo = entry.inner.querySelector<HTMLElement>('[data-halo]')
      const selectNow = (on: boolean) => {
        if (dot) dot.style.transform = on ? 'scale(1.3)' : 'scale(1)'
        else entry!.inner.style.transform = on ? 'scale(1.15)' : 'scale(1)'
        if (halo) {
          halo.style.transform = on ? 'scale(1)' : 'scale(0.6)'
          halo.style.opacity = on ? '0.25' : '0'
        }
      }
      if (dot) entry.inner.style.transform = 'scale(1)'
      const deferSelect = isNew && item.instant && item.selected
      selectNow(deferSelect ? false : !!item.selected)
      if (deferSelect) {
        const e = entry
        requestAnimationFrame(() => requestAnimationFrame(() => e.item.selected && selectNow(true)))
      }
      const badges = entry.inner.querySelector<HTMLElement>('[data-badges]')
      if (badges) {
        badges.style.opacity = item.badges ? '1' : '0'
        badges.style.transform = `translateX(-50%) scale(${item.badges ? 1 : 0.6})`
      }
      // A vehicle's size, outline and number follow the live zoom through the map's --vd, --vb, --vl, set per zoom frame in TransitMap
      if (w) entry.inner.style.width = `${w}px`
      if (h) entry.inner.style.height = `${h}px`
      entry.el.style.zIndex = String(item.z ?? 0)
    }
    for (const [key, entry] of store.current) {
      if (!seen.has(key) && !entry.leaving) {
        if (entry.anim) cancelAnimationFrame(entry.anim)
        entry.el.style.pointerEvents = 'none'
        entry.inner.querySelectorAll<HTMLElement>('[data-disc]').forEach((d) => (d.style.pointerEvents = 'none'))
        entry.inner.style.opacity = '0'
        entry.inner.style.scale = '.6'
        entry.leaving = window.setTimeout(() => {
          entry.marker.remove()
          store.current.delete(key)
        }, FADE_MS)
      }
    }
  }, [map, items])

  useEffect(
    () => () => {
      for (const e of store.current.values()) e.marker.remove()
      store.current.clear()
    },
    [],
  )
}

// Vehicle zoom thresholds live with the rest of the map's data logic
export { VEHICLES_FULL_ZOOM, VEHICLES_MIN_ZOOM } from '@gone/shared/mapData'
