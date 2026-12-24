import { useQueries, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { ChevronIcon } from '../components/Icons'
import NavBar from '../components/NavBar'
import RouteBadge from '../components/RouteBadge'
import { gql, ROUTE_QUERY, SHARED_STATIONS_QUERY, type RouteDetails, type SharedStation, type SharedStations } from '@gone/shared/api'
import { formatDistance } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { platformNote, stationLinesUrl } from '@gone/shared/routesList'
import { useGeolocation } from '../lib/useGeolocation'

/**
 * Several lines picked on the Routes page (long-press). Lines can only share a
 * departures board where they actually meet, so this lists the stop groups
 * they have in common: all of them first, then places only some share,
 * nearest first. A stop group may have separate platforms per line; the
 * board then shows all of them, and tapping a platform narrows it.
 */
export default function LinesPage() {
  const t = useT()
  const [params] = useSearchParams()
  const ids = (params.get('ids') ?? '').split(',').filter(Boolean).slice(0, 12)
  const location = useGeolocation(true)

  const routes = useQueries({
    queries: ids.map((routeId) => ({
      queryKey: ['route', routeId],
      queryFn: () => gql<RouteDetails>(ROUTE_QUERY, { routeId }),
      staleTime: 60 * 60_000,
    })),
  })
    .map((q) => q.data?.route)
    .filter((r): r is NonNullable<typeof r> => !!r)

  const coords = location.coords
  const query = useQuery({
    // Rounded so a GPS jitter doesn't refetch
    queryKey: ['sharedStations', ids, coords && [coords.lat.toFixed(3), coords.lon.toFixed(3)]],
    queryFn: () => gql<SharedStations>(SHARED_STATIONS_QUERY, { routeIds: ids, lat: coords?.lat, lon: coords?.lon }),
    enabled: ids.length >= 2,
    staleTime: 60 * 60_000,
    // Keep the list on screen when the location arrives and it re-sorts
    placeholderData: (prev) => prev,
  })
  const shared = query.data?.sharedStations ?? []
  // Lines as the server resolved them (duplicate or variant ids in the URL count once)
  const lineCount = routes.length >= 2 ? new Set(routes.map((r) => r.routeId)).size : ids.length
  const all = shared.filter((s) => s.routes.length >= lineCount)
  const some = shared.filter((s) => s.routes.length < lineCount)

  return (
    <div className="min-h-dvh">
      <NavBar title={t('lines.title')} back={{ label: t('nav.routes') }} />
      <main className="page space-y-section pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        <div className="flex max-w-2xl flex-wrap gap-1.5 rounded-card bg-surface p-gutter">
          {routes.map((r) => (
            <RouteBadge key={r.routeId} route={r} fit />
          ))}
          {routes.length === 0 && <span className="text-secondary">…</span>}
        </div>

        {ids.length < 2 && <p className="p-5 text-center text-secondary">{t('lines.pickTwo')}</p>}
        {query.isPending && ids.length >= 2 && <div className="h-40 animate-pulse rounded-card bg-surface" />}
        {query.isError && (
          <p className="p-5 text-center text-secondary">
            {t('lines.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={() => query.refetch()}>
              {t('common.retry')}
            </button>
          </p>
        )}

        {query.isSuccess && shared.length === 0 && (
          <p className="p-5 text-center text-secondary">{t('lines.never')}</p>
        )}

        {all.length > 0 && (
          <Section title={lineCount === 2 ? t('lines.bothStopAt') : t('lines.allStopAt', { n: lineCount })} items={all} />
        )}
        {some.length > 0 && <Section title={all.length ? t('lines.someOfLines') : t('lines.onlySomeMeet')} items={some} showLines />}
      </main>
    </div>
  )
}

function Section({ title, items, showLines }: { title: string; items: SharedStation[]; showLines?: boolean }) {
  const t = useT()
  return (
    <section className="max-w-2xl">
      <h2 className="px-1 pb-heading text-section font-bold">{title}</h2>
      <ul className="divide-y divide-separator overflow-hidden rounded-card bg-surface">
        {items.map(({ station, routes, distance }) => (
          <li key={station.stationId}>
            <Link to={stationLinesUrl('/stations', station.stationId, routes.map((r) => r.routeId))} className="flex items-center gap-3 px-gutter list-row hover:bg-fill/60 active:bg-fill">
              <div className="min-w-0 flex-1">
                <p className="truncate text-row font-semibold">
                  {station.name}
                  {distance != null && <span className="ml-2 font-normal text-secondary">{formatDistance(distance)}</span>}
                </p>
                <p className="truncate text-note text-secondary">{platformNote(station.stops ?? [], routes, t)}</p>
                {showLines && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {routes.map((r) => (
                      <RouteBadge key={r.routeId} route={r} fit />
                    ))}
                  </div>
                )}
              </div>
              <ChevronIcon className="h-4 w-4 shrink-0 text-secondary/60" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
