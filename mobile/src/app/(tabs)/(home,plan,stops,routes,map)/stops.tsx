import { useT } from '@gone/shared/i18n'
import { useStationList } from '@gone/shared/useStationList'
import { router } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Chevron from '../../../components/Chevron'
import { LocationIcon, SearchIcon } from '../../../components/Icons'
import { Message } from '../../../components/Screen'
import StationRow from '../../../components/StationRow'
import { SPACE, useColors } from '../../../theme'

/** Stops tab: every stop group, nearest first, searchable (web's StopsPage, same hook) */
export default function Stops() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [search, setSearch] = useState('')
  const list = useStationList(search)
  const header = (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: 12, gap: 12 }}>
      <Text style={{ color: c.label, fontSize: 34, fontWeight: '700', paddingHorizontal: 4 }}>{t('tab.stops')}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.fill, borderRadius: 10, paddingHorizontal: 10, gap: 6 }}>
        <SearchIcon size={16} color={c.secondary} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={t('search.stops')}
          placeholderTextColor={c.secondary}
          style={{ flex: 1, color: c.label, fontSize: 17, paddingVertical: 8 }}
          autoCorrect={false}
          returnKeyType="search"
        />
      </View>
      {!search && (
        <View style={{ borderRadius: 16, overflow: 'hidden', backgroundColor: c.surface }}>
          <Pressable onPress={() => router.push('/nearby')} android_ripple={{ color: c.fill }} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row }}>
            <LocationIcon size={20} color={c.accent} />
            <Text style={{ flex: 1, color: c.label, fontSize: 17, fontWeight: '500' }}>{t('stops.nearbyRow')}</Text>
            <Chevron />
          </Pressable>
        </View>
      )}
    </View>
  )
  const empty = list.locating ? (
    <Message>{t('nearby.finding')}</Message>
  ) : list.isError ? (
    <Message>{t('nearby.loadError')}</Message>
  ) : list.isPending ? (
    <ActivityIndicator style={{ padding: 24 }} color={c.secondary} />
  ) : (
    <Message>{t('search.noStopMatch', { q: list.debounced })}</Message>
  )
  return (
    <FlatList
      style={{ flex: 1, backgroundColor: c.canvas }}
      contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingBottom: 32 }}
      data={list.stations}
      keyExtractor={({ station }) => station.stationId}
      ListHeaderComponent={header}
      ListEmptyComponent={<View style={{ backgroundColor: c.surface, borderRadius: 16 }}>{empty}</View>}
      // Rows on one rounded card: round the first and last
      renderItem={({ item: { station, distance }, index }) => (
        <View
          style={{
            backgroundColor: c.surface,
            borderTopLeftRadius: index === 0 ? 16 : 0,
            borderTopRightRadius: index === 0 ? 16 : 0,
            borderBottomLeftRadius: index === list.stations.length - 1 ? 16 : 0,
            borderBottomRightRadius: index === list.stations.length - 1 ? 16 : 0,
            overflow: 'hidden',
          }}
        >
          <StationRow station={station} distance={distance} last={index === list.stations.length - 1} />
        </View>
      )}
      onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && list.fetchNextPage()}
      onEndReachedThreshold={1}
      keyboardShouldPersistTaps="handled"
      // Rows are tall cards: fewer kept around the screen than the default 21 screens
      windowSize={7}
      maxToRenderPerBatch={8}
      keyboardDismissMode="on-drag"
    />
  )
}
