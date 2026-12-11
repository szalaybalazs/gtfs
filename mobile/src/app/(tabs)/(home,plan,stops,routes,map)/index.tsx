import { useFavorites } from '@gone/shared/favorites'
import { useHomeNearby } from '@gone/shared/homeNearby'
import { useT } from '@gone/shared/i18n'
import { useNearbyRadius } from '@gone/shared/nearbyRadius'
import { useOpenTabByPlace } from '@gone/shared/tabByPlace'
import { useSchedule } from '@gone/shared/schedule/store'
import { useNearbyStations } from '@gone/shared/useNearbyStops'
import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { FavoriteCard, LinesCard } from '../../../components/FavoriteCards'
import { GearIcon } from '../../../components/Icons'
import { Message, Screen, Section } from '../../../components/Screen'
import StationRow from '../../../components/StationRow'
import TabChips from '../../../components/TabChips'
import { markFresh } from '../../../platform'
import { useColors } from '../../../theme'

/** Home: the selected tab's favourites as one list of cards in their saved order, then the stops around you */
export default function Home() {
  const t = useT()
  const c = useColors()
  const qc = useQueryClient()
  const { favorites, shown, tabs, tab, selectTab } = useFavorites()
  useOpenTabByPlace()
  const [nearby] = useHomeNearby()
  const [refreshing, setRefreshing] = useState(false)
  const [refreshes, setRefreshes] = useState(0)
  const refresh = async () => {
    setRefreshing(true)
    markFresh()
    setRefreshes((n) => n + 1)
    await qc.refetchQueries({ type: 'active' })
    setRefreshing(false)
  }
  return (
    <Screen
      title={t('nav.home')}
      refreshing={refreshing}
      onRefresh={refresh}
      trailing={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Pressable onPress={() => router.push('/favorites')} hitSlop={8} accessibilityRole="button" style={({ pressed }) => ({ padding: 6, opacity: pressed ? 0.5 : 1 })}>
            <Text style={{ color: c.accent, fontSize: 17, fontWeight: '500' }}>{t('fav.edit')}</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/settings')} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('nav.settings')} style={({ pressed }) => ({ padding: 6, opacity: pressed ? 0.5 : 1 })}>
            <GearIcon size={24} color={c.label} />
          </Pressable>
        </View>
      }
    >
      {/* With one tab there is nothing to choose */}
      {tabs.length > 1 && <TabChips tabs={tabs} tab={tab} onSelect={selectTab} />}
      {shown.length === 0 ? (
        <Section>
          <Text style={{ padding: 16, color: c.secondary, fontSize: 15 }}>{t(favorites.length === 0 ? 'home.empty' : 'home.tab.empty')}</Text>
        </Section>
      ) : (
        <View style={{ gap: 12 }}>{shown.map((f) => (f.kind === 'badges' ? <LinesCard key={f.id} routes={f.routes} /> : <FavoriteCard key={f.id} fav={f} />))}</View>
      )}
      {nearby && <NearbyStops refreshes={refreshes} />}
    </Screen>
  )
}

/** The stops around you (its own component: with the setting off, Home doesn't look for them) */
function NearbyStops({ refreshes }: { refreshes: number }) {
  const t = useT()
  const c = useColors()
  const [radius] = useNearbyRadius()
  const { location, stations } = useNearbyStations(radius)
  const schedule = useSchedule()
  // Pull to refresh asks for the position again
  useEffect(() => {
    if (refreshes) location.request()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshes])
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
  )
}
