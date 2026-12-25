import { useT } from '@gone/shared/i18n'
import { useStationList } from '@gone/shared/useStationList'
import { router } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native'
import { Text, TextInput } from '../../../components/Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RangeIcon, SearchIcon } from '../../../components/Icons'
import { Message } from '../../../components/Screen'
import StationRow from '../../../components/StationRow'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../../../theme'

/** Stops tab: every stop group, nearest first, searchable (web's StopsPage, same hook) */
export default function Stops() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [search, setSearch] = useState('')
  const list = useStationList(search)
  const header = (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: SPACE.gutter, gap: SPACE.l }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.xs }}>
        <Text style={{ flex: 1, color: c.label, ...TYPE.page }}>{t('tab.stops')}</Text>
        <Pressable onPress={() => router.push('/nearby')} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('stops.nearbyRow')} style={({ pressed }) => ({ padding: SPACE.xs, opacity: pressed ? 0.5 : 1 })}>
          <RangeIcon size={ICON.l} color={c.label} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.fill, borderRadius: RADIUS.control, paddingHorizontal: SPACE.s, gap: SPACE.xs }}>
        <SearchIcon size={ICON.s} color={c.secondary} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={t('search.stops')}
          placeholderTextColor={c.secondary}
          style={{ flex: 1, color: c.label, ...TYPE.row, paddingVertical: SPACE.s }}
          autoCorrect={false}
          returnKeyType="search"
        />
      </View>
    </View>
  )
  const empty = list.locating ? (
    <Message>{t('nearby.finding')}</Message>
  ) : list.isError ? (
    <Message>
      {t('nearby.loadError')}{' '}
      <Text onPress={() => list.refetch()} accessibilityRole="button" style={{ color: c.accent, fontWeight: '500' }}>
        {t('common.retry')}
      </Text>
    </Message>
  ) : list.isPending ? (
    <ActivityIndicator style={{ padding: SPACE.xl }} color={c.secondary} />
  ) : (
    <Message>{t('search.noStopMatch', { q: list.debounced })}</Message>
  )
  return (
    <FlatList
      style={{ flex: 1, backgroundColor: c.canvas }}
      contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingBottom: SPACE.xl }}
      data={list.stations}
      keyExtractor={({ station }) => station.stationId}
      ListHeaderComponent={header}
      ListEmptyComponent={<View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card }}>{empty}</View>}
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
      initialNumToRender={4}
      maxToRenderPerBatch={3}
      keyboardDismissMode="on-drag"
    />
  )
}
