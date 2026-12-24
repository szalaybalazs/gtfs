import { lazy, Suspense, useDeferredValue, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { useT } from '@gone/shared/i18n'
import { PICKER_STOPS } from '@gone/shared/lookAhead'
import { addRecentPlace, HOME, planTo, savedEnd, savedPlace, savePlace, setPlanForm, useSavedPlaces, usePlanForm, useRecentPlaces, type PlanEnd, type PlanPlace } from '@gone/shared/planner/places'
import { PLACE_ROWS, pickerLayout, useHeldRows, usePlaceSearch } from '@gone/shared/planner/placeSearch'
import { searchStations, stationsNear, useStopsSnapshot, type SnapshotStation } from '@gone/shared/stopsSnapshot'
import { ClockIcon, HomeIcon, LocationIcon, MapIcon, PinIcon, SearchIcon } from '../components/Icons'
import LineBadges from '../components/LineBadges'
import NavBar from '../components/NavBar'
import { historyIdx } from '../lib/pageTitles'
import { useLatestFix } from '../lib/useGeolocation'

// MapLibre stays out of the first load
const PointPicker = lazy(() => import('../components/PointPicker'))

const ROW = 'flex w-full items-center gap-3 px-gutter list-row text-left hover:bg-fill/60 active:bg-fill'

/**
 * One end of a journey (/plan/from, /plan/to; …/map: on the map): the device's position, places picked lately, stop addresses and places
 * (OpenStreetMap's, see placeSearch.ts), and stop groups by name under them.
 */
export default function PlacePage({ onMap = false }: { onMap?: boolean }) {
  const t = useT()
  const navigate = useNavigate()
  const which = useParams().end === 'from' ? 'from' : 'to'
  // The address of a saved place is asked for (?save=its id, or new: named once it is picked; go: then plan the way there)
  const [params] = useSearchParams()
  const save = params.get('save'), kept = save ? savedPlace(save) : undefined
  const saved = useSavedPlaces()
  const title = save ? (save === HOME ? t('place.home') : (kept?.name ?? t('place.add'))) : t(which === 'from' ? 'plan.from' : 'plan.to')
  const form = usePlanForm()
  const here = useLatestFix()
  const [text, setText] = useState('')
  const choose = (end: PlanEnd) => {
    if (save && end && end !== 'here') {
      // Cancelled: another address can be picked. Left empty: called as its address
      const name = save === 'new' ? window.prompt(`${t('place.name')} (${end.name})`) : ''
      if (name === null) return
      const s = savePlace(save === 'new' ? null : save, name.trim() || end.name, end)
      if (params.get('go')) planTo(s, t('place.home'))
      return leave()
    }
    // Picking what the other end already is swaps them
    const other = which === 'from' ? 'to' : 'from'
    const same = end === 'here' ? form[other] === 'here' : end && form[other] && form[other] !== 'here' && end.name === form[other].name && end.lat === form[other].lat
    setPlanForm(same ? { [which]: end, [other]: form[which] } : { [which]: end })
    leave()
  }
  const leave = () => {
    // Back to the planner, over the picker too when this is its map; opened from a link: there is nothing to go back to
    const steps = onMap ? 2 : 1
    if (historyIdx() >= steps) navigate(-steps)
    else navigate('/plan', { replace: true })
  }
  const search = params.size ? `?${params}` : ''
  const query = useDeferredValue(text.trim())
  const recent = useRecentPlaces()
  // Loaded a moment after the app starts: looked up again then, and nothing is "not found" before
  const { stations: allStops, pending: stopsComing } = useStopsSnapshot()
  const stations = useMemo<SnapshotStation[]>(
    () => (query ? searchStations(query) : here ? stationsNear(here.lat, here.lon, 1000).map((x) => x.station) : []).slice(0, PICKER_STOPS),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- searchStations and stationsNear read the snapshot themselves
    [query, here, allStops],
  )
  // Debounced in the hook; never asked for an empty field
  const { places, pending, failed, first } = usePlaceSearch(text)
  const layout = pickerLayout(query, query ? places.length || (first ? PLACE_ROWS : 0) : 0)
  const rows = query ? (first ? PLACE_ROWS : Math.min(places.length, layout.addresses)) : 0
  const held = useHeldRows(text, rows, pending)
  const shownStations = stations.slice(0, layout.stops)
  const heading = 'px-1 pb-2 text-note font-semibold text-secondary uppercase'
  const pick = (p: PlanPlace) => {
    addRecentPlace(p)
    choose(p)
  }
  const stopList = shownStations.length > 0 && (
    <section>
      {query && <h3 className={heading}>{t('tab.stops')}</h3>}
      <ul className="divide-y divide-separator overflow-hidden rounded-card bg-surface">
        {shownStations.map((s) => (
          <li key={s.stationId}>
            <button type="button" className={ROW} onClick={() => pick({ name: s.name, lat: s.lat, lon: s.lon, stationId: s.stationId })}>
              <PinIcon className="h-5 w-5 shrink-0 text-secondary" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-row font-medium">{s.name}</span>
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
  const addresses = query && held > 0 && (
    <section>
      <h3 className={`${heading} flex items-baseline justify-between`}>
        {t('plan.addresses')}
        <span className="font-normal normal-case">© OpenStreetMap</span>
      </h3>
      {/* Grows at once, shrinks once the typing has stopped */}
      <ul className="divide-y divide-separator overflow-hidden rounded-card bg-surface transition-[min-height] duration-300" style={{ minHeight: held * 71 - 1 }}>
        {first &&
          Array.from({ length: PLACE_ROWS }, (_, i) => (
            <li key={i} aria-hidden className="flex h-[70px] items-center px-gutter">
              <span className="h-4 w-2/3 animate-pulse rounded-small bg-fill" />
            </li>
          ))}
        {/* By position, all as tall as the empty ones: rows stay where they are and their texts change as you type */}
        {places.slice(0, layout.addresses).map((p, i) => (
          <li key={i}>
            <button type="button" className={`${ROW} min-h-[70px]`} onClick={() => pick(p)}>
              <PinIcon className="h-5 w-5 shrink-0 text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-row">{p.name}</span>
                {p.detail && <span className="block truncate text-note text-secondary">{p.detail}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
  if (onMap) {
    const value = save ? (kept?.place ?? null) : form[which]
    return (
      <div className="relative h-[calc(100dvh-var(--tabbar-total,0px))]">
        <Suspense fallback={null}>
          <PointPicker title={title} start={(value === 'here' ? null : value) ?? here} onPick={pick} onBack={() => (historyIdx() > 0 ? navigate(-1) : navigate(`/plan/${which}${search}`, { replace: true }))} />
        </Suspense>
      </div>
    )
  }
  return (
    <div className="min-h-dvh">
      <NavBar title={title}>
        <div className="flex h-9 items-center gap-1.5 rounded-control bg-fill px-2 text-secondary">
          <SearchIcon className="h-4 w-4 shrink-0" />
          <input
            type="search"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('plan.search')}
            autoComplete="off"
            className="w-full bg-transparent text-row text-label outline-none placeholder:text-secondary"
          />
        </div>
        <div className="pb-2" />
      </NavBar>
      <main className="page space-y-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
          {!query && (
            <ul className="divide-y divide-separator overflow-hidden rounded-card bg-surface">
              {!save && (
                <li>
                  <button type="button" className={ROW} onClick={() => choose('here')}>
                    <LocationIcon className="h-5 w-5 shrink-0 text-accent" />
                    <span className="text-row font-medium">{t('plan.myLocation')}</span>
                  </button>
                </li>
              )}
              {!save &&
                saved.map((s) => {
                  const end = savedEnd(s, t('place.home')), Glyph = s.id === HOME ? HomeIcon : PinIcon
                  return (
                    <li key={s.id}>
                      <button type="button" className={ROW} onClick={() => choose(end)}>
                        <Glyph className="h-5 w-5 shrink-0 text-accent" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-row font-medium">{end.name}</span>
                          <span className="block truncate text-note text-secondary">{end.detail}</span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              <li>
                <button
                  type="button"
                  className={ROW}
                  onClick={() => navigate(`/plan/${which}/map${search}`)}
                >
                  <MapIcon className="h-5 w-5 shrink-0 text-accent" />
                  <span className="text-row font-medium">{t('plan.onMap')}</span>
                </button>
              </li>
              {recent.map((p) => (
                <li key={`${p.stationId ?? ''}|${p.name}|${p.lat}|${p.lon}`}>
                  <button type="button" className={ROW} onClick={() => pick(p)}>
                    <ClockIcon className="h-5 w-5 shrink-0 text-secondary" aria-label={t('plan.recent')} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-row">{p.name}</span>
                      {p.detail && <span className="block truncate text-note text-secondary">{p.detail}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {addresses}
          {stopList}
          {query && failed && <p className="px-1 text-center text-note text-secondary">{t('plan.addressesFailed')}</p>}
          {/* Not while the places are still being asked for: they may yet match */}
          {query && stations.length === 0 && places.length === 0 && !pending && !stopsComing && !held && !failed && <p className="p-5 text-center text-secondary">{t('plan.noMatch', { q: query })}</p>}
      </main>
    </div>
  )
}
