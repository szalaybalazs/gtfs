import { gql, ROUTE_QUERY, STATION_QUERY, type Direction, type RouteDetails, type RouteFlags, type StationDetails, type Stop } from '@gone/shared/api'
import { favoriteId, useFavorites, type FavoriteDraft } from '@gone/shared/favorites'
import { distance, formatDistance, hex } from '@gone/shared/geo'

type Coords = { lat: number; lon: number }
import { useT, type MessageKey } from '@gone/shared/i18n'
import { useShownMarks, type Mark } from '@gone/shared/shownMarks'
import { recordVisit } from '@gone/shared/usage'
import { useDepartures } from '@gone/shared/useDepartures'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AfterFilter, { useAfter } from '../../../../components/AfterFilter'
import { AlertsBanner } from '../../../../components/Alerts'
import DeparturesCard from '../../../../components/DeparturesCard'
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
import { SPACE, useColors } from '../../../../theme'

/** A sparse line shows at least this many departures, however far ahead they are */
const AT_LEAST = 10

/** A stop further than this doesn't count as "near you". */
const NEAR_M = 1000

type Choice = { direction: Direction; stop: Stop; reason: 'chosen' | 'nearest' | 'first'; metres?: number }

/**
 * Which stop to show (as web's RouteDetailsPage). An explicit choice in the params wins. Otherwise the nearest stop on the
 * route if it is within NEAR_M, else the first stop of the first direction.
 */
function choose(directions: Direction[], dirParam: number | null, stopParam: string | null, here: Coords | null): Choice | null {
  if (directions.length === 0) return null
  const has = (id: string | null) => (d: Direction) => d.stops.some((s) => s.stopId === id)

  if (stopParam || dirParam != null) {
    const direction =
      directions.find((d) => d.directionId === dirParam && (!stopParam || has(stopParam)(d))) ??
      directions.find(has(stopParam)) ??
      directions.find((d) => d.directionId === dirParam) ??
      directions[0]
    const stop = direction.stops.find((s) => s.stopId === stopParam) ?? direction.stops[0]
    if (stop) return { direction, stop, reason: 'chosen' }
  }

  if (here) {
    // Nearest stop overall, skipping each direction's last stop (nothing departs there)
    const candidates = directions.flatMap((direction) =>
      direction.stops
        .slice(0, -1)
        .filter((s) => s.lat != null && s.lon != null)
        .map((stop) => ({ direction, stop, m: distance(here, { lat: stop.lat!, lon: stop.lon! }) })),
    )
    const nearest = candidates.sort((a, b) => a.m - b.m)[0]
    if (nearest && nearest.m <= NEAR_M) return { direction: nearest.direction, stop: nearest.stop, reason: 'nearest', metres: nearest.m }
    // Not near the line: stay on the first direction's first stop (the direction switch moves to the other)
  }

  const direction = directions[0]
  return direction.stops[0] ? { direction, stop: direction.stops[0], reason: 'first' } : null
}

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
    <View style={{ flexDirection: 'row', gap: 4, marginTop: 6 }}>
      {marks.map((m) => (
        <MarkIcon key={m.mark} mark={m.mark} size={20} color={c.secondary} label={t(m.label)} />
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
  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ id: string; dir?: string; stop?: string; view?: string; trip?: string }>()
  const routeId = params.id ?? ''
  const dirParam = params.dir != null && params.dir !== '' ? Number(params.dir) : null
  const stopParam = params.stop || null
  const view: PageView = params.view === 'timetable' ? 'timetable' : 'departures'
  const location = useGeolocation(true)
  const { has } = useFavorites()
  useEffect(() => recordVisit(`route:${routeId}`), [routeId])
  const [sheet, setSheet] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const routeQuery = useQuery({
    queryKey: ['route', routeId],
    queryFn: () => gql<RouteDetails>(ROUTE_QUERY, { routeId }),
    staleTime: 60 * 60_000,
  })
  const route = routeQuery.data?.route
  const directions = useMemo(() => route?.directions ?? [], [route])
  const choice = choose(directions, dirParam, stopParam, location.coords)
  const direction = choice?.direction
  const stop = choice?.stop

  const { after, picked } = useAfter()
  // Everything on this line in the next 90 minutes (filtered by line on the server); a sparse line's next AT_LEAST instead,
  // tomorrow's too
  const departuresQuery = useDepartures(stop ? [stop.stopId] : [], { limit: 60, after, routeIds: [routeId], atLeast: AT_LEAST })
  const windowEnd = (after?.getTime() ?? Date.now()) + 90 * 60_000
  // Where both directions call at one stop (trains, Volán): not what runs the other way. A headsign neither direction
  // knows stays.
  const ours = new Set(direction?.headsigns ?? [])
  const theirs = new Set(directions.filter((d) => d !== direction).flatMap((d) => d.headsigns ?? []))
  const onLine = (departuresQuery.data?.departures ?? []).filter(
    (d) => d.route?.routeId === (route?.routeId ?? routeId) && !(d.headsign != null && theirs.has(d.headsign) && !ours.has(d.headsign)),
  )
  const soon = onLine.filter((d) => new Date(d.departure).getTime() <= windowEnd)
  const departures = soon.length >= AT_LEAST ? soon : onLine.slice(0, AT_LEAST)

  // The stop's group, for "Stops here" (any stop id resolves to its group)
  const stationQuery = useQuery({
    queryKey: ['station', stop?.stopId],
    queryFn: () => gql<StationDetails>(STATION_QUERY, { id: stop!.stopId }),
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

  const row = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, borderRadius: 16, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row, overflow: 'hidden' as const }

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header
        title={route ? (route.shortName ?? route.routeId) : ''}
        trailing={
          route && (
            <Pressable onPress={() => setSheet(true)} hitSlop={8} accessibilityLabel={t('common.favourites')} style={({ pressed }) => ({ padding: 8, opacity: pressed ? 0.5 : 1 })}>
              <StarIcon filled={favorite} size={24} color={favorite ? c.accent : c.label} />
            </Pressable>
          )
        }
      />
      <ScrollView
        contentContainerStyle={{ padding: SPACE.gutter, paddingBottom: insets.bottom + 32, gap: SPACE.section }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {routeQuery.isError && (
          <Message>
            {t('route.loadError')}{' '}
            <Text style={{ color: c.accent, fontWeight: '500' }} onPress={() => routeQuery.refetch()}>
              {t('common.retry')}
            </Text>
          </Message>
        )}
        {routeQuery.isPending && (
          <View style={{ height: 128, borderRadius: 16, backgroundColor: c.surface, justifyContent: 'center' }}>
            <ActivityIndicator color={c.secondary} />
          </View>
        )}

        {route && <AlertsBanner routeIds={[routeId]} stopIds={[]} />}

        {route && direction && stop && (
          <View style={{ gap: 8 }}>
            <View style={{ borderRadius: 16, backgroundColor: c.surface, padding: SPACE.gutter }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <RouteBadge route={route} size="lg" />
                <Text style={{ flex: 1, color: c.label, fontSize: 24, fontWeight: '700', lineHeight: 29 }}>{route.desc ?? route.longName}</Text>
              </View>
              <LineMarks flags={route.flags} />
              {hint ? <Text style={{ color: c.secondary, fontSize: 15, marginTop: 4 }}>{hint}</Text> : null}
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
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
                  style={({ pressed }) => ({ width: 48, borderRadius: 16, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}
                >
                  <LocationIcon size={20} color={c.accent} />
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
              <Text style={{ width: 72, color: c.secondary, fontSize: 17 }}>{t('route.towards')}</Text>
              <Text numberOfLines={1} style={{ flex: 1, color: c.label, fontSize: 17, fontWeight: '500' }}>
                {direction.headsign}
              </Text>
              {otherDirection && <SwapIcon size={20} color={c.label} />}
            </Pressable>
          </View>
        )}

        {route && stop && (
          <View style={{ gap: 8 }}>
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
        {station && stop && (
          <StationStops
            station={station}
            current={stop.stopId}
            onSelect={(id) => router.push(id ? `/stop/${encodeURIComponent(id)}` : `/station/${encodeURIComponent(station.stationId)}`)}
          />
        )}
      </ScrollView>
      {sheet && <FavoriteSheet options={favoriteOptions} onClose={() => setSheet(false)} />}
    </View>
  )
}
