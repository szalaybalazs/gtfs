import { LineMarks } from '../components/LineMarks'
import { useEffect, useMemo, useState } from 'react'
import { useParams, useSearchParams } from 'react-router'
import AfterFilter, { useAfter } from '../components/AfterFilter'
import Alerts from '../components/Alerts'
import Departures, { MoreButton } from '../components/Departures'
import { LocationIcon, StarIcon, SwapIcon } from '../components/Icons'
import NavBar from '../components/NavBar'
import RouteBadge from '../components/RouteBadge'
import StationStops from '../components/StationStops'
import SideColumn from '../components/SideColumn'
import StopPicker from '../components/StopPicker'
import Timetable from '../components/Timetable'
import { useView, ViewSwitch } from '../components/ViewToggle'
import FavoriteDialog from '../components/FavoriteDialog'
import { favoriteId, useFavorites, type FavoriteDraft } from '@gone/shared/favorites'
import { formatDistance, hex } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { useLine } from '@gone/shared/linesAndTrips'
import { recordVisit } from '@gone/shared/usage'
import { useDepartures } from '@gone/shared/useDepartures'
import { chooseStop, lineDepartures, lineRequest } from '@gone/shared/routePage'
import { useLastDeparture } from '@gone/shared/useLastDeparture'
import { useGeolocation } from '../lib/useGeolocation'

export default function RouteDetailsPage() {
  const t = useT()
  const { routeId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const dirParam = params.has('dir') ? Number(params.get('dir')) : null
  const stopParam = params.get('stop')
  const [view, setView] = useView()
  const location = useGeolocation(true)
  const { has } = useFavorites()
  useEffect(() => recordVisit(`route:${routeId}`), [routeId])
  const [saving, setSaving] = useState(false)

  // From the stored schedule at once (also offline), then the API's answer
  const { query: routeQuery, route } = useLine(routeId)
  const directions = useMemo(() => route?.directions ?? [], [route])
  const choice = chooseStop(directions, dirParam, stopParam, location.coords)
  const direction = choice?.direction
  const stop = choice?.stop

  const { after, picked } = useAfter()
  const arrivedOn = useSearchParams()[0].get('trip')
  // Everything on this line in the next 90 minutes (filtered by line on the server); a sparse line's next 5 instead (the
  // rest of the day, or tomorrow morning's). Each "Show more" adds 90 minutes and 5 rows (as iOS)
  const [more, setMore] = useState(0)
  // Another stop or chosen time on the same page starts from the first rows again ("Earlier" doesn't)
  const listKey = `${stop?.stopId ?? ''}|${picked?.getTime() ?? ''}`
  const [moreFor, setMoreFor] = useState(listKey)
  if (moreFor !== listKey) {
    setMoreFor(listKey)
    setMore(0)
  }
  const departuresQuery = useDepartures(stop ? [stop.stopId] : [], { ...lineRequest(more), after, routeIds: [routeId] })
  const last = useLastDeparture(stop ? [stop.stopId] : [], [routeId], !after && !!stop)
  const { departures, hasMore } = lineDepartures(departuresQuery.data?.departures ?? [], route?.routeId ?? routeId, directions, direction, picked?.getTime() ?? Date.now(), more)

  const setParam = (changes: Record<string, string | null>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(changes)) v == null ? p.delete(k) : p.set(k, v)
        return p
      },
      { replace: true },
    )

  const changeDirection = (dir: number) => {
    // Keep the same place when switching direction: each direction usually has its own platform, matched by name
    const target = directions.find((d) => d.directionId === dir)
    if (!target) return
    // Same place by name, unless that is where the new direction ends (e.g.
    // swapping at a terminus): then start from the new direction's first stop
    const departing = target.stops.slice(0, -1)
    const match = departing.find((s) => s.name === stop?.name) ?? target.stops[0]
    setParam({ dir: String(dir), stop: match?.stopId ?? null })
  }

  const otherDirection = directions.find((d) => d.directionId !== direction?.directionId)
  const favoriteOptions: FavoriteDraft[] = route
    ? [
        ...(stop && direction
          ? [{ kind: 'lineStop' as const, route, stopId: stop.stopId, stationId: stop.stopId, stopName: stop.name ?? stop.stopId, headsign: direction.headsign }]
          : []),
        { kind: 'line' as const, route },
      ]
    : []
  const favorite = favoriteOptions.some((o) => has(favoriteId(o)))

  const hint =
    choice?.reason === 'nearest'
      ? t('route.nearest', { d: formatDistance(choice.metres!) })
      : location.loading
        ? t('route.finding')
        : choice?.reason === 'first'
          ? (location.error ?? '')
          : ''

  return (
    <div className="min-h-dvh">
      <NavBar
        back={{ to: '/routes', label: t('nav.routes') }}
        leading={route && <RouteBadge route={route} size="lg" onCanvas />}
        trailing={
          route && (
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
        {!route && routeQuery.isError && (
          <p className="p-5 text-center text-secondary">
            {t('route.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={() => routeQuery.refetch()}>
              {t('common.retry')}
            </button>
          </p>
        )}
        {!route && routeQuery.isPending && <div className="h-32 animate-pulse rounded-card bg-surface" />}

        <div className="two-col">
        <div className="space-y-section">
        {route && direction && stop && (
          <section className="space-y-2">
            <div className="rounded-card bg-surface p-gutter">
              <h1 className="text-title font-bold">{route.desc ?? route.longName}</h1>
              {/* BKK legend marks for the line: low-floor, circular, on request, front door, replacement */}
              <LineMarks flags={route.flags} className="mt-1.5 text-section text-secondary" />
              {hint && <p className="mt-1 text-body text-secondary">{hint}</p>}
            </div>
            <div className="flex gap-2">
              <StopPicker
                stops={direction.stops.slice(0, -1) /* not the last stop: nothing departs there */}
                value={stop}
                color={hex(route.color, 'var(--color-secondary)')}
                onChange={(id) => setParam({ dir: String(direction.directionId), stop: id })}
              />
              {choice.reason === 'chosen' && (
                <button
                  type="button"
                  onClick={() => {
                    setParam({ dir: null, stop: null })
                    location.request()
                  }}
                  aria-label={t('route.nearestStop')}
                  className="flex w-12 shrink-0 items-center justify-center rounded-card bg-surface text-accent active:opacity-50"
                >
                  <LocationIcon className="h-5 w-5" />
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={!otherDirection}
              onClick={() => otherDirection && changeDirection(otherDirection.directionId)}
              className="flex w-full items-center gap-3 rounded-card bg-surface px-gutter list-row text-left hover:bg-fill/60 active:bg-fill disabled:hover:bg-surface disabled:active:bg-surface"
            >
              <span className="w-[4.5rem] shrink-0 text-secondary">{t('route.towards')}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{direction.headsign}</span>
              {otherDirection && <SwapIcon className="h-5 w-5 shrink-0" aria-label={t('route.swap')} />}
            </button>
          </section>
        )}

        {route && <Alerts routeIds={[routeId]} />}

        {route && stop && (
          <>
            <section className="space-y-heading">
            <h2 className="flex items-center justify-between px-1 text-section font-bold">
              {t('departures.title')}
              <ViewSwitch value={view} onChange={setView} />
            </h2>
                {view === 'departures' ? (
              <Departures
                reference={picked}
                toolbar={<AfterFilter stopIds={stop ? [stop.stopId] : []} routeIds={[routeId]} />}
                includePast={!!after}
                highlightTrip={arrivedOn}
                title={null}
                last={last}
                departures={departures}
                footer={hasMore ? <MoreButton onClick={() => setMore((m) => m + 1)} /> : null}
                empty={t('route.empty')}
                isPending={departuresQuery.isPending}
                error={departuresQuery.isError}
                onRetry={() => departuresQuery.refetch()}
              />
            ) : (
              <Timetable lines={[{ route, stopId: stop.stopId }]} />
            )}
            </section>
          </>
        )}

        </div>
        <SideColumn>{stop && <StationStops id={stop.stopId} current={stop.stopId} />}</SideColumn>
        </div>
      </main>
      {saving && <FavoriteDialog options={favoriteOptions} onClose={() => setSaving(false)} />}
    </div>
  )
}
