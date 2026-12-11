import { useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ChevronIcon, LocationIcon } from '../components/Icons'
import NavBar from '../components/NavBar'
import SearchInput from '../components/SearchInput'
import StationRow from '../components/StationRow'
import { useT } from '@gone/shared/i18n'
import { useStationList } from '@gone/shared/useStationList'

/** Every stop group, nearest first (as stored when there's no position), searchable by name, loaded page by page. */
export default function StopsPage() {
  const t = useT()
  const [params, setParams] = useSearchParams()
  const search = params.get('q') ?? ''
  const { stations, debounced, local, locating, hasNextPage, isFetchingNextPage, fetchNextPage, isPending, isError, refetch } = useStationList(search)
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
  }, [hasNextPage, isFetchingNextPage, local, stations.length, locating])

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
        {!search && (
          <Link to="/departures" className="mb-gutter flex items-center gap-3 rounded-2xl bg-surface px-gutter py-row text-[17px] font-medium active:bg-fill">
            <LocationIcon className="h-5 w-5 text-accent" />
            <span className="min-w-0 flex-1">{t('stops.nearbyRow')}</span>
            <ChevronIcon className="h-4 w-4 shrink-0 text-secondary/60" />
          </Link>
        )}
        {isError && (
          <p className="p-6 text-center text-secondary">
            {t('nearby.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={refetch}>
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
        {!locating && (local || (!isPending && !isError)) && stations.length === 0 && !hasNextPage && (
          <p className="p-6 text-center text-secondary">{t('search.noStopMatch', { q: debounced })}</p>
        )}
        {(isPending || isFetchingNextPage) && <p className="p-6 text-center text-sm text-secondary">{t('common.loading')}</p>}
        {locating && <p className="p-6 text-center text-sm text-secondary">{t('nearby.finding')}</p>}
        <div ref={sentinel} />
      </main>
    </div>
  )
}
