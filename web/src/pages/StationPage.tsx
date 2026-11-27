import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import FavoriteSheet from '../components/FavoriteSheet'
import { BoardIcon, StarIcon, TimeOrderIcon } from '../components/Icons'
import { favoriteId, useFavorites, type FavoriteDraft } from '@gone/shared/favorites'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import AfterFilter, { useAfter } from '../components/AfterFilter'
import Alerts from '../components/Alerts'
import Departures, { MoreButton } from '../components/Departures'
import LineBoard from '../components/LineBoard'
import NavBar from '../components/NavBar'
import StationStops from '../components/StationStops'
import StopInfoCard from '../components/StopInfoCard'
import Timetable from '../components/Timetable'
import { ViewSwitch } from '../components/ViewToggle'
import { gql, STATION_QUERY, type StationDetails } from '@gone/shared/api'
import { recordVisit } from '@gone/shared/usage'
import { findCachedStation, stationKey } from '@gone/shared/prefetch'
import { useDepartures, useSteadyLimit } from '@gone/shared/useDepartures'
import { useDeparturesView } from '@gone/shared/departuresView'
import type { Departure } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { towardsOf } from '@gone/shared/favorites'

/**
 * A stop group (e.g. Széll Kálmán tér): every line at the top, departures
 * from the platform you arrived at (or all of them), then each platform,
 * then a small map. `:stationId` may also be any platform's stop id.
 */
export default function StationPage({ sheet: embed }: {
  /** Inside the map's sheet: the body only (the sheet holds the header card), with its own view of the query string */
  sheet?: { stationId: string; query?: string }
} = {}) {
  const t = useT()
  const routeParams = useParams()
  const stationId = embed?.stationId ?? routeParams.stationId ?? ''
  const [urlParams, setUrlParams] = useSearchParams()
  const [own, setOwn] = useState(() => new URLSearchParams(embed?.query))
  const params = embed ? own : urlParams
  const setParams: typeof setUrlParams = embed
    ? (next) => setOwn((p) => new URLSearchParams(typeof next === 'function' ? (next(new URLSearchParams(p)) as URLSearchParams) : (next as URLSearchParams)))
    : setUrlParams
  const navigate = useNavigate()
  const from = params.get('from')
  // Several lines picked together (Routes → long-press → Shared stops)
  const lineIds = (params.get('lines') ?? '').split(',').filter(Boolean)
  const lineSet = new Set(lineIds)

  const qc = useQueryClient()
  const query = useQuery({
    queryKey: stationKey(stationId),
    queryFn: () => gql<StationDetails>(STATION_QUERY, { id: stationId }),
    staleTime: 60 * 60_000,
    // Name and lines from whichever list you tapped it in, so the header is there at once
    placeholderData: () => {
      const cached = findCachedStation(qc, stationId)
      return cached ? ({ station: cached } as StationDetails) : undefined
    },
  })
  const station = query.data?.station
  const multi = lineIds.length > 0
  const servesLines = (s: { routes?: ({ routeId: string } | null)[] | null }) => !multi || (s.routes ?? []).some((r) => r && lineSet.has(r.routeId))
  useEffect(() => {
    if (station) recordVisit(`station:${station.stationId}`)
  }, [station])
  const platforms = (station?.stops ?? []).filter((s) => (s.routes ?? []).some(Boolean) && servesLines(s))
  const selectedLines = multi ? (station?.routes ?? []).filter((r): r is NonNullable<typeof r> => !!r && lineSet.has(r.routeId)) : []
  const fromPlatform = platforms.find((s) => s.stopId === from) ?? station?.stops?.find((s) => s.stopId === from)

  // As on iOS: one platform, or picked lines, can also be read as a timetable (?view=timetable)
  const timetableLines = (fromPlatform ? [fromPlatform] : multi ? platforms : []).flatMap((s) =>
    (s.routes ?? []).filter((r): r is NonNullable<typeof r> => !!r && (!multi || lineSet.has(r.routeId))).map((route) => ({ route, stopId: s.stopId })),
  )
  const canTimetable = timetableLines.length > 0
  const timetable = canTimetable && params.get('view') === 'timetable'
  const viewSwitch = (
    <span className="ml-auto">
      <ViewSwitch
        value={timetable ? 'timetable' : 'departures'}
        onChange={(v) => setParams((p) => (v === 'timetable' ? p.set('view', v) : p.delete('view'), p), { replace: true })}
      />
    </span>
  )

  const { has } = useFavorites()
  const [sheet, setSheet] = useState(false)
  const favStop = fromPlatform ?? (platforms.length === 1 ? platforms[0] : undefined)
  const favoriteOptions: FavoriteDraft[] = multi
    ? station && selectedLines.length > 0
      ? [
          {
            kind: 'lines' as const,
            routes: selectedLines,
            stationId: station.stationId,
            stopIds: fromPlatform ? [fromPlatform.stopId] : platforms.map((p) => p.stopId),
            from: fromPlatform?.stopId ?? null,
            name: fromPlatform?.name ?? station.name,
            headsigns: fromPlatform?.headsigns ?? [],
          },
        ]
      : []
    : favStop
    ? [
        {
          kind: 'stop' as const,
          stopId: favStop.stopId,
          stationId: station?.stationId ?? stationId,
          name: favStop.name ?? favStop.stopId,
          headsigns: favStop.headsigns ?? [],
          routes: (favStop.routes ?? []).filter((r) => r != null),
        },
        ...(favStop.routes ?? []).filter((r) => r != null).map((route) => ({
          kind: 'lineStop' as const,
          route,
          stopId: favStop.stopId,
          stationId: station?.stationId ?? stationId,
          stopName: favStop.name ?? favStop.stopId,
          // Where it goes from this platform
          headsign: towardsOf(favStop.headsigns),
        })),
      ]
    : // A whole stop group: saved as itself (opens this page as it is, no line filter); its card follows the group's current lines
      station && station.routes.some(Boolean)
      ? [
          {
            kind: 'station' as const,
            stationId: station.stationId,
            name: station.name,
            stopIds: platforms.map((p) => p.stopId),
            routes: station.routes.filter((r): r is NonNullable<typeof r> => !!r),
          },
        ]
      : []
  const favorite = favoriteOptions.some((o) => has(favoriteId(o)))

  // The selected stop (from ?from=) narrows the departures; none selected = every stop in the group
  const ids = from ? [from] : platforms.map((s) => s.stopId)
  const { after, picked } = useAfter()
  const arrivedOn = params.get('trip')
  // With ?from= the stop is already known, so departures load in parallel with the stop group (no waterfall)
  // A whole stop group shows more than one platform; each "Show more" adds 20
  const [more, setMore] = useState(0)
  // Show 20 for a whole stop group, 10 for one platform; fetch just enough spare (see useSteadyLimit)
  const limit = (from ? 10 : 20) + more * 20
  const [fetched, setFetched] = useState<Departure[] | undefined>()
  const fetchLimit = useSteadyLimit(limit, fetched, !!after)
  // Arrivals too: always on a terminus platform (nothing departs there), otherwise via the switch
  const terminus = !!fromPlatform && (fromPlatform.headsigns ?? []).length === 0 && (fromPlatform.routes ?? []).some(Boolean)
  const arrivals = terminus || params.get('arrivals') === '1'
  // A whole stop group shows a board (one row per line + direction) unless "Time order" is on
  const [savedView, saveView] = useDeparturesView()
  // A ?view= link wins; otherwise the view last picked (remembered across pages and visits)
  const urlView = params.get('view')
  const view = urlView === 'time' || urlView === 'timeline' ? 'timeline' : urlView === 'lines' ? 'lines' : savedView
  // A stop group served by a single line gains nothing from the per-line board (it would cap that line
  // at 4 times), so it always shows the full time order and no view switch
  const singleLine = (station?.routes ?? []).filter(Boolean).length <= 1
  const canBoard = !from && !multi && !singleLine
  const board = canBoard && view === 'lines'
  // A single platform always asks for arrivals (we don't know yet if it's a terminus when the request
  // starts, in parallel with the stop group); rows that end here are dropped below unless wanted
  const departures = useDepartures(ids, { perLine: board ? 4 : null, limit: board ? 300 : fetchLimit, enabled: !!station || !!from, after, routeIds: multi ? lineIds : null, arrivals: arrivals || !!from })
  const shownDepartures = useMemo(
    () => (departures.data?.departures ?? []).filter(
        // A trip calling at two platforms of the group shows once (its first stop here)
        (d, i, all) => (arrivals || !d.terminates) && all.findIndex((x) => x.tripId === d.tripId && x.serviceDate === d.serviceDate) === i,
      ),
    [departures.data, arrivals],
  )
  useEffect(() => setFetched(departures.data?.departures), [departures.data])

  return (
    <div className={embed ? '' : 'min-h-dvh'}>
      {!embed && <NavBar
        back={{ label: t('common.back') }}
        trailing={
          <>
            {favoriteOptions.length > 0 && (
              <button
              type="button"
              onClick={() => setSheet(true)}
              aria-label={t('common.favourites')}
              className={`rounded-md p-2 active:opacity-50 ${favorite ? 'text-accent' : 'text-label'}`}
            >
              <StarIcon filled={favorite} className="h-6 w-6" />
            </button>
            )}
          </>
        }
      />}
      <main className={embed ? 'space-y-section pt-section' : 'mx-auto max-w-2xl space-y-section px-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]'}>
        {/* The top bar's star, which a sheet has no bar for */}
        {embed && favoriteOptions.length > 0 && (
          <button type="button" onClick={() => setSheet(true)} className="flex items-center gap-2 px-1 text-[15px] font-medium text-accent">
            <StarIcon filled={favorite} className="h-5 w-5" />
            {t('common.favourites')}
          </button>
        )}
        {query.isPending && !embed && (
          // Shaped like the page: info card, then the departures card
          <>
            <div className="rounded-2xl bg-surface p-gutter">
              <div className="h-7 w-2/3 animate-pulse rounded-md bg-fill" />
              <div className="mt-2 h-4 w-1/2 animate-pulse rounded bg-fill" />
              <div className="mt-3 flex gap-1.5">
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} className="h-6 w-10 animate-pulse rounded-md bg-fill" />
                ))}
              </div>
            </div>
            <div className="space-y-2 rounded-2xl bg-surface p-gutter">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-lg bg-fill" />
              ))}
            </div>
          </>
        )}
        {query.isError && (
          <p className="p-6 text-center text-secondary">
            {t('station.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={() => query.refetch()}>
              {t('common.retry')}
            </button>
          </p>
        )}

        {station && (
          <>
            {embed ? null : multi && !fromPlatform ? (
              <StopInfoCard
                name={station.name}
                note={
                  platforms.length > 1
                    ? t('station.platformsNote', { n: platforms.length })
                    : t('station.samePlatform')
                }
                routes={selectedLines}
                recolor={timetable}
              />
            ) : fromPlatform ? (
              <StopInfoCard
                name={fromPlatform.name ?? station.name}
                headsigns={fromPlatform.headsigns}
                routes={(fromPlatform.routes ?? []).filter((r): r is NonNullable<typeof r> => r != null && servesLines({ routes: [r] }))}
                recolor={timetable}
              />
            ) : (
              <StopInfoCard
                name={station.name}
                note={t('station.groupNote', { n: platforms.length })}
                routes={station.routes}
                // Whole group: kinds of transport as pictograms, not dozens of badges
                compact
              />
            )}

            <Alerts
              routeIds={multi ? lineIds : (fromPlatform?.routes ?? station.routes).filter((r) => r != null).map((r) => r!.routeId)}
              stopIds={fromPlatform ? [fromPlatform.stopId] : platforms.map((p) => p.stopId)}
            />

            <section className="space-y-2">
              {timetable ? (
                <>
                  <h2 className="flex items-center gap-2 px-1 pb-heading text-xl font-bold">
                    {t('departures.title')}
                    {viewSwitch}
                  </h2>
                  <Timetable lines={timetableLines} />
                </>
              ) : (
              <Departures
                reference={picked}
                toolbar={
                  <AfterFilter
                    stopIds={ids}
                    routeIds={multi ? lineIds : null}
                    hideEarlier={board}
                    extra={
                      <>
                      {!terminus && (
                        <button
                          type="button"
                          aria-pressed={arrivals}
                          onClick={() =>
                            setParams(
                              (p) => {
                                if (arrivals) p.delete('arrivals')
                                else p.set('arrivals', '1')
                                return p
                              },
                              { replace: true },
                            )
                          }
                          className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium ${arrivals ? 'bg-accent text-white' : 'bg-fill'}`}
                        >
                          {t('departures.showArrivals')}
                        </button>
                      )}
                      </>
                    }
                  />
                }
                board={board && shownDepartures.length > 0 ? <LineBoard reference={picked} departures={shownDepartures} stationPath={`/stations/${encodeURIComponent(station.stationId)}`} /> : undefined}
                show={limit}
                footer={!board && (departures.data?.departures.length ?? 0) >= fetchLimit ? <MoreButton onClick={() => setMore((m) => m + 1)} /> : null}
                includePast={!!after}
                highlightTrip={arrivedOn}
                // The view switch (board / time order) sits by the heading, so the toolbar only holds time controls
                title={
                  canBoard ? (
                    <>
                      {t('departures.title')}
                      {/* Two plain icons; the chosen view is accent-coloured with a dot under it that slides across */}
                      <span role="group" aria-label={t('departures.view')} className="relative ml-auto flex items-center gap-1">
                        {/* Left to right as on iOS: time order (menu), lines board (square-half) */}
                        {([['time', TimeOrderIcon, t('departures.viewTime')], ['board', BoardIcon, t('departures.viewLines')]] as const).map(([v, Icon, label]) => {
                          const on = (v === 'board') === board
                          return (
                            <button
                              key={v}
                              type="button"
                              aria-label={label}
                              title={label}
                              aria-pressed={on}
                              onClick={() => {
                                saveView(v === 'time' ? 'timeline' : 'lines')
                                // Drop a ?view= from a link, so the remembered choice applies from now on
                                if (urlView) setParams((p) => (p.delete('view'), p), { replace: true })
                              }}
                              className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors active:bg-fill ${on ? 'text-accent' : 'text-secondary/70'}`}
                            >
                              <Icon className="h-5 w-5" />
                            </button>
                          )
                        })}
                        <span
                          aria-hidden
                          className="absolute -bottom-1 left-[14px] h-1 w-1 rounded-full bg-accent transition-transform duration-300 ease-[cubic-bezier(0.3,0.9,0.3,1)]"
                          style={{ transform: board ? 'translateX(36px)' : 'translateX(0)' }}
                        />
                      </span>
                    </>
                  ) : canTimetable ? (
                    <>
                      {t('departures.title')}
                      {viewSwitch}
                    </>
                  ) : undefined
                }
                departures={shownDepartures}
                isPending={departures.isPending}
                error={departures.isError}
                onRetry={() => departures.refetch()}
              />
              )}
            </section>

            <StationStops
              id={station.stationId}
              current={from}
              showTerminus={!!arrivedOn}
              lines={multi ? lineIds : undefined}
              onSelect={(stopId) => {
                // The sheet's header belongs to what was tapped on the map: another platform opens as its page
                if (embed) return navigate(`/stations/${encodeURIComponent(station.stationId)}?from=${encodeURIComponent(stopId ?? '')}`)
                // Opens that stop as a new view (slides in, Back returns). The chosen
                // time (?after / ?at) is kept so checking a connection still works.
                setParams((p) => {
                  if (stopId && stopId !== from) p.set('from', stopId)
                  else p.delete('from')
                  p.delete('trip')
                  p.delete('earlier')
                  return p
                })
              }}
            />
          </>
        )}
      </main>
      {sheet && <FavoriteSheet options={favoriteOptions} onClose={() => setSheet(false)} />}
    </div>
  )
}
