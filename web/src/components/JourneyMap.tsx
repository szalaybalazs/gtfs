import { useEffect, useMemo, useRef, useState } from 'react'
import { hex } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { stationQuery } from '@gone/shared/mapData'
import { boxWith, journeyShape, journeyStops, journeyStopSelection, LABEL_LEFT, labelTops, usesRegional } from '@gone/shared/planner/journeyMap'
import { rideRoute } from '@gone/shared/planner/usePlanner'
import { useWalkPaths } from '@gone/shared/planner/osmFootRouter'
import type { LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { pathLines } from '@gone/shared/planner/ridePath'
import { useRegionalLines, useScheduleLines } from '@gone/shared/schedule/store'
import { LIVE_ICON_HTML, statusCss } from '@gone/shared/realtimeStatus'
import { useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { formatTime } from '@gone/shared/time'
import { clearCard, tappedMarker, useGeoJson, useGlMap, useMarkers, VEHICLES_FULL_ZOOM, type HtmlMarker, type LngLat } from '../lib/glmap'
import { vehicleIcon } from '../lib/mapIcons'
import { useLatestFix } from '../lib/useGeolocation'
import { CloseIcon } from './Icons'
import { SelectionCard } from './TransitMap'

const LAYERS = [
  { id: 'journey-ride-edge', type: 'line' as const, filter: ['==', ['get', 'kind'], 'ride'], layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const }, paint: { 'line-color': '#ffffff', 'line-width': 7 } },
  { id: 'journey-ride', type: 'line' as const, filter: ['==', ['get', 'kind'], 'ride'], layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.5 } },
  { id: 'journey-via', type: 'circle' as const, filter: ['==', ['get', 'kind'], 'via'], minzoom: 12.5, paint: { 'circle-radius': 2, 'circle-color': '#ffffff' } },
  { id: 'journey-end', type: 'circle' as const, filter: ['==', ['get', 'kind'], 'end'], paint: { 'circle-radius': 5.5, 'circle-color': ['get', 'color'], 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff' } },
]

/** Walks: dots 5 px wide, this far apart (px, 2.6 widths) whatever the zoom. Placed here: MapLibre stretches a line's dashes between whole zooms */
const DOT_GAP = 13
const WALK_LAYER = [{ id: 'journey-walk', type: 'circle' as const, paint: { 'circle-radius': 2.5, 'circle-color': '#8e8e93' } }]

/** The dots of the journey's walks at this zoom */
function walkDots(features: ReturnType<typeof journeyShape>['data']['features'], zoom: number): GeoJSON.Feature {
  const dots: LngLat[] = []
  // (on the map's own plane: Mercator, in pixels)
  const size = 512 * 2 ** Math.min(zoom, 20)
  const flat = ([lon, lat]: LngLat) => [((lon + 180) / 360) * size, (0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * size]
  for (const f of features) {
    if (f.properties.kind !== 'walk' || f.geometry.type !== 'LineString') continue
    const line = f.geometry.coordinates
    let next = 0
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], [ax, ay] = flat(a), [bx, by] = flat(b)
      const length = Math.hypot(bx - ax, by - ay)
      for (; next < length; next += DOT_GAP) dots.push([a[0] + ((b[0] - a[0]) * next) / length, a[1] + ((b[1] - a[1]) * next) / length])
      next -= length
    }
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: dots } }
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const vehicleOf = (id: string | null) => (id?.startsWith('veh:') ? id.slice(4) : null)

/**
 * A journey on the map: rides along their line's own path in its colour, walks dashed, and the vehicles you are about to take
 * or could take instead. Full screen, the stops say when, on what and for how long (no card with the journey: that is the page it
 * was opened from; owner, 2026-12-23); a stop or vehicle tapped has its card.
 */
export default function JourneyMap({ live, onClose }: { live: LiveJourney; /** Full screen and movable, with a close button */ onClose?: () => void }) {
  const t = useT()
  const { journey, baseMs, vehicles } = live
  // 'veh:<id>' or a stop's key; null: no card
  const [selected, setSelected] = useState<string | null>(null)
  const container = useRef<HTMLDivElement>(null)
  const regional = useRegionalLines(usesRegional(journey))
  const stored = useScheduleLines()
  const paths = useMemo(() => pathLines([stored, regional]), [stored, regional])
  // Live times change the journey every few seconds, its way seldom: the lines are only worked out again for the latter
  const rides = journey.legs.map((l) => (l.kind === 'ride' ? `${l.tripId}|${l.serviceDate}|${l.from.stopId}` : '')).join('>')
  const walks = useWalkPaths(journey)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { data, bounds } = useMemo(() => journeyShape(journey, paths, walks), [rides, paths, walks])
  // With the vehicles coming to where you board (those known as the map opens)
  const [wide] = useState(() => boxWith(bounds, vehicles.map((v): LngLat => [v.longitude, v.latitude])))
  const map = useGlMap(container, { bounds: wide, padding: onClose ? { top: 70, right: 70, bottom: 70, left: 40 } : 36, interactive: !!onClose })
  // Dots are placed again as the zoom changes by a tenth or more, and at rest
  const [zoom, setZoom] = useState<number | null>(null)
  const dots = useMemo(() => (zoom == null ? null : walkDots(data.features, zoom)), [data, zoom])
  useGeoJson(map, 'journey-walk', dots, WALK_LAYER)
  useGeoJson(map, 'journey', data, LAYERS)
  useEffect(() => {
    if (!map) return
    // Vehicles shrink to dots when far out, as on the main map
    const size = () => {
      const full = !!onClose && map.getZoom() >= VEHICLES_FULL_ZOOM - 3
      map.getContainer().style.setProperty('--vd', full ? '28' : '14')
      map.getContainer().style.setProperty('--vl', full ? '1' : '0')
      setZoom((z) => (z != null && Math.abs(2 ** (map.getZoom() - z) - 1) < 0.1 ? z : map.getZoom()))
    }
    const rest = () => setZoom(map.getZoom())
    const onClick = () => !tappedMarker() && setSelected(null)
    size()
    map.on('zoom', size)
    map.on('zoomend', rest)
    map.on('click', onClick)
    return () => {
      map.off('zoom', size)
      map.off('zoomend', rest)
      map.off('click', onClick)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, !!onClose])

  const stops = useMemo(() => journeyStops({ journey, baseMs }), [journey, baseMs])
  const tops = useMemo(() => labelTops(stops, zoom ?? 12), [stops, zoom])
  const fix = useLatestFix()
  const markers = useMemo<HtmlMarker[]>(() => {
    const big = !!onClose
    const out: HtmlMarker[] = stops.map((s) => {
      const css = statusCss[s.status]
      const label = big && s.told
        ? `<div style="position:absolute;left:${LABEL_LEFT}px;top:${tops.get(s.key) ?? 2}px;width:max-content;font:600 11px/18px system-ui;padding:0 5px;border-radius:5px;background:rgb(255 255 255/.92);color:${css === 'inherit' ? '#111' : css}"><div style="display:flex;align-items:center;gap:2px">${s.since != null ? `<span style="color:#111">${formatTime(new Date(s.since))} →</span>&nbsp;` : ''}${formatTime(new Date(s.time))}${s.status !== 'scheduled' ? LIVE_ICON_HTML : ''}</div>${s.minutes != null ? `<div style="display:flex;align-items:center;gap:4px;padding-bottom:2px;color:#111"><span style="padding:0 5px;border-radius:4px;line-height:15px;background:${hex(s.ride.color, '#666666')};color:${hex(rideRoute(s.ride).textColor, '#ffffff')}">${escapeHtml(s.ride.line)}</span>${s.minutes} ${t('unit.min')}</div>` : ''}</div>`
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
  }, [stops, tops, vehicles, selected, fix, onClose, t])
  useMarkers(map, markers)

  // A tapped stop or vehicle the card covers slides up into view
  useEffect(() => {
    const at = markers.find((m) => m.key === selected || m.key === `stop:${selected}`)?.at
    if (map && at) clearCard(map, at)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, selected])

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
          <SelectionCard vehicle={vehicle} stop={stop} restored={false} onClose={() => setSelected(null)} />
        ) : null)}
    </div>
  )
}
