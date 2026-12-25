import { BASEMAP_FONT_BOLD } from '@gone/shared/basemapStyle'
import type { Station } from '@gone/shared/api'
import { cullBounds, groupKey, inBounds, type Bounds } from '@gone/shared/mapData'
import { GeoJSONSource, Layer, type SymbolLayerSpecification } from '@maplibre/maplibre-react-native'
import { memo, useMemo } from 'react'
import { BADGE_TEXT, stopFeatures } from '../../lib/mapFeatures'
import { SHEET_UP_MS, useLater } from '../../lib/useLater'
import { useTween } from '../../lib/useTween'
import Grown, { type GrownDot } from './Grown'

export const STOPS_TAPPED = ['stop-groups', 'stop-platforms', 'stop-lone', 'badges-groups', 'badges-platforms', 'badges-lone']

/**
 * Stop groups when zoomed out, single platforms (with their lines) when zoomed in. Crossing a zoom threshold grows the new
 * dots in and shrinks the old ones away, and a selected dot grows (`Grown`, drawn over it). `band`: 0 no stops, 1 groups, 2 platforms.
 */
export default memo(function StopLayers({
  groups,
  bounds,
  band,
  badgesOn,
  far,
  selected,
}: {
  groups: Station[]
  bounds: Bounds | null
  band: number
  /** Past BADGES_ZOOM: every stop shows its lines; before it only the selected one */
  badgesOn: boolean
  /** Vehicles are dots: many more stops are in view, and only the selected one's lines are made */
  far: boolean
  selected: string | null
}) {
  const groupsIn = useTween(band === 1 ? 1 : 0)
  const platformsIn = useTween(band === 2 ? 1 : 0)
  const loneIn = useTween(band > 0 ? 1 : 0)
  const badgesIn = useTween(badgesOn ? 1 : 0)
  // Only what is near the screen: the query reaches well beyond it
  // The selected stop's group stays even off screen; only a selection outside it makes the list again
  const keptGroup = groups.find((g) => groupKey(g.stationId) === selected || g.stops?.some((s) => s.stopId === selected))
  const kept = bounds && keptGroup && !inBounds(cullBounds(bounds), keptGroup.lat, keptGroup.lon) ? keptGroup.stationId : null
  const near = useMemo(() => {
    if (!bounds) return groups
    const b = cullBounds(bounds)
    return groups.filter((g) => g.stationId === kept || inBounds(b, g.lat, g.lon))
  }, [groups, bounds, kept])
  // Platforms only while they are drawn (or fading away): zoomed out they would be most of the upload
  const platforms = band === 2 || platformsIn > 0
  const data = useMemo(() => stopFeatures(near, platforms, far ? (selected ?? '') : null), [near, platforms, far, far ? selected : null])
  // With every stop's lines shown, the chosen one's only come to the top: once the sheet is up, as it makes every badge again
  const later = useLater(selected, SHEET_UP_MS)
  const isSel = ['==', ['get', 'id'], (badgesOn ? later : selected) ?? ''] as unknown as boolean
  const chosen = useMemo<GrownDot | null>(() => {
    const f = selected ? data.features.find((x) => x.properties.id === selected && x.properties.kind === 'dot') : undefined
    const shown = f && (f.properties.band === 'group' ? band === 1 : f.properties.band === 'stop' ? band === 2 : band > 0)
    return shown ? { id: selected!, at: f.geometry.coordinates, color: String(f.properties.color), from: 5.5, to: 9.5 } : null
  }, [data, selected, band])
  // A stop's dot and badges take the same `shown`, so they split and merge in step
  const dots = (id: string, bands: string[], shown: number) => (
    <Layer
      key={id}
      id={id}
      type="circle"
      filter={['all', ['==', ['get', 'kind'], 'dot'], ['in', ['get', 'band'], ['literal', bands]]]}
      layout={{ visibility: shown > 0 ? 'visible' : 'none' }}
      paint={{
        'circle-radius': 5.5 * shown,
        'circle-color': ['get', 'color'],
        'circle-opacity': shown,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2 * shown,
        'circle-stroke-opacity': shown,
      }}
    />
  )
  const badges = (id: string, bands: string[], shown: number, others: number) => (
    <Layer
      key={id}
      id={id}
      type="symbol"
      filter={['all', ['==', ['get', 'kind'], 'badge'], ['in', ['get', 'band'], ['literal', bands]]]}
      layout={{
        ...BADGE_LAYOUT,
        // The selected stop's badges on top
        'symbol-sort-key': ['case', isSel, ['+', ['get', 'order'], 1_000_000], ['get', 'order']] as unknown as number,
        visibility: shown > 0 ? 'visible' : 'none',
      }}
      paint={{
        'text-color': ['get', 'fg'],
        'icon-color': ['get', 'bg'],
        'text-opacity': others === shown ? shown : ['case', isSel, shown, others],
        'icon-opacity': others === shown ? shown : ['case', isSel, shown, others],
      }}
    />
  )
  return (
    <>
    <GeoJSONSource id="stops" data={data}>
      {dots('stop-groups', ['group'], groupsIn)}
      {dots('stop-platforms', ['stop'], platformsIn)}
      {dots('stop-lone', ['lone'], loneIn)}
      {/* The selected stop's lines show with its dot; the others' fade in from BADGES_ZOOM (platforms are past it) */}
      {badges('badges-groups', ['group'], groupsIn, groupsIn * badgesIn)}
      {badges('badges-platforms', ['stop'], platformsIn, platformsIn)}
      {badges('badges-lone', ['lone'], loneIn, loneIn * badgesIn)}
    </GeoJSONSource>
    <Grown id="stop-chosen" dot={chosen} stroke={2} />
    </>
  )
})

const BADGE_LAYOUT: SymbolLayerSpecification['layout'] = {
  'text-field': ['case', ['has', 'snow'], ['format', ['get', 'label'], {}, ['image', ['get', 'snow']], {}], ['get', 'label']],
  'text-font': [BASEMAP_FONT_BOLD],
  'text-size': BADGE_TEXT,
  'text-offset': ['get', 'off'],
  'icon-image': 'badge',
  'icon-text-fit': 'both',
  // The badge image's edge is its own edge, so this is the padding that shows
  'icon-text-fit-padding': [2, 5, 2, 5],
  'text-allow-overlap': true,
  'text-ignore-placement': true,
  'icon-allow-overlap': true,
  'icon-ignore-placement': true,
}
