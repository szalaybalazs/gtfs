import type { Departure, RouteRef } from '@gone/shared/api'
import LiveIcon from './LiveIcon'
import { departureKey, favoriteRuns, shortTime } from '@gone/shared/favoriteRuns'
import type { Favorite } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { realtimeStatus } from '@gone/shared/realtimeStatus'
import { snapshotStation, useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { useDepartures } from '@gone/shared/useDepartures'
import { useNow } from '@gone/shared/useTimetable'
import { router } from 'expo-router'
import { useEffect, useRef, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SPACE, useColors } from '../theme'
import RollingNumber from './RollingNumber'
import RouteBadge from './RouteBadge'
import Chevron from './Chevron'

/** A favourite's row: [badge] 1' 5'  [badge] 7' …, in time order, side-scrolling when long (web's LineTimesRow) */
function LineTimesRow({ departures, pending, fallback }: { departures: Departure[]; pending: boolean; fallback: RouteRef[] }) {
  const c = useColors()
  const now = useNow(1_000)
  const shown = useRef(new Set<string>())
  const groups = favoriteRuns(departures, now, undefined, shown.current)
  useEffect(() => {
    shown.current = new Set(groups.flatMap((g) => g.times.map(departureKey)))
  })
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, alignItems: 'center' }} style={{ marginTop: 8 }}>
      {pending || groups.length === 0
        ? fallback.map((r) => (
            <View key={r.routeId} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <RouteBadge route={r} fit />
              <Text style={{ color: c.secondary, fontSize: 15 }}>{pending ? '…' : '–'}</Text>
            </View>
          ))
        : groups.map(({ route, times }, i) => (
            <View key={`${route.routeId}-${departureKey(times[0])}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <RouteBadge route={route} fit />
              {times.map((d) => {
                const { text, seconds } = shortTime(d, now)
                const live = realtimeStatus(d.realtime, d.departureDelay ?? d.arrivalDelay) !== 'scheduled'
                return (
                  <View key={departureKey(d)} style={{ flexDirection: 'row', alignItems: 'flex-start', opacity: seconds < 0 ? 0.45 : 1 }}>
                    <RollingNumber value={text} style={{ color: c.label, fontSize: 17, fontWeight: '600' }} />
                    {live && seconds >= 0 ? <LiveIcon size={10} color={c.secondary} style={{ marginLeft: 2, marginTop: 2 }} /> : null}
                  </View>
                )
              })}
            </View>
          ))}
    </ScrollView>
  )
}

/** Where a favourite's card leads (web's FavoriteCards) */
function pathOf(fav: Exclude<Favorite, { kind: 'line' }>) {
  const id = encodeURIComponent
  if (fav.kind === 'lineStop') return `/route/${id(fav.route.routeId)}?stop=${id(fav.stopId)}`
  const station = `/station/${id(fav.stationId)}`
  if (fav.kind === 'stop') return `${station}?from=${id(fav.stopId)}`
  if (fav.kind === 'lines') return `${station}?lines=${id(fav.routes.map((r) => r.routeId).join(','))}${fav.from ? `&from=${id(fav.from)}` : ''}`
  return station
}

function Card({ title, subtitle, to, link, children, last }: { title: string; subtitle?: string | null; to: string; link: boolean; children: ReactNode; last?: boolean }) {
  const c = useColors()
  return (
    <Pressable
      onPress={() => router.push(to as never)}
      accessibilityRole="button"
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row, borderBottomWidth: last ? 0 : 0.5, borderBottomColor: c.separator, backgroundColor: pressed ? c.fill : undefined })}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: c.label, fontSize: 17, fontWeight: '600' }}>
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={{ color: c.secondary, fontSize: 13 }}>
            {subtitle}
          </Text>
        ) : null}
        {children}
      </View>
      {link && <Chevron />}
    </Pressable>
  )
}

/** One favourite with its next departures (all kinds but plain lines, which are tiles) */
export function FavoriteCard({ fav, last, link = true }: { fav: Exclude<Favorite, { kind: 'line' }>; last?: boolean; link?: boolean }) {
  const t = useT()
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
  const query = useDepartures(stopIds, { limit: fav.kind === 'lineStop' ? 8 : fav.kind === 'lines' ? 30 : 40, routeIds })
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
    <Card title={title} subtitle={subtitle} to={pathOf(fav)} link={link} last={last}>
      <LineTimesRow departures={departures} pending={query.isPending} fallback={routes} />
    </Card>
  )
}
