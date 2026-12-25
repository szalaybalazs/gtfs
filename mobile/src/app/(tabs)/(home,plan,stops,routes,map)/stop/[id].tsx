import { useArrived } from '../../../../lib/useStaged'
import { gql, STOP_QUERY, type Departure, type StopDetails } from '@gone/shared/api'
import { favoriteId, useFavorites } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { stopFavoriteOptions } from '@gone/shared/stationPage'
import { recordVisit } from '@gone/shared/usage'
import { stationHasMore, stationHours, stationRows } from '@gone/shared/lookAhead'
import { useDepartures, useSteadyLimit } from '@gone/shared/useDepartures'
import { useLastDeparture } from '@gone/shared/useLastDeparture'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { Text } from '../../../../components/Text'
import AfterFilter, { useAfter } from '../../../../components/AfterFilter'
import { AlertsBanner } from '../../../../components/Alerts'
import DeparturesCard, { MoreButton } from '../../../../components/DeparturesCard'
import FavoriteSheet from '../../../../components/FavoriteSheet'
import Header from '../../../../components/Header'
import { StarIcon } from '../../../../components/Icons'
import { Message, Section } from '../../../../components/Screen'
import { StopDetailsCard } from '../../../../components/StationStops'
import StopInfoCard from '../../../../components/StopInfoCard'
import Timetable from '../../../../components/Timetable'
import { TimetableSwitch } from '../../../../components/ViewSwitch'
import { markFresh } from '../../../../platform'
import { HEADED, ICON, RADIUS, ROW, SPACE, TYPE, useColors } from '../../../../theme'
import Chevron from '../../../../components/Chevron'
import { openPage } from '../../../../lib/openPage'

/** One platform (web's StopPage): its lines, then departures or the combined timetable (view=timetable). */
export default function StopPage() {
  const t = useT()
  const c = useColors()
  const params = useLocalSearchParams<{ id: string; view?: string; trip?: string }>()
  const stopId = params.id ?? ''
  const view = params.view === 'timetable' ? 'timetable' : 'departures'
  const setView = (v: 'departures' | 'timetable') => router.setParams({ view: v === 'timetable' ? v : undefined })

  const qc = useQueryClient()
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
  const arrivedOn = params.trip || null
  const { has } = useFavorites()
  const [sheet, setSheet] = useState(false)
  const arrived = useArrived()
  const favoriteOptions = stop ? stopFavoriteOptions(stop, stopId) : []
  // Filled only when the platform itself is saved (the first option), not when one line from it is
  const favorite = favoriteOptions.length > 0 && has(favoriteId(favoriteOptions[0]))

  const [more, setMore] = useState(0)
  // Another stop or time in the same page: back to the first rows
  const pickedAt = picked?.getTime()
  useEffect(() => setMore(0), [stopId, pickedAt])
  // One stop: show 10, fetch just enough spare (see useSteadyLimit)
  const limit = stationRows(true, more)
  const [fetched, setFetched] = useState<Departure[] | undefined>()
  const fetchLimit = useSteadyLimit(limit, fetched, !!after)
  // Sparse lines (trains): the next ones even when they are tomorrow's
  const departures = useDepartures([stopId], { limit: fetchLimit, after, atLeast: 10, hours: stationHours(more) })
  const lastOne = useLastDeparture([stopId], null, !after)
  useEffect(() => setFetched(departures.data?.departures), [departures.data])

  // The real times' age: not over the timetable or a chosen time
  const updated = view === 'timetable' || picked ? null : departures.data?.updated

  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    markFresh()
    await qc.refetchQueries({ type: 'active' })
    setRefreshing(false)
  }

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
          <Section>
            <ActivityIndicator style={{ padding: SPACE.xl }} color={c.secondary} />
          </Section>
        )}
        {query.isError && !stop && (
          <Message>
            {t('station.loadError')}{' '}
            <Text onPress={() => query.refetch()} style={{ color: c.accent, fontWeight: '500' }}>
              {t('common.retry')}
            </Text>
          </Message>
        )}

        {stop && (
          <>
            <View style={{ gap: SPACE.m }}>
              <StopInfoCard name={stop.name ?? stopId} headsigns={stop.headsigns} routes={routes} updated={updated} />
              {/* The whole stop group, opened at this platform */}
              <Pressable
                onPress={() => openPage(`/station/${encodeURIComponent(stopId)}?from=${encodeURIComponent(stopId)}`)}
                android_ripple={{ color: c.fill }}
                style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.surface, borderRadius: RADIUS.card, paddingHorizontal: SPACE.gutter, ...ROW }}
              >
                <Text style={{ flex: 1, color: c.secondary, ...TYPE.body }}>
                  {t.rich('stop.everythingAt', { name: <Text style={{ color: c.label, fontWeight: '500' }}>{stop.name}</Text> })}
                </Text>
                <Chevron />
              </Pressable>
            </View>

            <AlertsBanner routeIds={routes.map((r) => r.routeId)} stopIds={[stopId]} />

            {routes.length === 0 ? (
              <Message>{t('stop.noLines')}</Message>
            ) : !arrived ? null : view === 'departures' ? (
              <DeparturesCard
                hours
                title={t('departures.title')}
                trailing={<TimetableSwitch value={view} onChange={setView} />}
                reference={picked}
                toolbar={<AfterFilter stopIds={[stopId]} />}
                show={limit}
                footer={stationHasMore(departures.data?.departures.length ?? 0, fetchLimit, more) ? <MoreButton onPress={() => setMore((m) => m + 1)} /> : null}
                includePast={!!after}
                highlightTrip={arrivedOn}
                last={lastOne}
                departures={departures.data?.departures ?? []}
                isPending={departures.isPending}
                error={departures.isError}
                onRetry={() => departures.refetch()}
              />
            ) : (
              <View style={HEADED}>
                <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.xs, paddingBottom: SPACE.s }}>
                  <Text style={{ flex: 1, color: c.label, ...TYPE.section }}>{t('departures.title')}</Text>
                  <TimetableSwitch value={view} onChange={setView} />
                </View>
                <Timetable lines={routes.map((route) => ({ route, stopId }))} />
              </View>
            )}
            <StopDetailsCard stop={stop} />
          </>
        )}
      </ScrollView>
      {sheet && <FavoriteSheet options={favoriteOptions} onClose={() => setSheet(false)} />}
    </View>
  )
}
