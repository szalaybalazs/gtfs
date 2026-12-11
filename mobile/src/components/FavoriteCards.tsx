import type { Departure, RouteRef } from '@gone/shared/api'
import { anyInEffect, useAlerts } from '@gone/shared/alerts'
import { useRunKeys } from '@gone/shared/useRunKeys'
import Animated, { FadeInLeft, FadeOutLeft, LayoutAnimationConfig, LinearTransition } from 'react-native-reanimated'
import { DangerIcon } from './Icons'
import LiveIcon from './LiveIcon'
import { departureKey, favoriteRuns, shortTime } from '@gone/shared/favoriteRuns'
import type { Favorite } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { realtimeStatus } from '@gone/shared/realtimeStatus'
import { snapshotStation, useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { useDepartures } from '@gone/shared/useDepartures'
import { useLastDeparture } from '@gone/shared/useLastDeparture'
import { formatTime } from '@gone/shared/time'
import { useNow } from '@gone/shared/useTimetable'
import { router } from 'expo-router'
import { useEffect, useRef, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { SPACE, useColors } from '../theme'
import RollingNumber from './RollingNumber'
import RouteBadge from './RouteBadge'
import RouteTile from './RouteTile'

const slide = LinearTransition.duration(300)
const enter = FadeInLeft.duration(300)
const leave = FadeOutLeft.duration(260)

/** A favourite's row: [badge] 1' 5'  [badge] 7' …, in time order, side-scrolling when long (web's LineTimesRow) */
function LineTimesRow({ departures, pending, fallback }: { departures: Departure[]; pending: boolean; fallback: RouteRef[] }) {
  const c = useColors()
  const now = useNow(1_000)
  const shown = useRef(new Set<string>())
  const groups = favoriteRuns(departures, now, undefined, shown.current)
  const keys = useRunKeys(groups)
  useEffect(() => {
    shown.current = new Set(groups.flatMap((g) => g.times.map(departureKey)))
  })
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, alignItems: 'center' }} style={{ marginTop: 8 }}>
      {pending || groups.length === 0 ? (
        fallback.map((r) => (
          <View key={r.routeId} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <RouteBadge route={r} fit />
            <Text style={{ color: c.secondary, fontSize: 15 }}>{pending ? '…' : '–'}</Text>
          </View>
        ))
      ) : (
        // What the row opens with is just there; later arrivals and departures slide
        <LayoutAnimationConfig skipEntering skipExiting>
          {groups.map(({ route, times }, i) => (
            <Animated.View key={keys[i]} layout={slide} entering={enter} exiting={leave} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <RouteBadge route={route} fit />
              {times.map((d) => {
                const { text, seconds } = shortTime(d, now)
                const live = realtimeStatus(d.realtime, d.departureDelay ?? d.arrivalDelay) !== 'scheduled'
                return (
                  <Animated.View key={departureKey(d)} layout={slide} entering={enter} exiting={leave}>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', opacity: seconds < 0 ? 0.45 : 1 }}>
                      <RollingNumber value={text} style={{ color: c.label, fontSize: 17, fontWeight: '600' }} />
                      {live && seconds >= 0 ? <LiveIcon size={10} color={c.secondary} style={{ marginLeft: 2, marginTop: 2 }} /> : null}
                    </View>
                  </Animated.View>
                )
              })}
            </Animated.View>
          ))}
        </LayoutAnimationConfig>
      )}
    </ScrollView>
  )
}

/** A small "Disruption" tag while any of these lines / stops has a service alert in effect (as web and iOS) */
function DisruptionTag({ routeIds, stopIds }: { routeIds: string[]; stopIds: string[] }) {
  const t = useT()
  const c = useColors()
  const alerts = useAlerts(routeIds, stopIds)
  if (!anyInEffect(alerts.data?.alerts ?? [])) return null
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 6, paddingHorizontal: 6, backgroundColor: c.alert }}>
      <DangerIcon size={14} color={c.alertText} />
      <Text style={{ color: c.alertText, fontSize: 12, lineHeight: 20, fontWeight: '600' }}>{t('fav.disruption')}</Text>
    </View>
  )
}

/** A favourite with departures: every kind but the Lines card */
export type DepartureFavorite = Exclude<Favorite, { kind: 'badges' }>

/** Where a favourite's card leads (web's FavoriteCards) */
function pathOf(fav: DepartureFavorite) {
  const id = encodeURIComponent
  if (fav.kind === 'lineStop') return `/route/${id(fav.route.routeId)}?stop=${id(fav.stopId)}`
  const station = `/station/${id(fav.stationId)}`
  if (fav.kind === 'stop') return `${station}?from=${id(fav.stopId)}`
  if (fav.kind === 'lines') return `${station}?lines=${id(fav.routes.map((r) => r.routeId).join(','))}${fav.from ? `&from=${id(fav.from)}` : ''}`
  return station
}

function Card({ title, subtitle, to, children, alertsFor }: { title: string; subtitle?: string | null; to: string; children: ReactNode; alertsFor: { routeIds: string[]; stopIds: string[] } }) {
  const c = useColors()
  return (
    <Pressable
      onPress={() => router.push(to as never)}
      accessibilityRole="button"
      style={({ pressed }) => ({ paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row, borderRadius: 16, backgroundColor: pressed ? c.fill : c.surface })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, color: c.label, fontSize: 17, fontWeight: '600' }}>
          {title}
        </Text>
        <DisruptionTag {...alertsFor} />
      </View>
      {subtitle ? (
        <Text numberOfLines={1} style={{ color: c.secondary, fontSize: 13 }}>
          {subtitle}
        </Text>
      ) : null}
      {children}
    </Pressable>
  )
}

const TILE_GAP = 8
const TILE_MIN = 70

/** The Lines card: large line badges, four to a row on a phone, each opening its line (web: BadgesCard) */
export function LinesCard({ routes }: { routes: RouteRef[] }) {
  const c = useColors()
  const inner = useWindowDimensions().width - 4 * SPACE.gutter
  const cols = Math.max(1, Math.floor((inner + TILE_GAP) / (TILE_MIN + TILE_GAP)))
  // Rounded down: a fraction too wide would push the last one to the next row
  const width = Math.floor((inner - TILE_GAP * (cols - 1)) / cols)
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: TILE_GAP, padding: SPACE.gutter, borderRadius: 16, backgroundColor: c.surface }}>
      {routes.map((r) => (
        <RouteTile key={r.routeId} route={r} width={width} />
      ))}
    </View>
  )
}

/** One favourite with its next departures (all kinds but the Lines card) */
export function FavoriteCard({ fav }: { fav: DepartureFavorite }) {
  const t = useT()
  const c = useColors()
  useStopsSnapshot()
  const station = fav.kind === 'station' ? snapshotStation(fav.stationId) : null
  const stopIds =
    fav.kind === 'lineStop' || fav.kind === 'stop'
      ? [fav.stopId]
      : fav.kind === 'lines'
        ? fav.stopIds
        : (station?.stops?.filter((s) => (s.routes ?? []).some(Boolean)).map((s) => s.stopId) ?? fav.stopIds)
  const routes: RouteRef[] =
    fav.kind === 'lineStop' ? [fav.route] : fav.kind === 'station' && station ? station.routes.filter((r): r is RouteRef => !!r) : fav.routes
  const routeIds = fav.kind === 'lineStop' || fav.kind === 'lines' ? routes.map((r) => r.routeId) : null
  // Sparse lines (trains): the next ones even when they are hours away
  const query = useDepartures(stopIds, { limit: fav.kind === 'lineStop' ? 8 : fav.kind === 'lines' ? 30 : 40, routeIds, atLeast: 3 })
  const lastOne = useLastDeparture(stopIds, routeIds)
  const departures = query.data?.departures ?? []
  const title = fav.kind === 'lineStop' ? fav.stopName : fav.kind === 'station' ? (station?.name ?? fav.name) : fav.name
  const towards =
    fav.kind === 'lineStop'
      ? (fav.headsign ?? [...new Set(departures.map((d) => d.headsign).filter(Boolean))].join(' / '))
      : fav.kind === 'station'
        ? ''
        : fav.headsigns.join(' / ')
  const subtitle = towards ? t('common.towards', { to: towards }) : fav.kind === 'lines' ? t('fav.lineCount', { n: fav.routes.length }) : null
  return (
    <Card title={title} subtitle={subtitle} to={pathOf(fav)} alertsFor={{ routeIds: routes.map((r) => r.routeId), stopIds }}>
      <LineTimesRow departures={departures} pending={query.isPending} fallback={routes} />
      {lastOne && <Text style={{ marginTop: 6, color: c.secondary, fontSize: 13 }}>{t('dep.last', { time: formatTime(lastOne) })}</Text>}
    </Card>
  )
}
