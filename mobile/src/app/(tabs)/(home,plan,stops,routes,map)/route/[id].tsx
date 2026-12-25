import type { RouteFlags } from '@gone/shared/api'
import { useArrived } from '../../../../lib/useStaged'
import { favoriteId, useFavorites, type FavoriteDraft } from '@gone/shared/favorites'
import { formatDistance, hex } from '@gone/shared/geo'
import { useT, type MessageKey } from '@gone/shared/i18n'
import { useLine } from '@gone/shared/linesAndTrips'
import { chooseStop, lineDepartures, lineRequest } from '@gone/shared/routePage'
import { useShownMarks, type Mark } from '@gone/shared/shownMarks'
import { fetchStation, stationKey } from '@gone/shared/prefetch'
import { recordVisit } from '@gone/shared/usage'
import { useDepartures } from '@gone/shared/useDepartures'
import { useLastDeparture } from '@gone/shared/useLastDeparture'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { Text } from '../../../../components/Text'
import AfterFilter, { useAfter } from '../../../../components/AfterFilter'
import { AlertsBanner } from '../../../../components/Alerts'
import DeparturesCard, { MoreButton } from '../../../../components/DeparturesCard'
import FavoriteSheet from '../../../../components/FavoriteSheet'
import Header from '../../../../components/Header'
import { LocationIcon, MarkIcon, StarIcon, SwapIcon } from '../../../../components/Icons'
import RouteBadge from '../../../../components/RouteBadge'
import { Message } from '../../../../components/Screen'
import StationStops from '../../../../components/StationStops'
import StopPicker from '../../../../components/StopPicker'
import Timetable from '../../../../components/Timetable'
import { TimetableSwitch, type PageView } from '../../../../components/ViewSwitch'
import { useGeolocation } from '../../../../lib/useGeolocation'
import { markFresh } from '../../../../platform'
import { HEADED, ICON, RADIUS, ROW, SPACE, TYPE, useColors } from '../../../../theme'
import { openPage } from '../../../../lib/openPage'

// BKK's legend marks for a line, in legend order (web's lineMarks)
const LINE_MARKS: { mark: Mark; label: MessageKey; on: (f: RouteFlags) => boolean }[] = [
  { mark: 'frontDoor', label: 'legend.frontDoor', on: (f) => f.frontDoor },
  { mark: 'replacement', label: 'legend.replacement', on: (f) => f.replacement },
  { mark: 'lowFloor', label: 'legend.lowFloor', on: (f) => f.lowFloor },
  { mark: 'demand', label: 'legend.demand', on: (f) => f.demandResponsive },
  { mark: 'circular', label: 'legend.circular', on: (f) => f.circular },
]

function LineMarks({ flags }: { flags: RouteFlags | null | undefined }) {
  const t = useT()
  const c = useColors()
  const { shows } = useShownMarks()
  const marks = flags ? LINE_MARKS.filter((m) => m.on(flags) && shows(m.mark)) : []
  if (marks.length === 0) return null
  return (
    // web: LineMarks mt-1.5 gap-1, MarkIcon 1.1em of 18 px (20 px), text-secondary
    <View style={{ flexDirection: 'row', gap: SPACE.xs, marginTop: SPACE.xs }}>
      {marks.map((m) => (
        <MarkIcon key={m.mark} mark={m.mark} size={ICON.m} color={c.secondary} label={t(m.label)} />
      ))}
    </View>
  )
}

/**
 * A line (web's RouteDetailsPage): the stop picker starting at the nearest stop, the direction switch, its departures there
 * or the timetable, the stop group's platforms, and the favourite star.
 */
export default function RoutePage() {
  const t = useT()
  const c = useColors()
  const qc = useQueryClient()
  const params = useLocalSearchParams<{ id: string; dir?: string; stop?: string; view?: string; trip?: string }>()
  const routeId = params.id ?? ''
  const dirParam = params.dir != null && params.dir !== '' ? Number(params.dir) : null
  const stopParam = params.stop || null
  const view: PageView = params.view === 'timetable' ? 'timetable' : 'departures'
  const location = useGeolocation(true)
  const { has } = useFavorites()
  useEffect(() => recordVisit(`route:${routeId}`), [routeId])
  const [sheet, setSheet] = useState(false)
  const arrived = useArrived()
  const [refreshing, setRefreshing] = useState(false)

  // From the stored schedule at once (offline too), the API's answer when it comes
  const { query: routeQuery, route } = useLine(routeId)
  const directions = useMemo(() => route?.directions ?? [], [route])
  const choice = chooseStop(directions, dirParam, stopParam, location.coords)
  const direction = choice?.direction
  const stop = choice?.stop

  const { after, picked } = useAfter()
  // Everything on this line in the next 90 minutes (filtered by line on the server); a sparse line's next 5 instead,
  // tomorrow's too. Each "Show more" adds 90 minutes and 5 rows (as iOS)
  const [more, setMore] = useState(0)
  // Another stop or chosen time on the same page starts from the first rows again ("Earlier" doesn't)
  const listKey = `${stop?.stopId ?? ''}|${picked?.getTime() ?? ''}`
  const [moreFor, setMoreFor] = useState(listKey)
  if (moreFor !== listKey) {
    setMoreFor(listKey)
    setMore(0)
  }
  const departuresQuery = useDepartures(stop ? [stop.stopId] : [], { ...lineRequest(more), after, routeIds: [routeId] })
  const { departures, hasMore } = lineDepartures(departuresQuery.data?.departures ?? [], route?.routeId ?? routeId, directions, direction, picked?.getTime() ?? Date.now(), more)
  const lastOne = useLastDeparture(stop ? [stop.stopId] : [], [routeId], !after && !!stop)

  // The stop's group, for "Stops here" (any stop id resolves to its group)
  const stationQuery = useQuery({
    // From the stored stops snapshot when it has the group (no request, works offline), as the stop pages do
    queryKey: stationKey(stop?.stopId ?? ''),
    queryFn: () => fetchStation(stop!.stopId),
    enabled: !!stop,
    staleTime: 60 * 60_000,
    // The last group stays while the next loads, so its map isn't torn down and made again
    placeholderData: (prev) => prev,
  })
  const station = stationQuery.data?.station

  const setParam = (changes: Record<string, string | null>) =>
    router.setParams(Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v ?? undefined])))

  const changeDirection = (dir: number) => {
    const target = directions.find((d) => d.directionId === dir)
    if (!target) return
    // Same place by name (each direction usually has its own platform), unless that is where the new direction ends (e.g.
    // swapping at a terminus): then the new direction's first stop
    const match = target.stops.slice(0, -1).find((s) => s.name === stop?.name) ?? target.stops[0]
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

  const refresh = async () => {
    setRefreshing(true)
    markFresh()
    location.request()
    await qc.refetchQueries({ type: 'active' })
    setRefreshing(false)
  }

  const row = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: SPACE.m, borderRadius: RADIUS.card, paddingHorizontal: SPACE.gutter, ...ROW, overflow: 'hidden' as const }

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header
        title={route ? (route.shortName ?? route.routeId) : ''}
        trailing={
          route && (
            <Pressable onPress={() => setSheet(true)} hitSlop={8} accessibilityLabel={t('common.favourites')} style={({ pressed }) => ({ padding: SPACE.s, opacity: pressed ? 0.5 : 1 })}>
              <StarIcon filled={favorite} size={ICON.l} color={favorite ? c.accent : c.label} />
            </Pressable>
          )
        }
      />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: SPACE.s, paddingBottom: SPACE.xl, gap: SPACE.gutter }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {routeQuery.isError && !route && (
          <Message>
            {t('route.loadError')}{' '}
            <Text style={{ color: c.accent, fontWeight: '500' }} onPress={() => routeQuery.refetch()}>
              {t('common.retry')}
            </Text>
          </Message>
        )}
        {routeQuery.isPending && !route && (
          <View style={{ height: 128, borderRadius: RADIUS.card, backgroundColor: c.surface, justifyContent: 'center' }}>
            <ActivityIndicator color={c.secondary} />
          </View>
        )}

        {route && direction && stop && (
          <View style={{ gap: SPACE.s }}>
            <View style={{ borderRadius: RADIUS.card, backgroundColor: c.surface, padding: SPACE.gutter }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m }}>
                <RouteBadge route={route} size="lg" />
                <Text style={{ flex: 1, color: c.label, ...TYPE.title }}>{route.desc ?? route.longName}</Text>
              </View>
              <LineMarks flags={route.flags} />
              {hint ? <Text style={{ color: c.secondary, ...TYPE.body, marginTop: SPACE.xs }}>{hint}</Text> : null}
            </View>
            <View style={{ flexDirection: 'row', gap: SPACE.s }}>
              <StopPicker
                stops={direction.stops.slice(0, -1) /* not the last stop: nothing departs there */}
                value={stop}
                color={hex(route.color, c.secondary)}
                onChange={(id) => setParam({ dir: String(direction.directionId), stop: id })}
              />
              {choice.reason === 'chosen' && (
                <Pressable
                  onPress={() => {
                    setParam({ dir: null, stop: null })
                    location.request()
                  }}
                  accessibilityLabel={t('route.nearestStop')}
                  style={({ pressed }) => ({ width: 48, borderRadius: RADIUS.card, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}
                >
                  <LocationIcon size={ICON.m} color={c.accent} />
                </Pressable>
              )}
            </View>
            <Pressable
              disabled={!otherDirection}
              onPress={() => otherDirection && changeDirection(otherDirection.directionId)}
              accessibilityRole="button"
              accessibilityLabel={otherDirection ? t('route.swap') : undefined}
              style={({ pressed }) => ({ ...row, backgroundColor: pressed ? c.fill : c.surface })}
            >
              <Text style={{ width: 72, color: c.secondary, ...TYPE.row }}>{t('route.towards')}</Text>
              <Text numberOfLines={1} style={{ flex: 1, color: c.label, ...TYPE.row, fontWeight: '500' }}>
                {direction.headsign}
              </Text>
              {otherDirection && <SwapIcon size={ICON.m} color={c.label} />}
            </Pressable>
          </View>
        )}

        {route && <AlertsBanner routeIds={[routeId]} stopIds={[]} />}

        {route && stop && arrived && (
          <View style={[HEADED, { gap: SPACE.s }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
              <TimetableSwitch value={view} onChange={(v) => setParam({ view: v === 'timetable' ? v : null })} />
            </View>
            {view === 'departures' ? (
              <DeparturesCard
                // Another stop is another list, swapped at once: every row leaving while others slide in is the suspect for
                // a crash on swapping direction (TASKS.md T-24, unconfirmed)
                key={stop.stopId}
                reference={picked}
                toolbar={<AfterFilter stopIds={[stop.stopId]} routeIds={[routeId]} />}
                includePast={!!after}
                highlightTrip={params.trip ?? null}
                departures={departures}
                footer={hasMore ? <MoreButton onPress={() => setMore((m) => m + 1)} /> : null}
                last={lastOne}
                empty={t('route.empty')}
                isPending={departuresQuery.isPending}
                error={departuresQuery.isError}
                onRetry={() => departuresQuery.refetch()}
              />
            ) : (
              <Timetable lines={[{ route, stopId: stop.stopId }]} />
            )}
          </View>
        )}

        {/* The stop group's platforms: tapping one opens it; "Show all" opens the whole group */}
        {station && stop && arrived && (
          <StationStops
            station={station}
            current={stop.stopId}
            onSelect={(id) => openPage(id ? `/stop/${encodeURIComponent(id)}` : `/station/${encodeURIComponent(station.stationId)}`)}
          />
        )}
      </ScrollView>
      {sheet && <FavoriteSheet options={favoriteOptions} onClose={() => setSheet(false)} />}
    </View>
  )
}
