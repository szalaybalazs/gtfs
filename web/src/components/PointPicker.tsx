import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '@gone/shared/i18n'
import type { PlanPlace } from '@gone/shared/planner/places'
import { mapPoint, placeAt } from '@gone/shared/planner/placeSearch'
import type { Coords } from '@gone/shared/platform'
import { useGlMap, useMarkers, type HtmlMarker } from '../lib/glmap'
import { useGeolocation, useLatestFix } from '../lib/useGeolocation'
import { ChevronIcon, LocationIcon } from './Icons'

/** The middle of Budapest */
const CITY = { lat: 47.4979, lon: 19.0402 }
/** The address is asked for once the map has rested this long */
const REST_MS = 350

/** An end of a planned journey picked on the map: the pin stays in the middle, the map moves under it (iOS: PointPicker.swift). */
export default function PointPicker({ title, start, onPick, onBack }: { title: string; start: Coords | null; onPick: (p: PlanPlace) => void; onBack: () => void }) {
  const t = useT()
  const container = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const [first] = useState(() => start ?? CITY)
  const map = useGlMap(container, { center: [first.lon, first.lat], zoom: start ? 16 : 13 })
  const [point, setPoint] = useState({ lat: first.lat, lon: first.lon })
  const [moving, setMoving] = useState(false)
  const [found, setFound] = useState<{ at: Coords; place: PlanPlace } | null>(null)

  useEffect(() => {
    if (!map) return
    const onStart = () => setMoving(true)
    const read = () => {
      // (a last event as the page goes)
      if (!container.current || !tip.current) return
      // Exactly what is under the pin's tip
      const box = container.current.getBoundingClientRect(), at = tip.current.getBoundingClientRect()
      const c = map.unproject([at.left - box.left, at.top - box.top])
      setPoint({ lat: c.lat, lon: c.lng })
      setMoving(false)
    }
    read()
    map.on('movestart', onStart)
    map.on('moveend', read)
    return () => {
      map.off('movestart', onStart)
      map.off('moveend', read)
    }
  }, [map])

  // The point itself at once (it works offline), then its address
  useEffect(() => {
    const request = new AbortController()
    const timer = setTimeout(() => {
      placeAt(point.lat, point.lon, request.signal)
        .then((place) => place && !request.signal.aborted && setFound({ at: point, place }))
        .catch(() => {})
    }, REST_MS)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [point])
  const place = found?.at === point ? found.place : mapPoint(t('plan.mapPoint'), point.lat, point.lon)

  const location = useGeolocation()
  useEffect(() => {
    if (map && location.coords) map.flyTo({ center: [location.coords.lon, location.coords.lat], zoom: 16 })
  }, [map, location.coords])
  const here = useLatestFix()
  const markers = useMemo<HtmlMarker[]>(
    () => (here ? [{ key: 'me', at: [here.lon, here.lat], html: '<div style="width:18px;height:18px;box-sizing:border-box;border-radius:50%;background:var(--color-accent);border:3px solid #fff"></div>', size: [18, 18] }] : []),
    [here],
  )
  useMarkers(map, markers)

  return (
    <div role="dialog" aria-label={title} className="absolute inset-0 z-10 flex flex-col bg-canvas pt-[env(safe-area-inset-top)]">
      <div className="relative flex h-11 shrink-0 items-center justify-center">
        <button type="button" onClick={onBack} aria-label={t('common.back')} className="absolute left-1 p-2 text-accent active:opacity-50">
          <ChevronIcon className="h-6 w-6 rotate-180" />
        </button>
        {/* What is under the pin, between the buttons */}
        <div className="min-w-0 px-16 text-center" role="status">
          <h2 className="truncate text-row font-semibold">{place.name}</h2>
          <p className="min-h-[1lh] truncate text-note text-secondary tabular-nums">{place.detail}</p>
        </div>
        <button type="button" disabled={moving} onClick={() => onPick(place)} className="absolute right-2 p-2 text-row font-semibold text-accent active:opacity-50 disabled:opacity-40">
          OK
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 isolate">
          <div ref={container} className="h-full w-full bg-canvas" />
        </div>
        {/* In the middle of the map; it lifts while the map moves */}
        <div ref={tip} aria-hidden className="pointer-events-none absolute top-1/2 left-1/2 z-10 h-0 w-0">
          <span className={`absolute -top-[2.5px] -left-[5px] h-[5px] w-[10px] rounded-[50%] bg-black/25 transition-transform duration-200 ${moving ? 'scale-60' : ''}`} />
          {/* The app's own round marker, on a stem */}
          <span className={`absolute bottom-0 left-0 flex -translate-x-1/2 flex-col items-center transition-transform duration-200 ease-[cubic-bezier(0.3,1.4,0.5,1)] motion-reduce:transition-none ${moving ? '-translate-y-2.5' : ''}`}>
            <span className="h-[26px] w-[26px] rounded-full border-[3px] border-white bg-accent shadow-[0_1px_4px_rgb(0_0_0/0.3)]" />
            <span className="-mt-px h-4 w-[3px] rounded-full bg-accent" />
          </span>
        </div>
        <button type="button" onClick={location.request} aria-label={t('map.showMyLocation')} className="absolute right-4 bottom-[calc(env(safe-area-inset-bottom)+1rem)] z-10 flex h-12 w-12 items-center justify-center rounded-full bg-surface text-accent shadow-lg active:opacity-70">
          <LocationIcon filled={!!here} className={`h-5 w-5 ${location.loading ? 'animate-pulse' : ''}`} />
        </button>
      </div>
    </div>
  )
}
