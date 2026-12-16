import type { CameraRef, MapRef } from '@maplibre/maplibre-react-native'
import { useEffect, useRef, type RefObject } from 'react'

/** How long after the tap a card that opens or grows may still move the map */
const FOR_MS = 1500

/**
 * A stop or vehicle tapped where the card opens slides up into view (as iOS). Returns what to call with the tapped point.
 * `selection` and `cardHeight`: what is open now; the card may grow as its content comes.
 */
export function useClearCard(map: RefObject<MapRef | null>, camera: RefObject<CameraRef | null>, size: RefObject<{ width: number; height: number }>, selection: string | null, cardHeight: number) {
  const tapped = useRef<{ at: [number, number]; until: number } | null>(null)
  useEffect(() => {
    const tap = tapped.current
    if (!tap || !cardHeight || !selection || Date.now() > tap.until) return
    void (async () => {
      const { width, height } = size.current
      const point = await map.current?.project(tap.at)
      const under = point ? point[1] - (height - cardHeight - 48) : 0
      if (under <= 0) return
      const center = await map.current?.unproject([width / 2, height / 2 + under])
      if (center && tapped.current === tap) camera.current?.easeTo({ center, duration: 300 })
    })().catch(() => {})
  }, [map, camera, size, selection, cardHeight])
  return (feature: GeoJSON.Feature | undefined) => {
    const g = feature?.geometry
    tapped.current = g?.type === 'Point' ? { at: [g.coordinates[0], g.coordinates[1]], until: Date.now() + FOR_MS } : null
  }
}
