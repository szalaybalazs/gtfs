import { useEffect, useMemo, useRef, useState } from 'react'
import { hex } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { stationQuery } from '@gone/shared/mapData'
import { journeyStops, journeyStopSelection } from '@gone/shared/planner/journeyMap'
import type { LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { pathLines, ridePath } from '@gone/shared/planner/ridePath'
import { scheduleEngine, useRegionalLines, useScheduleLines } from '@gone/shared/schedule/store'
import { LIVE_ICON_HTML, statusCss } from '@gone/shared/realtimeStatus'
import { useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { formatTime } from '@gone/shared/time'
import { tappedMarker, useGeoJson, useGlMap, useMarkers, VEHICLES_FULL_ZOOM, type HtmlMarker, type LngLat } from '../lib/glmap'
import { vehicleIcon } from '../lib/mapIcons'
import { useLatestFix } from '../lib/useGeolocation'
import { CloseIcon } from './Icons'
import JourneySummary from './JourneySummary'
import JourneyTimeline from './JourneyTimeline'
import MapCard from './MapCard'
import { SelectionCard } from './TransitMap'

const LAYERS = [
  { id: 'journey-walk', type: 'line' as const, filter: ['==', ['get', 'kind'], 'walk'], layout: { 'line-cap': 'round' as const }, paint: { 'line-color': '#8e8e93', 'line-width': 3, 'line-dasharray': [0.5, 2] } },
  { id: 'journey-ride-edge', type: 'line' as const, filter: ['==', ['get', 'kind'], 'ride'], layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const }, paint: { 'line-color': '#ffffff', 'line-width': 7 } },
  { id: 'journey-ride', type: 'line' as const, filter: ['==', ['get', 'kind'], 'ride'], layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.5 } },
  { id: 'journey-via', type: 'circle' as const, filter: ['==', ['get', 'kind'], 'via'], minzoom: 12.5, paint: { 'circle-radius': 2, 'circle-color': '#ffffff' } },
  { id: 'journey-end', type: 'circle' as const, filter: ['==', ['get', 'kind'], 'end'], paint: { 'circle-radius': 5.5, 'circle-color': ['get', 'color'], 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff' } },
]

const vehicleOf = (id: string | null) => (id?.startsWith('veh:') ? id.slice(4) : null)

/**
 * A journey on the map: rides along their line's own path in its colour, walks dashed, and the vehicles you are about to take
 * or could take instead. Full screen, the card at the bottom is the journey (its details one tap away), or the stop or vehicle
 * tapped; a tap beside them brings the journey back.
 */
export default function JourneyMap({ live, onClose }: { live: LiveJourney; /** Full screen and movable, with a close button */ onClose?: () => void }) {
  const t = useT()
  const { journey, baseMs, vehicles } = live
  // 'journey', 'veh:<id>' or a stop's key; null: no card
  const [selected, setSelected] = useState<string | null>('journey')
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
  // With the vehicles coming to where you board (those known as the map opens)
  const [wide] = useState(() => {
    const at = vehicles.map((v): LngLat => [v.longitude, v.latitude])
    return [Math.min(bounds[0], ...at.map((p) => p[0])), Math.min(bounds[1], ...at.map((p) => p[1])), Math.max(bounds[2], ...at.map((p) => p[0])), Math.max(bounds[3], ...at.map((p) => p[1]))] as [number, number, number, number]
  })
  const map = useGlMap(container, { bounds: wide, padding: onClose ? { top: 70, right: 70, bottom: 250, left: 40 } : 36, interactive: !!onClose })
  useGeoJson(map, 'journey', data, LAYERS)
  useEffect(() => {
    if (!map) return
    // Vehicles shrink to dots when far out, as on the main map
    const size = () => {
      const full = !!onClose && map.getZoom() >= VEHICLES_FULL_ZOOM - 3
      map.getContainer().style.setProperty('--vd', full ? '28' : '14')
      map.getContainer().style.setProperty('--vl', full ? '1' : '0')
    }
    const onClick = () => !tappedMarker() && setSelected('journey')
    size()
    map.on('zoom', size)
    map.on('click', onClick)
    return () => {
      map.off('zoom', size)
      map.off('click', onClick)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, !!onClose])

  const stops = useMemo(() => journeyStops({ journey, baseMs }), [journey, baseMs])
  const fix = useLatestFix()
  const markers = useMemo<HtmlMarker[]>(() => {
    const big = !!onClose
    const out: HtmlMarker[] = stops.map((s) => {
      const css = statusCss[s.status]
      // Where you get on: the time above the dot; where you get off: below, so a change shows both
      const label = big
        ? `<div style="position:absolute;left:10px;top:${s.boarding ? -20 : 2}px;width:max-content;display:flex;align-items:center;gap:2px;font:600 11px/18px system-ui;padding:0 5px;border-radius:5px;background:rgb(255 255 255/.92);color:${css === 'inherit' ? '#111' : css}">${formatTime(new Date(s.time))}${s.status !== 'scheduled' ? LIVE_ICON_HTML : ''}</div>`
        : ''
      return {
        key: `stop:${s.key}`,
        at: [s.lon, s.lat],
        html:
          (big ? '<div style="position:absolute;left:-18px;top:-18px;width:36px;height:36px;border-radius:50%"></div>' : '') +
          `<div style="position:absolute;left:-7px;top:-7px;width:14px;height:14px;box-sizing:border-box;border-radius:50%;background:#fff;border:3px solid ${hex(s.ride.color, '#666666')}"></div>${label}`,
        selected: selected === s.key,
        z: selected === s.key ? 3000 : s.boarding ? 900 : 800,
        onClick: big ? () => setSelected(s.key) : undefined,
      }
    })
    for (const v of vehicles) {
      const key = `veh:${v.id}`
      out.push({ key, at: [v.longitude, v.latitude], ...vehicleIcon(v.trip?.route ?? null, v.bearing), animate: true, selected: selected === key, z: selected === key ? 5000 : 4000, onClick: big ? () => setSelected(key) : undefined })
    }
    if (fix) out.push({ key: 'me', at: [fix.lon, fix.lat], html: '<div style="width:18px;height:18px;box-sizing:border-box;border-radius:50%;background:#2563eb;border:3px solid #fff"></div>', size: [18, 18], z: 1500 })
    return out
  }, [stops, vehicles, selected, fix, onClose])
  useMarkers(map, markers)

  const { stations } = useStopsSnapshot()
  const picked = vehicleOf(selected)
  const vehicle = picked ? (vehicles.find((v) => v.id === picked) ?? null) : null
  const stop = useMemo(() => {
    const found = journeyStopSelection(stops, selected, stations)
    return found && { ...found, to: `/stations/${encodeURIComponent(found.link.stationId)}${stationQuery(found.link)}` }
  }, [stops, selected, stations])
  return (
    <div className="relative h-full w-full">
      {/* isolate: markers' z-index stays inside the map, so cards and buttons always draw above them */}
      <div className="absolute inset-0 isolate">
        <div ref={container} className="h-full w-full" />
      </div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="absolute top-[calc(env(safe-area-inset-top)+0.75rem)] right-3 z-20 rounded-full bg-surface p-2.5 shadow-lg active:opacity-60">
          <CloseIcon className="h-5 w-5" />
        </button>
      )}
      {onClose &&
        (vehicle || stop ? (
          <SelectionCard vehicle={vehicle} stop={stop} restored={false} onClose={() => setSelected('journey')} />
        ) : selected ? (
          <MapCard onClose={() => setSelected(null)} action={{ to: '/plan/journey', open: onClose, label: t('plan.details'), page: <div className="pt-section"><JourneyTimeline live={live} /></div> }}>
            <JourneySummary bare planned={live} now={null} />
          </MapCard>
        ) : null)}
    </div>
  )
}
