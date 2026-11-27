import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import NavBar from '../components/NavBar'
import SearchInput from '../components/SearchInput'
import StationRow from '../components/StationRow'
import { gql, STATIONS_QUERY, type Station, type StationsPage } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { score } from '@gone/shared/search'
import { searchStations, stationsNear, useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { useGeolocation } from '../lib/useGeolocation'
import { rank } from '@gone/shared/usage'

const PAGE_SIZE = 20

/** Every stop group, nearest first (as stored when there's no position), searchable by name, loaded page by page. */
export default function StopsPage() {
  const t = useT()
  const [params, setParams] = useSearchParams()
  const search = params.get('q') ?? ''
  // Debounce typing so each keystroke doesn't hit the API
  const [debounced, setDebounced] = useState(search)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(search.trim()), 250)
    return () => clearTimeout(id)
  }, [search])

  const snapshot = useStopsSnapshot()
  const local = snapshot.ready
  const location = useGeolocation(true)
  const here = location.coords
  const localList = useMemo((): { station: Station; distance?: number }[] => {
    if (!local) return []
    if (!debounced && here) return stationsNear(here.lat, here.lon, Infinity)
    return searchStations(debounced).map((station) => ({ station }))
  }, [local, debounced, here])
  // Not listed alphabetically first only to jump to nearest once you're found
  const locating = local && !debounced && !here && location.loading
  const [shown, setShown] = useState(PAGE_SIZE)
  useEffect(() => setShown(PAGE_SIZE), [debounced])

  const query = useInfiniteQuery({
    queryKey: ['stations', debounced],
    queryFn: ({ pageParam }) =>
      gql<StationsPage>(STATIONS_QUERY, { limit: PAGE_SIZE, page: pageParam, search: debounced || null }),
    initialPageParam: 0,
    getNextPageParam: ({ stations }) => (stations.page + 1 < stations.pages ? stations.page + 1 : undefined),
    staleTime: 60 * 60_000,
    placeholderData: (prev) => prev,
    enabled: !local,
  })
  const apiStations = useMemo(
    () => {
      const list = (query.data?.pages.flatMap((p) => p.stations.data) ?? []).filter((s) => s.routes.length > 0)
      // The server ranks by text match; stops you open often move up
      return debounced ? rank(list, debounced, (s) => [s.name], (s) => `station:${s.stationId}`, score) : list
    },
    [query.data, debounced],
  )
  // The snapshot holds every stop group: render it a screenful at a time
  const stations: { station: Station; distance?: number }[] = locating ? [] : local ? localList.slice(0, shown) : apiStations.map((station) => ({ station }))
  const hasNextPage = local ? shown < localList.length : query.hasNextPage
  const isFetchingNextPage = !local && query.isFetchingNextPage
  const fetchNextPage = () => (local ? setShown((n) => n + PAGE_SIZE) : void query.fetchNextPage())
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && hasNextPage && !isFetchingNextPage && fetchNextPage(),
      { rootMargin: '600px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasNextPage, isFetchingNextPage, local, localList, shown, locating])

  return (
    <div className="min-h-dvh">
      <NavBar title={t('tab.stops')} menu>
        <div className="pb-2">
          <SearchInput
            scope="stops"
            placeholder={t('search.stops')}
            value={search}
            onChange={(v) =>
              setParams(
                (p) => {
                  if (v) p.set('q', v)
                  else p.delete('q')
                  return p
                },
                { replace: true },
              )
            }
          />
        </div>
      </NavBar>
      <main className="mx-auto max-w-2xl px-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        {!local && query.isError && (
          <p className="p-6 text-center text-secondary">
            {t('nearby.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={() => query.refetch()}>
              {t('common.retry')}
            </button>
          </p>
        )}
        {stations.length > 0 && (
          <ul className="overflow-hidden rounded-2xl bg-surface">
            {stations.map(({ station, distance }) => (
              <StationRow key={station.stationId} station={station} distance={distance} />
            ))}
          </ul>
        )}
        {!locating && (local || (!query.isPending && !query.isError)) && stations.length === 0 && !hasNextPage && (
          <p className="p-6 text-center text-secondary">{t('search.noStopMatch', { q: debounced })}</p>
        )}
        {((!local && query.isPending) || isFetchingNextPage) && <p className="p-6 text-center text-sm text-secondary">{t('common.loading')}</p>}
        {locating && <p className="p-6 text-center text-sm text-secondary">{t('nearby.finding')}</p>}
        <div ref={sentinel} />
      </main>
    </div>
  )
}
