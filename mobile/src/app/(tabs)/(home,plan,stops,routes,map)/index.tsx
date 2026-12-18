import { useFavorites } from '@gone/shared/favorites'
import { useHomeNearby } from '@gone/shared/homeNearby'
import { useT } from '@gone/shared/i18n'
import { useNearbyRadius } from '@gone/shared/nearbyRadius'
import { useOpenTabByPlace } from '@gone/shared/tabByPlace'
import { useSchedule } from '@gone/shared/schedule/store'
import { useNearbyStations } from '@gone/shared/useNearbyStops'
import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useEffect, useState, type ReactNode } from 'react'
import { Linking, Pressable, View } from 'react-native'
import { Text } from '../../../components/Text'
import { FavoriteCard, LinesCard } from '../../../components/FavoriteCards'
import { GearIcon, LocationIcon } from '../../../components/Icons'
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
          <Text style={{ padding: 16, color: c.secondary, fontSize: 15 }}>
            {t(favorites.length === 0 ? 'home.empty' : 'home.tab.empty')}
            {/* Nothing saved at all: a way to the lines, where the stars are */}
            {favorites.length === 0 && (
              <>
                {' '}
                <Text onPress={() => router.navigate('/(routes)/routes')} accessibilityRole="link" style={{ color: c.accent, fontWeight: '500' }}>
                  {t('home.browseLines')}
                </Text>
              </>
            )}
          </Text>
        </Section>
      ) : (
        <View style={{ gap: 12 }}>{shown.map((f) => (f.kind === 'badges' ? <LinesCard key={f.id} routes={f.routes} /> : <FavoriteCard key={f.id} fav={f} />))}</View>
      )}
      {nearby && <NearbyStops refreshes={refreshes} />}
    </Screen>
  )
}

/** The stops around you (its own component: with the setting off, Home doesn't look for them), as web's NearbyList */
function NearbyStops({ refreshes }: { refreshes: number }) {
  const t = useT()
  const c = useColors()
  const [radius] = useNearbyRadius()
  const { location, query, stations } = useNearbyStations(radius)
  const schedule = useSchedule()
  // Pull to refresh asks for the position again
  useEffect(() => {
    if (refreshes) location.request()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshes])
  const link = { color: c.accent, fontWeight: '500' } as const
  const message: ReactNode = location.error ? (
    <>
      {location.error}.{'\n'}
      <Text style={{ fontSize: 13 }}>{t(location.denied ? 'nearby.appHint' : 'nearby.tryAgain')}</Text>
      {/* Refused for good, Android doesn't ask again: only the app's page in the phone's settings can allow it */}
      {location.denied && (
        <>
          {'\n'}
          <Text onPress={() => void Linking.openSettings()} accessibilityRole="link" style={link}>
            {t('nearby.openSettings')}
          </Text>
        </>
      )}
    </>
  ) : location.loading || !location.coords ? (
    t('nearby.finding')
  ) : query.isPending ? (
    t('nearby.loadingStops')
  ) : query.isError ? (
    <>
      {t('nearby.loadError')}{' '}
      <Text onPress={() => query.refetch()} accessibilityRole="button" style={link}>
        {t('common.retry')}
      </Text>
    </>
  ) : stations.length === 0 ? (
    schedule.ready ? (
      t('nearby.none', { n: radius })
    ) : (
      t('nearby.loadingStops')
    )
  ) : null
  const off = !location.coords && !location.loading
  return (
    <Section
      title={t('home.nearbyStops')}
      // A small pin by the heading asks for the position again (filled: one is in use, dimmed: looking for it)
      beside={
        <Pressable onPress={location.request} hitSlop={10} accessibilityRole="button" accessibilityLabel={t(location.coords ? 'nearby.update' : 'nearby.useMyLocation')} style={({ pressed }) => ({ opacity: pressed || location.loading ? 0.5 : 1 })}>
          <LocationIcon filled={!!location.coords} size={20} color={c.accent} />
        </Pressable>
      }
      trailing={
        // The Stops tab has the whole list (and Nearby departures)
        <Pressable onPress={() => router.navigate('/(stops)/stops')} hitSlop={8} accessibilityRole="link" style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
          <Text style={{ color: c.accent, fontSize: 15, fontWeight: '500' }}>{t('home.seeAll')}</Text>
        </Pressable>
      }
    >
      {/* Only without a position: a whole row that asks for it */}
      {off && (
        <Pressable onPress={location.request} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 0.5, borderBottomColor: c.separator, opacity: pressed ? 0.5 : 1 })}>
          <Text style={{ flex: 1, color: c.secondary, fontSize: 17 }}>{t('nearby.off')}</Text>
          <Text style={{ color: c.accent, fontSize: 17, fontWeight: '500' }}>{t('nearby.useMyLocation')}</Text>
        </Pressable>
      )}
      {message ? (
        <Message>{message}</Message>
      ) : (
        stations.slice(0, 5).map(({ station, distance }, i, all) => <StationRow key={station.stationId} station={station} distance={distance} last={i === all.length - 1} />)
      )}
    </Section>
  )
}
