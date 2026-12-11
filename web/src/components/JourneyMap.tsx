import { useMemo, useRef } from 'react'
import { hex } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import type { Journey } from '@gone/shared/planner/plan'
import { pathLines, ridePath } from '@gone/shared/planner/ridePath'
import { scheduleEngine, useRegionalLines, useScheduleLines } from '@gone/shared/schedule/store'
import { useGeoJson, useGlMap, type LngLat } from '../lib/glmap'
import { CloseIcon } from './Icons'

const LAYERS = [
  { id: 'journey-walk', type: 'line' as const, filter: ['==', ['get', 'kind'], 'walk'], layout: { 'line-cap': 'round' as const }, paint: { 'line-color': '#8e8e93', 'line-width': 3, 'line-dasharray': [0.5, 2] } },
  { id: 'journey-ride-edge', type: 'line' as const, filter: ['==', ['get', 'kind'], 'ride'], layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const }, paint: { 'line-color': '#ffffff', 'line-width': 7 } },
  { id: 'journey-ride', type: 'line' as const, filter: ['==', ['get', 'kind'], 'ride'], layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.5 } },
  { id: 'journey-via', type: 'circle' as const, filter: ['==', ['get', 'kind'], 'via'], minzoom: 12.5, paint: { 'circle-radius': 2, 'circle-color': '#ffffff' } },
  { id: 'journey-stop', type: 'circle' as const, filter: ['==', ['get', 'kind'], 'stop'], paint: { 'circle-radius': 4.5, 'circle-color': '#ffffff', 'circle-stroke-width': 2.5, 'circle-stroke-color': ['get', 'color'] } },
  { id: 'journey-end', type: 'circle' as const, filter: ['==', ['get', 'kind'], 'end'], paint: { 'circle-radius': 5.5, 'circle-color': ['get', 'color'], 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff' } },
]

/** A journey on the map: rides along their line's own path in its colour, walks dashed. */
export default function JourneyMap({ journey, onClose }: { journey: Journey; /** Full screen and movable, with a close button */ onClose?: () => void }) {
  const t = useT()
  const container = useRef<HTMLDivElement>(null)
  const regional = useRegionalLines(journey.legs.some((l) => l.kind === 'ride' && l.routeId.startsWith('hkir_V')))
  const stored = useScheduleLines()
  const paths = useMemo(() => pathLines([stored, regional]), [stored, regional])
  const { data, bounds } = useMemo(() => {
    const features: GeoJSON.Feature[] = []
    const all: LngLat[] = []
    const at = (p: { lat: number; lon: number }): LngLat => [p.lon, p.lat]
    const line = (coordinates: LngLat[], properties: Record<string, string>) => {
      all.push(...coordinates)
      features.push({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } })
    }
    const point = (p: LngLat, properties: Record<string, string>) => features.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: p } })
    for (const l of journey.legs) {
      if (l.kind === 'walk') line([at(l.from), at(l.to)], { kind: 'walk' })
      else {
        const color = hex(l.color, '#666666')
        const ids = scheduleEngine()?.book.routeVariants(l.routeId) ?? [l.routeId]
        line(ridePath(paths, ids, l.type ?? undefined, [l.from, ...l.via, l.to].map(at)), { kind: 'ride', color })
        for (const v of l.via) point(at(v), { kind: 'via' })
        point(at(l.from), { kind: 'stop', color })
        point(at(l.to), { kind: 'stop', color })
      }
    }
    const legs = journey.legs
    if (legs.length) {
      point(at(legs[0].from), { kind: 'end', color: '#0a84ff' })
      point(at(legs[legs.length - 1].to), { kind: 'end', color: '#ff3b30' })
    }
    const lons = all.map((p) => p[0]), lats = all.map((p) => p[1])
    return {
      data: { type: 'FeatureCollection', features } as GeoJSON.FeatureCollection,
      bounds: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)] as [number, number, number, number],
    }
  }, [journey, paths])
  const map = useGlMap(container, { bounds, padding: 36, interactive: !!onClose })
  useGeoJson(map, 'journey', data, LAYERS)
  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" />
      {onClose && (
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="absolute top-[calc(env(safe-area-inset-top)+0.75rem)] right-3 rounded-full bg-surface p-2.5 shadow-lg active:opacity-60">
          <CloseIcon className="h-5 w-5" />
        </button>
      )}
    </div>
  )
}
