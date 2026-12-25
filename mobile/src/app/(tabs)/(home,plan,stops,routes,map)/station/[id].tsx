import type { Departure, StationDetails } from '@gone/shared/api'
import { useArrived } from '../../../../lib/useStaged'
import { useDeparturesView } from '@gone/shared/departuresView'
import { favoriteId, useFavorites } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { stationHasMore, stationHours, stationRows } from '@gone/shared/lookAhead'
import { fetchStation, findCachedStation, stationKey } from '@gone/shared/prefetch'
import { shownStationDepartures, stationModel } from '@gone/shared/stationPage'
import { recordVisit } from '@gone/shared/usage'
import { useDepartures, useSteadyLimit } from '@gone/shared/useDepartures'
import { useLastDeparture } from '@gone/shared/useLastDeparture'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { Text } from '../../../../components/Text'
import AfterFilter, { ToolbarChip, useAfter } from '../../../../components/AfterFilter'
import { AlertsBanner } from '../../../../components/Alerts'
import DeparturesCard, { MoreButton } from '../../../../components/DeparturesCard'
import FavoriteSheet from '../../../../components/FavoriteSheet'
import Header from '../../../../components/Header'
import { SkeletonRows, StationSkeleton } from '../../../../components/Skeleton'
import { BoardIcon, StarIcon, TimeOrderIcon } from '../../../../components/Icons'
import LineBoard from '../../../../components/LineBoard'
import { Message, Section } from '../../../../components/Screen'
import StationStops from '../../../../components/StationStops'
import StopInfoCard from '../../../../components/StopInfoCard'
import Timetable from '../../../../components/Timetable'
import ViewSwitch, { TimetableSwitch } from '../../../../components/ViewSwitch'
import { markFresh } from '../../../../platform'
import { HEADED, ICON, SPACE, TYPE, useColors } from '../../../../theme'
import { openPage } from '../../../../lib/openPage'

type Params = { id: string; from?: string; lines?: string; view?: string; arrivals?: string; trip?: string; after?: string; at?: string; earlier?: string }

/**
 * A stop group (e.g. Széll Kálmán tér), as web's StationPage: every line at the top, departures from the platform you
 * arrived at (or all of them; as a line board or in time order), then each platform, then a small map. `id` may also
 * be any platform's stop id. Params: from (a platform), lines (comma list: several lines picked together), view
 * (timetable / time / lines), arrivals=1, trip (the trip you arrived on).
 */
export default function StationPage() {
  const t = useT()
  const c = useColors()
  const params = useLocalSearchParams<Params>()
  const stationId = params.id ?? ''
  const from = params.from || null
  const linesParam = params.lines ?? ''
  const lineIds = useMemo(() => linesParam.split(',').filter(Boolean), [linesParam])

  const qc = useQueryClient()
  const query = useQuery({
    queryKey: stationKey(stationId),
    queryFn: () => fetchStation(stationId),
    staleTime: 60 * 60_000,
    // Name and lines from whichever list you tapped it in, so the header is there at once
    placeholderData: () => {
      const cached = findCachedStation(qc, stationId)
      return cached ? ({ station: cached } as StationDetails) : undefined
    },
  })
  const station = query.data?.station
  const model = useMemo(() => stationModel(station, stationId, from, lineIds), [station, stationId, from, lineIds])
  const { multi, platforms, selectedLines, fromPlatform, timetableLines, canTimetable, favoriteOptions, canBoard, terminus, ids, servesLines } = model
  useEffect(() => {
    if (station) recordVisit(`station:${station.stationId}`)
  }, [station])

  const timetable = canTimetable && params.view === 'timetable'
  const { has } = useFavorites()
  const [sheet, setSheet] = useState(false)
  const arrived = useArrived()
  // Filled only when the page itself is saved (the first option), not when one line from this platform is
  const favorite = favoriteOptions.length > 0 && has(favoriteId(favoriteOptions[0]))

  const { after, picked, raw } = useAfter()
  const arrivedOn = params.trip || null
  // Show 20 for a whole stop group, 10 for one platform; each "Show more" adds 20 and looks an hour further ahead (as iOS)
  const [more, setMore] = useState(0)
  // Another stop or time in the same page: back to the first rows
  useEffect(() => setMore(0), [stationId, from, params.after])
  const limit = stationRows(!!from, more)
  const [fetched, setFetched] = useState<Departure[] | undefined>()
  const fetchLimit = useSteadyLimit(limit, fetched, !!after)
  // Arrivals too: always on a terminus platform (nothing departs there), otherwise via the switch
  const arrivals = terminus || params.arrivals === '1'
  // A whole stop group shows a board (one row per line + direction) unless "Timeline" is on; a view= param wins
  const [savedView, saveView] = useDeparturesView()
  const urlView = params.view
  const view = urlView === 'time' || urlView === 'timeline' ? 'timeline' : urlView === 'lines' ? 'lines' : savedView
  const board = canBoard && view === 'lines'
  // A single platform always asks for arrivals (we don't know yet if it's a terminus when the request starts, in
  // parallel with the stop group); rows that end here are dropped below unless wanted
  const departures = useDepartures(ids, {
    perLine: board ? 4 : null,
    limit: board ? 300 : fetchLimit,
    enabled: !!station || !!from,
    after,
    routeIds: multi ? lineIds : null,
    arrivals: arrivals || !!from,
    // Sparse lines (trains): the next ones even when they are tomorrow's
    atLeast: 10,
    hours: stationHours(more),
  })
  const lastOne = useLastDeparture(ids, multi ? lineIds : null, !after)
  const shown = useMemo(() => shownStationDepartures(departures.data?.departures ?? [], arrivals), [departures.data, arrivals])
  useEffect(() => setFetched(departures.data?.departures), [departures.data])

  // The real times' age: not over the timetable or a chosen time
  const updated = timetable || picked ? null : departures.data?.updated

  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    markFresh()
    await qc.refetchQueries({ type: 'active' })
    setRefreshing(false)
  }

  const timetableSwitch = (
    <TimetableSwitch value={timetable ? 'timetable' : 'departures'} onChange={(v) => router.setParams({ view: v === 'timetable' ? v : undefined })} />
  )
  const boardSwitch = (
    <ViewSwitch
      value={board ? 'lines' : 'timeline'}
      options={[
        // Left to right as on iOS and web: time order, lines board
        { value: 'timeline', icon: TimeOrderIcon, label: t('departures.viewTime') },
        { value: 'lines', icon: BoardIcon, label: t('departures.viewLines') },
      ]}
      onChange={(v) => {
        saveView(v)
        // Drop a view= from a link, so the remembered choice applies from now on
        if (urlView) router.setParams({ view: undefined })
      }}
    />
  )

  const star =
    favoriteOptions.length > 0 ? (
      <Pressable onPress={() => setSheet(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('common.favourites')} style={({ pressed }) => ({ padding: SPACE.s, opacity: pressed ? 0.5 : 1 })}>
        <StarIcon filled={favorite} size={ICON.l} color={favorite ? c.accent : c.label} />
      </Pressable>
    ) : null

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header trailing={star} />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: SPACE.s, paddingBottom: SPACE.xl, gap: SPACE.gutter }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {query.isPending && (
          <StationSkeleton />
        )}
        {query.isError && !station && (
          <Message>
            {t('station.loadError')}{' '}
            <Text onPress={() => query.refetch()} style={{ color: c.accent, fontWeight: '500' }}>
              {t('common.retry')}
            </Text>
          </Message>
        )}

        {station && (
          <>
            {multi && !fromPlatform ? (
              <StopInfoCard
                name={station.name}
                note={platforms.length > 1 ? t('station.platformsNote', { n: platforms.length }) : t('station.samePlatform')}
                routes={selectedLines}
                updated={updated}
              />
            ) : fromPlatform ? (
              <StopInfoCard
                name={fromPlatform.name ?? station.name}
                headsigns={fromPlatform.headsigns}
                routes={(fromPlatform.routes ?? []).filter((r): r is NonNullable<typeof r> => r != null && servesLines({ routes: [r] }))}
                updated={updated}
              />
            ) : (
              // Whole group: kinds of transport as pictograms, not dozens of badges
              <StopInfoCard name={station.name} note={t('station.groupNote', { n: platforms.length })} routes={station.routes} compact updated={updated} />
            )}

            <AlertsBanner routeIds={model.alertRouteIds} stopIds={model.alertStopIds} />

            {!arrived ? (
              <Section title={t('departures.title')}>
                <SkeletonRows />
              </Section>
            ) : timetable ? (
              <View style={HEADED}>
                <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.xs, paddingBottom: SPACE.s }}>
                  <Text style={{ flex: 1, color: c.label, ...TYPE.section }}>{t('departures.title')}</Text>
                  {timetableSwitch}
                </View>
                <Timetable lines={timetableLines} />
              </View>
            ) : (
              <DeparturesCard
                hours
                title={t('departures.title')}
                trailing={canBoard ? boardSwitch : canTimetable ? timetableSwitch : undefined}
                reference={picked}
                toolbar={
                  <AfterFilter
                    stopIds={ids}
                    routeIds={multi ? lineIds : null}
                    hideEarlier={board}
                    arrivals={arrivals}
                    extra={
                      !terminus ? (
                        <ToolbarChip label={t('departures.showArrivals')} on={arrivals} onPress={() => router.setParams({ arrivals: arrivals ? undefined : '1' })} />
                      ) : undefined
                    }
                  />
                }
                board={board ? <LineBoard departures={shown} stationId={station.stationId} reference={picked} carry={raw} /> : undefined}
                show={limit}
                footer={!board && stationHasMore(departures.data?.departures.length ?? 0, fetchLimit, more) ? <MoreButton onPress={() => setMore((m) => m + 1)} /> : null}
                includePast={!!after}
                highlightTrip={arrivedOn}
                last={lastOne}
                departures={shown}
                isPending={departures.isPending}
                error={departures.isError}
                onRetry={() => departures.refetch()}
              />
            )}

            {arrived && <StationStops
              station={station}
              current={from}
              showTerminus={!!arrivedOn}
              lines={multi ? lineIds : undefined}
              onSelect={(stopId) => {
                // Another platform opens as a new page (Back returns); the chosen time is kept so checking a
                // connection still works, the arrived-on trip and "Earlier" are not
                const next: Record<string, string> = { id: station.stationId }
                if (stopId && stopId !== from) next.from = stopId
                if (linesParam) next.lines = linesParam
                if (params.view) next.view = params.view
                if (params.arrivals) next.arrivals = params.arrivals
                if (raw.after) next.after = raw.after
                if (raw.at) next.at = raw.at
                openPage({ pathname: '/station/[id]', params: next })
              }}
            />}
          </>
        )}
      </ScrollView>
      {sheet && <FavoriteSheet options={favoriteOptions} onClose={() => setSheet(false)} />}
    </View>
  )
}
