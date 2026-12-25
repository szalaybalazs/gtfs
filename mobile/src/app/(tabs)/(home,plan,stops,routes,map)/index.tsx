import { favoritesOn, useFavorites, type Favorite } from '@gone/shared/favorites'
import { useHomeNearby } from '@gone/shared/homeNearby'
import { useT } from '@gone/shared/i18n'
import { useNearbyRadius } from '@gone/shared/nearbyRadius'
import { useOpenTabByPlace } from '@gone/shared/tabByPlace'
import { useSchedule } from '@gone/shared/schedule/store'
import { useNearbyStations } from '@gone/shared/useNearbyStops'
import { useQueryClient } from '@tanstack/react-query'
import { router, useFocusEffect } from 'expo-router'
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Alert, BackHandler, Linking, Pressable, View, type ViewStyle } from 'react-native'
import Animated, { useAnimatedRef, useAnimatedStyle, useReducedMotion, withTiming, type SharedValue } from 'react-native-reanimated'
import { Text } from '../../../components/Text'
import { FavoriteCard, LinesCard } from '../../../components/FavoriteCards'
import { ArrowRightIcon, GearIcon, LocationIcon, MinusIcon } from '../../../components/Icons'
import LinesSheet from '../../../components/LinesSheet'
import NameDialog from '../../../components/NameDialog'
import PickerSheet from '../../../components/PickerSheet'
import ReorderList from '../../../components/ReorderList'
import { Message, Screen, Section } from '../../../components/Screen'
import StationRow from '../../../components/StationRow'
import TabChips from '../../../components/TabChips'
import { Turn } from '../../../lib/useActive'
import { markFresh } from '../../../platform'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../../../theme'

/**
 * Home: the selected tab's favourites as one list of cards in their saved order, then the stops around you. "Edit" turns
 * the page itself into the editor, as on iOS (HomeView.swift): see `EditCard` and `TabChips`.
 */
export default function Home() {
  const t = useT()
  const c = useColors()
  const qc = useQueryClient()
  const { favorites, shown, tabs, tab, selectTab, move, remove, moveToTab, addTab, renameTab, moveTab, removeTab } = useFavorites()
  const [editing, setEditing] = useState(false)
  // The tabs opened so far stay ready out of sight: going back to one only shows it
  const [opened, setOpened] = useState([tab])
  if (!opened.includes(tab)) setOpened([...opened, tab])
  const cards = useMemo(() => opened.filter((id) => tabs.some((x) => x.id === id)).map((id) => ({ id, list: favoritesOn(favorites, tabs, id) })), [opened, favorites, tabs])
  useOpenTabByPlace(editing)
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
  const page = useAnimatedRef<Animated.ScrollView>()
  const [dragging, setDragging] = useState(false)
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null)
  const [tabOptions, setTabOptions] = useState(false)
  const [moving, setMoving] = useState<string | null>(null)
  const [lines, setLines] = useState<string | null>(null)
  // Back leaves edit mode first
  useFocusEffect(
    useCallback(() => {
      if (!editing) return
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setEditing(false)
        return true
      })
      return () => sub.remove()
    }, [editing]),
  )
  const nameOf = (x: { name: string }) => x.name || t('home.tab.main')
  const at = tabs.findIndex((x) => x.id === tab)
  const askRemove = (f: Favorite) =>
    // Which one, in the question: the badge is small and the cards sit close
    Alert.alert(t('fav.removeConfirm'), f.kind === 'badges' ? t('home.lines') : f.kind === 'lineStop' ? f.stopName : f.name, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('fav.remove'), style: 'destructive', onPress: () => remove(f.id) },
    ])
  const deleteTab = () => {
    const next = tabs.find((x) => x.id !== tab)
    if (!next) return
    // Nothing on it: nothing to ask about (as iOS)
    if (shown.length === 0) return removeTab(tab)
    Alert.alert(t('home.tab.delete'), t('home.tab.deleteHint', { name: nameOf(next) }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('home.tab.delete'), style: 'destructive', onPress: () => removeTab(tab) },
    ])
  }
  const tabActions: Record<string, () => void> = {
    rename: () => setNaming('rename'),
    left: () => moveTab(tab, -1),
    right: () => moveTab(tab, 1),
    delete: deleteTab,
  }
  return (
    <Screen
      title={t('nav.home')}
      refreshing={refreshing}
      // Not while editing: a pull would fight the drag
      onRefresh={editing ? undefined : refresh}
      scrollRef={page}
      scrollEnabled={!dragging}
      trailing={
        editing ? (
          <Pressable onPress={() => setEditing(false)} hitSlop={8} accessibilityRole="button" style={({ pressed }) => ({ padding: SPACE.xs, opacity: pressed ? 0.5 : 1 })}>
            <Text style={{ color: c.accent, ...TYPE.row, fontWeight: '600' }}>{t('common.done')}</Text>
          </Pressable>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
            <Pressable onPress={() => setEditing(true)} hitSlop={8} accessibilityRole="button" style={({ pressed }) => ({ padding: SPACE.xs, opacity: pressed ? 0.5 : 1 })}>
              <Text style={{ color: c.accent, ...TYPE.row, fontWeight: '500' }}>{t('fav.edit')}</Text>
            </Pressable>
            <Pressable onPress={() => router.push('/settings')} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('nav.settings')} style={({ pressed }) => ({ padding: SPACE.xs, opacity: pressed ? 0.5 : 1 })}>
              <GearIcon size={ICON.l} color={c.label} />
            </Pressable>
          </View>
        )
      }
    >
      {/* With one tab there is nothing to choose: no row until there are two (or while editing, to add one) */}
      {(tabs.length > 1 || editing) && (
        <TabChips
          tabs={tabs}
          tab={tab}
          onSelect={selectTab}
          edit={editing ? { onOptions: () => setTabOptions(true), onMove: (id, before) => moveTab(id, { before }), onAdd: () => setNaming('new') } : undefined}
        />
      )}
      {shown.length === 0 ? (
        <Section>
          <Text style={{ padding: SPACE.l, color: c.secondary, ...TYPE.body }}>
            {t(favorites.length === 0 ? 'home.empty' : 'home.tab.empty')}
            {/* Nothing saved at all: a way to the lines, where the stars are */}
            {favorites.length === 0 && !editing && (
              <>
                {' '}
                <Text onPress={() => router.navigate('/(routes)/routes')} accessibilityRole="link" style={{ color: c.accent, fontWeight: '500' }}>
                  {t('home.browseLines')}
                </Text>
              </>
            )}
          </Text>
        </Section>
      ) : editing ? (
        // Wider than the page's cards by what the corner badges need; the cards themselves are drawn narrower (EDIT_INSET)
        <View style={{ marginHorizontal: EDIT_INSET - BADGE_ROOM, marginTop: -BADGE_ROOM }}>
          <ReorderList
            items={shown}
            gap={0}
            scroll={page}
            onMove={move}
            onDragging={setDragging}
            render={(f, lifted) => <EditCard fav={f} lifted={lifted} onRemove={() => askRemove(f)} onMoveToTab={tabs.length > 1 ? () => setMoving(f.id) : undefined} onEditLines={() => setLines(f.id)} />}
          />
        </View>
      ) : null}
      {!editing && (
        <View style={shown.length === 0 && { position: 'absolute', opacity: 0 }}>
          {cards.map(({ id, list }) => (
            <TabCards key={id} list={list} on={id === tab} whole={id === opened[0]} />
          ))}
        </View>
      )}
      {nearby && <Nearby refreshes={refreshes} />}
      {/* The selected tab's chip in edit mode (iOS: its menu) */}
      <PickerSheet
        visible={tabOptions}
        onClose={() => setTabOptions(false)}
        groups={[
          {
            label: nameOf(tabs[at] ?? { name: '' }),
            value: '',
            options: [
              { value: 'rename', title: t('home.tab.rename') },
              ...(at > 0 ? [{ value: 'left', title: t('home.tab.left') }] : []),
              ...(at < tabs.length - 1 ? [{ value: 'right', title: t('home.tab.right') }] : []),
              ...(tabs.length > 1 ? [{ value: 'delete', title: t('home.tab.delete') }] : []),
            ],
            onChange: (what) => tabActions[what]?.(),
          },
        ]}
      />
      <PickerSheet
        visible={!!moving}
        onClose={() => setMoving(null)}
        groups={[{ label: t('home.tab.moveTo'), value: '', options: tabs.filter((x) => x.id !== tab).map((x) => ({ value: x.id, title: nameOf(x) })), onChange: (to) => moving && moveToTab(moving, to) }]}
      />
      {naming && (
        <NameDialog
          title={t(naming === 'new' ? 'home.tab.new' : 'home.tab.rename')}
          initial={naming === 'rename' ? (tabs[at]?.name ?? '') : ''}
          onClose={() => setNaming(null)}
          onDone={(name) => {
            if (!name) return
            if (naming === 'rename') renameTab(tab, name)
            else addTab(name)
          }}
        />
      )}
      {lines && <LinesSheet id={lines} onClose={() => setLines(null)} />}
    </Screen>
  )
}

/** Drawn again only when they change themselves, not with the page */
const LiveCard = memo(FavoriteCard)
const LineTiles = memo(LinesCard)

/**
 * One tab's cards. Drawing them all at once held a weak phone for over a second at a tap on a tab: a tab opened for the first time gets
 * its cards one after another (`whole`: the first tab, at the app's start, all of them), and out of sight (`on` false) it stays laid
 * out but neither drawn nor working.
 */
const TabCards = memo(function TabCards({ list, on, whole }: { list: Favorite[]; on: boolean; whole: boolean }) {
  const [made, setMade] = useState(whole ? Infinity : 1)
  const more = on && made < list.length
  useEffect(() => {
    if (!more) return
    const timer = setTimeout(() => setMade((n) => n + 1), 16)
    return () => clearTimeout(timer)
  }, [more, made])
  return (
    <View
      pointerEvents={on ? 'auto' : 'none'}
      importantForAccessibility={on ? 'auto' : 'no-hide-descendants'}
      style={[{ gap: SPACE.m }, !on && { position: 'absolute', top: 0, left: 0, right: 0, opacity: 0 }]}
    >
      {list.slice(0, made).map((f, i) => (
        <Turn key={f.id} at={i} on={on}>
          {f.kind === 'badges' ? <LineTiles routes={f.routes} /> : <LiveCard fav={f} />}
        </Turn>
      ))}
    </View>
  )
})

/** How much narrower than the page's cards an edit-mode card is on each side, and the room its cell keeps for the badges */
const EDIT_INSET = 8
const BADGE_ROOM = 14

/**
 * A favourite in edit mode (iOS's editCard): its real card, slightly smaller and opening nothing, with the Home Screen's
 * corner badges: a minus that asks before removing and, with more tabs, an arrow that moves it to another one. The badges
 * sit inside the cell (its padding), since Android gives no touches to what hangs outside its parent.
 */
function EditCard({ fav, lifted, onRemove, onMoveToTab, onEditLines }: { fav: Favorite; lifted: SharedValue<string | null>; onRemove: () => void; onMoveToTab?: () => void; onEditLines: () => void }) {
  const t = useT()
  const c = useColors()
  const reduced = useReducedMotion()
  const id = fav.id
  const shadow = useAnimatedStyle(() => ({ elevation: withTiming(lifted.value === id ? 8 : 0, { duration: reduced ? 0 : 150 }) }))
  return (
    <View style={{ paddingTop: BADGE_ROOM, paddingHorizontal: BADGE_ROOM }}>
      <Animated.View style={[{ borderRadius: RADIUS.card, backgroundColor: c.surface }, shadow]}>
        {/* Nothing in the card takes a touch: a hold anywhere on it lifts it */}
        <View pointerEvents="none">{fav.kind === 'badges' ? <LinesCard routes={fav.routes} inset={EDIT_INSET} /> : <FavoriteCard fav={fav} link={false} />}</View>
        {fav.kind === 'badges' && (
          <Pressable onPress={onEditLines} hitSlop={10} accessibilityRole="button" style={({ pressed }) => ({ alignSelf: 'flex-start', paddingHorizontal: SPACE.gutter, paddingTop: 2, paddingBottom: SPACE.m, opacity: pressed ? 0.5 : 1 })}>
            <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '500' }}>{t('home.editLines')}</Text>
          </Pressable>
        )}
      </Animated.View>
      <Badge label={t('fav.removeConfirm')} onPress={onRemove} style={{ left: BADGE_ROOM - 22 }}>
        <MinusIcon size={ICON.s} color="#262626" />
      </Badge>
      {onMoveToTab && (
        <Badge label={t('home.tab.moveTo')} onPress={onMoveToTab} style={{ right: BADGE_ROOM - 22 }}>
          <ArrowRightIcon size={ICON.s} color="#262626" />
        </Badge>
      )}
    </View>
  )
}

/** Edit-mode corner badge, like the Home Screen's: a small translucent grey circle with a dark glyph, in a 44 px target */
function Badge({ label, onPress, style, children }: { label: string; onPress: () => void; style: ViewStyle; children: ReactNode }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [{ position: 'absolute', top: BADGE_ROOM - 22, width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 }, style]}>
      <View style={{ width: 28, height: 28, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(219,219,219,0.92)', borderWidth: 0.5, borderColor: 'rgba(0,0,0,0.12)' }}>{children}</View>
    </Pressable>
  )
}

/** The stops around you (its own component: with the setting off, Home doesn't look for them), as web's NearbyList */
const Nearby = memo(function NearbyStops({ refreshes }: { refreshes: number }) {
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
      <Text style={{ ...TYPE.note }}>{t(location.denied ? 'nearby.appHint' : 'nearby.tryAgain')}</Text>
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
          <LocationIcon filled={!!location.coords} size={ICON.m} color={c.accent} />
        </Pressable>
      }
      trailing={
        // The Stops tab has the whole list (and Nearby departures)
        <Pressable onPress={() => router.navigate('/(stops)/stops')} hitSlop={8} accessibilityRole="link" style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
          <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '500' }}>{t('home.seeAll')}</Text>
        </Pressable>
      }
    >
      {/* Only without a position: a whole row that asks for it */}
      {off && (
        <Pressable onPress={location.request} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: SPACE.s, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.m, borderBottomWidth: 0.5, borderBottomColor: c.separator, opacity: pressed ? 0.5 : 1 })}>
          <Text style={{ flex: 1, color: c.secondary, ...TYPE.row }}>{t('nearby.off')}</Text>
          <Text style={{ color: c.accent, ...TYPE.row, fontWeight: '500' }}>{t('nearby.useMyLocation')}</Text>
        </Pressable>
      )}
      {message ? (
        <Message>{message}</Message>
      ) : (
        stations.slice(0, 5).map(({ station, distance }, i, all) => <StationRow key={station.stationId} station={station} distance={distance} last={i === all.length - 1} />)
      )}
    </Section>
  )
})
