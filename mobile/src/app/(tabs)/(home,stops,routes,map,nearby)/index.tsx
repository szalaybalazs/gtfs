import { useFavorites } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { useNearbyRadius } from '@gone/shared/nearbyRadius'
import { useSchedule } from '@gone/shared/schedule/store'
import { useNearbyStations } from '@gone/shared/useNearbyStops'
import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { FavoriteCard } from '../../../components/FavoriteCards'
import { GearIcon } from '../../../components/Icons'
import RouteBadge from '../../../components/RouteBadge'
import { Message, Screen, Section } from '../../../components/Screen'
import StationRow from '../../../components/StationRow'
import { markFresh } from '../../../platform'
import { useColors } from '../../../theme'

/** Home: favourites, then the stops around you (web's HomePage) */
export default function Home() {
  const t = useT()
  const c = useColors()
  const qc = useQueryClient()
  const { favorites, lines } = useFavorites()
  // In the saved order (as dragged in Edit), not kind by kind
  const fromStops = favorites.filter((f) => f.kind === 'lineStop' || f.kind === 'lines')
  const stopFavs = favorites.filter((f) => f.kind === 'station' || f.kind === 'stop')
  const [radius] = useNearbyRadius()
  const { location, stations } = useNearbyStations(radius)
  const schedule = useSchedule()
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    markFresh()
    location.request()
    await qc.refetchQueries({ type: 'active' })
    setRefreshing(false)
  }
  const message = location.error
    ? location.error
    : !location.coords
      ? t('nearby.finding')
      : stations.length === 0
        ? schedule.ready
          ? t('nearby.none', { n: radius })
          : t('nearby.loadingStops')
        : null
  return (
    <Screen
      title={t('nav.home')}
      refreshing={refreshing}
      onRefresh={refresh}
      trailing={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {favorites.length > 0 && (
            <Pressable onPress={() => router.push('/favorites')} hitSlop={8} accessibilityRole="button" style={({ pressed }) => ({ padding: 6, opacity: pressed ? 0.5 : 1 })}>
              <Text style={{ color: c.accent, fontSize: 17, fontWeight: '500' }}>{t('fav.edit')}</Text>
            </Pressable>
          )}
          <Pressable onPress={() => router.push('/settings')} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('nav.settings')} style={({ pressed }) => ({ padding: 6, opacity: pressed ? 0.5 : 1 })}>
            <GearIcon size={24} color={c.label} />
          </Pressable>
        </View>
      }
    >
      {favorites.length === 0 && (
        <Section>
          <Text style={{ padding: 16, color: c.secondary, fontSize: 15 }}>{t('home.empty')}</Text>
        </Section>
      )}
      {lines.length > 0 && (
        <Section title={t('home.lines')} style={{}}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 12 }}>
            {lines.map((f) => (
              <Pressable
                key={f.id}
                onPress={() => router.push(`/route/${encodeURIComponent(f.route.routeId)}`)}
                accessibilityRole="button"
                accessibilityLabel={f.route.shortName ?? f.route.routeId}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <RouteBadge route={f.route} size="lg" />
              </Pressable>
            ))}
          </View>
        </Section>
      )}
      {fromStops.length > 0 && (
        <Section title={t('home.linesFromStops')}>
          {fromStops.map((f, i) => (
            <FavoriteCard key={f.id} fav={f} last={i === fromStops.length - 1} />
          ))}
        </Section>
      )}
      {stopFavs.length > 0 && (
        <Section title={t('home.stops')}>
          {stopFavs.map((f, i) => (
            <FavoriteCard key={f.id} fav={f} last={i === stopFavs.length - 1} />
          ))}
        </Section>
      )}
      <Section
        title={t('home.nearbyStops')}
        trailing={
          !location.coords && !location.loading ? (
            <Pressable onPress={location.request}>
              <Text style={{ color: c.accent, fontSize: 15, fontWeight: '500' }}>{t('nearby.useMyLocation')}</Text>
            </Pressable>
          ) : undefined
        }
      >
        {message ? (
          <Message>{message}</Message>
        ) : (
          stations.slice(0, 5).map(({ station, distance }, i, all) => <StationRow key={station.stationId} station={station} distance={distance} last={i === all.length - 1} />)
        )}
      </Section>
    </Screen>
  )
}
