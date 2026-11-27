import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { gql, ROUTE_QUERY, SHARED_STATIONS_QUERY, type RouteDetails, type RouteRef, type SharedStation, type SharedStations } from '@gone/shared/api'
import { formatDistance } from '@gone/shared/geo'
import { useT, type TFunction } from '@gone/shared/i18n'
import { useQueries, useQuery } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Header from '../components/Header'
import RouteBadge from '../components/RouteBadge'
import { Message, Section } from '../components/Screen'
import { useGeolocation } from '../lib/useGeolocation'
import { SPACE, useColors } from '../theme'
import Chevron from '../components/Chevron'

/** Departures for several lines at one stop group: `/station/:id?lines=a,b` */
const stationLinesUrl = (stationId: string, routeIds: string[]) =>
  `/station/${encodeURIComponent(stationId)}?lines=${routeIds.map(encodeURIComponent).join(',')}`

/**
 * Several lines picked on the Routes tab (long-press), as web's LinesPage: the stop groups they have in common, all of them
 * first, then places only some share, nearest first.
 */
export default function Lines() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ ids?: string }>()
  const ids = (params.ids ?? '').split(',').filter(Boolean).slice(0, 12)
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
  // Lines as the server resolved them (duplicate or variant ids count once)
  const lineCount = routes.length >= 2 ? new Set(routes.map((r) => r.routeId)).size : ids.length
  const all = shared.filter((s) => s.routes.length >= lineCount)
  const some = shared.filter((s) => s.routes.length < lineCount)

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header title={t('lines.title')} />
      <ScrollView contentContainerStyle={{ padding: SPACE.gutter, paddingBottom: insets.bottom + 32, gap: SPACE.section }}>
        <Section>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: SPACE.gutter }}>
            {routes.map((r) => (
              <RouteBadge key={r.routeId} route={r} fit />
            ))}
            {routes.length === 0 && <Text style={{ color: c.secondary }}>…</Text>}
          </View>
        </Section>

        {ids.length < 2 && <Message>{t('lines.pickTwo')}</Message>}
        {query.isPending && ids.length >= 2 && (
          <Section>
            <ActivityIndicator style={{ padding: 48 }} color={c.secondary} />
          </Section>
        )}
        {query.isError && (
          <Message>
            {t('lines.loadError')}{' '}
            <Text style={{ color: c.accent, fontWeight: '500' }} onPress={() => query.refetch()}>
              {t('common.retry')}
            </Text>
          </Message>
        )}
        {query.isSuccess && shared.length === 0 && <Message>{t('lines.never')}</Message>}

        {all.length > 0 && <Shared title={lineCount === 2 ? t('lines.bothStopAt') : t('lines.allStopAt', { n: lineCount })} items={all} />}
        {some.length > 0 && <Shared title={all.length ? t('lines.someOfLines') : t('lines.onlySomeMeet')} items={some} showLines />}
      </ScrollView>
    </View>
  )
}

function Shared({ title, items, showLines }: { title: string; items: SharedStation[]; showLines?: boolean }) {
  const t = useT()
  const c = useColors()
  return (
    <Section title={title}>
      {items.map(({ station, routes, distance }, i) => (
        <Pressable
          key={station.stationId}
          onPress={() => router.push(stationLinesUrl(station.stationId, routes.map((r) => r.routeId)))}
          android_ripple={{ color: c.fill }}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingHorizontal: SPACE.gutter,
            paddingVertical: SPACE.row,
            backgroundColor: pressed ? c.fill : undefined,
            borderTopWidth: i ? 0.5 : 0,
            borderTopColor: c.separator,
          })}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: c.label, fontSize: 17, fontWeight: '600' }}>
              {station.name}
              {distance != null && <Text style={{ color: c.secondary, fontWeight: '400' }}>{`  ${formatDistance(distance)}`}</Text>}
            </Text>
            <Text numberOfLines={1} style={{ color: c.secondary, fontSize: 13 }}>
              {platformNote(station.stops ?? [], routes, t)}
            </Text>
            {showLines && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                {routes.map((r) => (
                  <RouteBadge key={r.routeId} route={r} fit />
                ))}
              </View>
            )}
          </View>
          <Chevron />
        </Pressable>
      ))}
    </Section>
  )
}

/** "Same platform" when one platform serves every line, else how many stops they're spread over */
function platformNote(stops: NonNullable<SharedStation['station']['stops']>, routes: RouteRef[], t: TFunction) {
  const ids = new Set(routes.map((r) => r.routeId))
  const used = stops.filter((s) => (s.routes ?? []).some((r) => r && ids.has(r.routeId)))
  const together = used.some((s) => routes.every((r) => (s.routes ?? []).some((x) => x?.routeId === r.routeId)))
  if (together) return t('lines.samePlatform')
  return t('lines.differentPlatforms', { n: used.length })
}
