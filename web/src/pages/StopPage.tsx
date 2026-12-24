import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import FavoriteDialog from '../components/FavoriteDialog'
import { StarIcon } from '../components/Icons'
import { favoriteId, useFavorites } from '@gone/shared/favorites'
import { stopFavoriteOptions } from '@gone/shared/stationPage'
import { Link, useParams, useSearchParams } from 'react-router'
import AfterFilter, { useAfter } from '../components/AfterFilter'
import Alerts from '../components/Alerts'
import Departures, { MoreButton } from '../components/Departures'
import { ChevronIcon } from '../components/Icons'
import NavBar from '../components/NavBar'
import SideColumn from '../components/SideColumn'
import StopDetailsCard from '../components/StopDetails'
import StopInfoCard from '../components/StopInfoCard'
import Timetable from '../components/Timetable'
import { useView, ViewSwitch } from '../components/ViewToggle'
import { gql, STOP_QUERY, type StopDetails } from '@gone/shared/api'
import { recordVisit } from '@gone/shared/usage'
import { stationHasMore, stationHours, stationRows } from '@gone/shared/lookAhead'
import { useDepartures, useSteadyLimit } from '@gone/shared/useDepartures'
import type { Departure } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { useLastDeparture } from '@gone/shared/useLastDeparture'

/** One platform: its lines, then departures or the combined timetable. */
export default function StopPage() {
  const t = useT()
  const { stopId = '' } = useParams()
  const [view, setView] = useView()

  const query = useQuery({
    queryKey: ['stop', stopId],
    queryFn: () => gql<StopDetails>(STOP_QUERY, { stopId }),
    staleTime: 60 * 60_000,
  })
  const stop = query.data?.stop
  // Visits count towards the stop's group, which is what search lists
  useEffect(() => recordVisit(`station:${stopId}`), [stopId])
  const routes = (stop?.routes ?? []).filter((r) => r != null)
  const { after, picked } = useAfter()
  const arrivedOn = useSearchParams()[0].get('trip')
  const { has } = useFavorites()
  const [saving, setSaving] = useState(false)
  const favoriteOptions = stop ? stopFavoriteOptions(stop, stopId) : []
  // Filled only when the page itself is saved (the first option), not when one line from here is
  const favorite = favoriteOptions.length > 0 && has(favoriteId(favoriteOptions[0]))

  const [more, setMore] = useState(0)
  // One stop: show 10, fetch just enough spare (see useSteadyLimit)
  const limit = stationRows(true, more)
  const [fetched, setFetched] = useState<Departure[] | undefined>()
  const fetchLimit = useSteadyLimit(limit, fetched, !!after)
  const departures = useDepartures([stopId], { limit: fetchLimit, after, atLeast: 10, hours: stationHours(more) })
  const last = useLastDeparture([stopId], null, !after)
  useEffect(() => setFetched(departures.data?.departures), [departures.data])

  return (
    <div className="min-h-dvh">
      <NavBar
        back={{ label: t('common.back') }}
        trailing={
          favoriteOptions.length > 0 && (
            <>
              <button
              type="button"
              onClick={() => setSaving(true)}
              aria-label={t('common.favourites')}
              className={`rounded-small p-2 active:opacity-50 ${favorite ? 'text-accent' : 'text-label'}`}
            >
              <StarIcon filled={favorite} className="h-6 w-6" />
              </button>
            </>
          )
        }
      />
      <main className="page space-y-section pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        {query.isPending && <div className="h-24 animate-pulse rounded-card bg-surface" />}
        {query.isError && (
          <p className="p-5 text-center text-secondary">
            {t('station.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={() => query.refetch()}>
              {t('common.retry')}
            </button>
          </p>
        )}

        {stop && (
          <div className="two-col">
            <div className="space-y-section">
            <div className="space-y-3">
              <StopInfoCard
                name={stop.name ?? stopId}
                headsigns={stop.headsigns}
                routes={routes}
                // None over the timetable view or a chosen time
                updated={view === 'departures' && !picked ? departures.data?.updated : null}
              />
              <Link
                to={`/stations/${encodeURIComponent(stopId)}?from=${encodeURIComponent(stopId)}`}
                className="flex items-center justify-between rounded-card bg-surface px-gutter list-row hover:bg-fill/60 active:bg-fill"
              >
                <span className="text-secondary">
                  {t.rich('stop.everythingAt', { name: <span className="font-medium text-label">{stop.name}</span> })}
                </span>
                <ChevronIcon className="h-4 w-4 text-secondary/60" />
              </Link>
            </div>

            <Alerts routeIds={routes.map((r) => r.routeId)} stopIds={[stopId]} />

            {routes.length === 0 ? (
              <p className="p-5 text-center text-secondary">{t('stop.noLines')}</p>
            ) : (
              <>
                <section className="space-y-heading">
                <h2 className="flex items-center justify-between px-1 text-section font-bold">
                  {t('departures.title')}
                  <ViewSwitch value={view} onChange={setView} />
                </h2>
                {view === 'departures' ? (
                  <Departures
                    hours
                    reference={picked}
                    toolbar={<AfterFilter stopIds={[stopId]} />}
                    show={limit}
                    last={last}
                footer={stationHasMore(departures.data?.departures.length ?? 0, fetchLimit, more) ? <MoreButton onClick={() => setMore((m) => m + 1)} /> : null}
                includePast={!!after}
                highlightTrip={arrivedOn}
                    title={null}
                    departures={departures.data?.departures ?? []}
                    isPending={departures.isPending}
                    error={departures.isError}
                    onRetry={() => departures.refetch()}
                  />
                ) : (
                  <Timetable lines={routes.map((route) => ({ route, stopId }))} />
                )}
                </section>
              </>
            )}
            </div>
            <SideColumn>
              <StopDetailsCard stop={stop} />
            </SideColumn>
          </div>
        )}
      </main>
      {saving && <FavoriteDialog options={favoriteOptions} onClose={() => setSaving(false)} />}
    </div>
  )
}
