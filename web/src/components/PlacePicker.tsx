import { lazy, Suspense, useDeferredValue, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router'
import { useT } from '@gone/shared/i18n'
import { PICKER_STOPS } from '@gone/shared/lookAhead'
import { addRecentPlace, useRecentPlaces, type PlanEnd, type PlanPlace } from '@gone/shared/planner/places'
import { PLACE_ROWS, pickerLayout, usePlaceSearch } from '@gone/shared/planner/placeSearch'
import type { Coords } from '@gone/shared/platform'
import { searchStations, stationsNear, type SnapshotStation } from '@gone/shared/stopsSnapshot'
import { ClockIcon, LocationIcon, MapIcon, PinIcon, SearchIcon } from './Icons'
import LineBadges from './LineBadges'

// MapLibre stays out of the first load
const PointPicker = lazy(() => import('./PointPicker'))

const ROW = 'flex w-full items-center gap-3 px-gutter py-row text-left active:bg-fill'

/** The map over the picker; on phones a history entry of its own, so the system Back returns to the picker (see useSheetHistory) */
function useMapPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [phone] = useState(() => window.matchMedia('(max-width: 767px)').matches)
  const [own, setOwn] = useState(false)
  const open = () => (phone ? void navigate(location.pathname + location.search, { state: { card: true, onMap: true } }) : setOwn(true))
  const close = () => (phone ? void navigate(-1) : setOwn(false))
  return { shown: phone ? !!(location.state as { onMap?: boolean } | null)?.onMap : own, open, close }
}

/**
 * Full-height choice of one end of a journey: the device's position, places picked lately, stop addresses and places
 * (OpenStreetMap's, see placeSearch.ts), and stop groups by name under them.
 */
export default function PlacePicker({ title, value, here, onPick, onClose }: { title: string; /** The end as it is: the map starts there */ value: PlanEnd; here: Coords | null; onPick: (end: PlanEnd) => void; onClose: () => void }) {
  const t = useT()
  const [text, setText] = useState('')
  const map = useMapPage()
  const query = useDeferredValue(text.trim())
  const recent = useRecentPlaces()
  const stations = useMemo<SnapshotStation[]>(
    () => (query ? searchStations(query) : here ? stationsNear(here.lat, here.lon, 1000).map((x) => x.station) : []).slice(0, PICKER_STOPS),
    [query, here],
  )
  // Debounced in the hook; never asked for an empty field
  const { places, pending, failed, first } = usePlaceSearch(text)
  const layout = pickerLayout(query, query ? places.length || (first ? PLACE_ROWS : 0) : 0)
  const shownStations = stations.slice(0, layout.stops)
  const heading = 'px-1 pb-2 text-[13px] font-semibold text-secondary uppercase'
  const pick = (p: PlanPlace) => {
    addRecentPlace(p)
    onPick(p)
  }
  const stopList = shownStations.length > 0 && (
    <section>
      {query && <h3 className={heading}>{t('tab.stops')}</h3>}
      <ul className="divide-y divide-separator overflow-hidden rounded-2xl bg-surface">
        {shownStations.map((s) => (
          <li key={s.stationId}>
            <button type="button" className={ROW} onClick={() => pick({ name: s.name, lat: s.lat, lon: s.lon, stationId: s.stationId })}>
              <PinIcon className="h-5 w-5 shrink-0 text-secondary" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[17px] font-medium">{s.name}</span>
                <span className="mt-1 block">
                  <LineBadges routes={s.routes.filter(Boolean)} />
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
  const addresses = query && (places.length > 0 || first) && (
    <section>
      <h3 className={`${heading} flex items-baseline justify-between`}>
        {t('plan.addresses')}
        <span className="font-normal normal-case">© OpenStreetMap</span>
      </h3>
      <ul className="divide-y divide-separator overflow-hidden rounded-2xl bg-surface">
        {first &&
          Array.from({ length: PLACE_ROWS }, (_, i) => (
            <li key={i} aria-hidden className="flex h-[70px] items-center px-gutter">
              <span className="h-4 w-2/3 animate-pulse rounded-md bg-fill" />
            </li>
          ))}
        {places.slice(0, layout.addresses).map((p) => (
          <li key={`${p.name}|${p.detail ?? ''}`}>
            <button type="button" className={ROW} onClick={() => pick(p)}>
              <PinIcon className="h-5 w-5 shrink-0 text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[17px]">{p.name}</span>
                {p.detail && <span className="block truncate text-[13px] text-secondary">{p.detail}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
  return createPortal(
    <div className="fixed inset-0 left-[var(--sidebar)] z-[1150] flex flex-col bg-canvas pt-[env(safe-area-inset-top)]" role="dialog" aria-label={title}>
      <div className="mx-auto w-full max-w-2xl px-gutter pb-2">
        <div className="flex h-11 items-center justify-between">
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="-mr-2 rounded-md p-2 text-[17px] text-accent active:opacity-50">
            {t('common.cancel')}
          </button>
        </div>
        <div className="flex h-9 items-center gap-1.5 rounded-[10px] bg-fill px-2 text-secondary">
          <SearchIcon className="h-4 w-4 shrink-0" />
          <input
            type="search"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('plan.search')}
            autoComplete="off"
            className="w-full bg-transparent text-[17px] text-label outline-none placeholder:text-secondary"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        <div className="mx-auto max-w-2xl space-y-gutter px-gutter pt-2">
          {!query && (
            <ul className="divide-y divide-separator overflow-hidden rounded-2xl bg-surface">
              <li>
                <button type="button" className={ROW} onClick={() => onPick('here')}>
                  <LocationIcon className="h-5 w-5 shrink-0 text-accent" />
                  <span className="text-[17px] font-medium">{t('plan.myLocation')}</span>
                </button>
              </li>
              <li>
                <button
                  type="button"
                  className={ROW}
                  onClick={() => {
                    // The keyboard goes first
                    ;(document.activeElement as HTMLElement | null)?.blur()
                    map.open()
                  }}
                >
                  <MapIcon className="h-5 w-5 shrink-0 text-accent" />
                  <span className="text-[17px] font-medium">{t('plan.onMap')}</span>
                </button>
              </li>
              {recent.map((p) => (
                <li key={`${p.stationId ?? ''}|${p.name}|${p.lat}|${p.lon}`}>
                  <button type="button" className={ROW} onClick={() => pick(p)}>
                    <ClockIcon className="h-5 w-5 shrink-0 text-secondary" aria-label={t('plan.recent')} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[17px]">{p.name}</span>
                      {p.detail && <span className="block truncate text-[13px] text-secondary">{p.detail}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {addresses}
          {stopList}
          {query && failed && <p className="px-1 text-center text-[13px] text-secondary">{t('plan.addressesFailed')}</p>}
          {/* Not while the places are still being asked for: they may yet match */}
          {query && stations.length === 0 && places.length === 0 && !pending && !failed && <p className="p-6 text-center text-secondary">{t('plan.noMatch', { q: query })}</p>}
        </div>
      </div>
      {map.shown && (
        <Suspense fallback={<div className="absolute inset-0 z-10 bg-canvas" />}>
          <PointPicker title={title} start={(value === 'here' ? null : value) ?? here} onPick={pick} onBack={map.close} />
        </Suspense>
      )}
    </div>,
    document.body,
  )
}
