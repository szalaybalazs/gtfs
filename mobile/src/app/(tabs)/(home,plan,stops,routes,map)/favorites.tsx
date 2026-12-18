import type { RouteRef } from '@gone/shared/api'
import { useFavorites, type Favorite } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState, type ReactNode } from 'react'
import { Alert, Modal, Pressable, View } from 'react-native'
import { Text, TextInput } from '../../../components/Text'
import { ScrollView } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Chevron from '../../../components/Chevron'
import DragList from '../../../components/DragList'
import Header from '../../../components/Header'
import { SwapIcon, TrashIcon } from '../../../components/Icons'
import PickerSheet from '../../../components/PickerSheet'
import RouteBadge from '../../../components/RouteBadge'
import { Message } from '../../../components/Screen'
import TabChips from '../../../components/TabChips'
import { SPACE, useColors } from '../../../theme'

/**
 * Home's editor. The chips pick the tab being edited ("+" adds one); the selected tab can be renamed, moved and deleted. Its
 * favourites are reordered by their handles, removed with the bin and sent to another tab. The Lines card's row opens its
 * lines as the same kind of list (`lines` param: that card's id).
 */
export default function FavoritesEdit() {
  const { lines } = useLocalSearchParams<{ lines?: string }>()
  return lines ? <LinesEdit id={lines} /> : <TabEdit />
}

function Page({ title, children }: { title: string; children: (setScrolling: (on: boolean) => void) => ReactNode }) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [scrolling, setScrolling] = useState(true)
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header title={title} />
      <ScrollView scrollEnabled={scrolling} contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: 8, paddingBottom: insets.bottom + 32, gap: 12 }}>
        {children(setScrolling)}
      </ScrollView>
    </View>
  )
}

function RemoveButton({ label, onPress }: { label: string; onPress: () => void }) {
  const c = useColors()
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ padding: 8, opacity: pressed ? 0.5 : 1 })}>
      <TrashIcon size={24} color={c.late} />
    </Pressable>
  )
}

const titleOf = (f: Favorite, lines: string) => (f.kind === 'badges' ? lines : f.kind === 'lineStop' ? f.stopName : f.name)

function TabEdit() {
  const t = useT()
  const c = useColors()
  const { shown, tabs, tab, move, remove, moveToTab, selectTab, addTab, renameTab, moveTab, removeTab } = useFavorites()
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const at = tabs.findIndex((x) => x.id === tab)
  const current = tabs[at]
  const nameOf = (x: { name: string }) => x.name || t('home.tab.main')
  const confirmDelete = () => {
    const next = tabs.find((x) => x.id !== tab)
    if (!next) return
    Alert.alert(t('home.tab.delete'), t('home.tab.deleteHint', { name: nameOf(next) }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('home.tab.delete'), style: 'destructive', onPress: () => removeTab(tab) },
    ])
  }
  const action = (label: string, onPress: () => void, tone = c.accent) => (
    <Pressable key={label} onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: c.fill, opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ color: tone, fontSize: 13, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  )
  return (
    <Page title={t('fav.editTitle')}>
      {(setScrolling) => (
        <>
          <TabChips tabs={tabs} tab={tab} onSelect={selectTab} onAdd={() => setNaming('new')} />
          <View accessibilityLabel={t('home.tab.options')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 4 }}>
            {action(t('home.tab.rename'), () => setNaming('rename'))}
            {at > 0 && action(t('home.tab.left'), () => moveTab(tab, -1))}
            {at < tabs.length - 1 && action(t('home.tab.right'), () => moveTab(tab, 1))}
            {tabs.length > 1 && action(t('home.tab.delete'), confirmDelete, c.late)}
          </View>
          {shown.length === 0 ? (
            <Message>{t(tabs.length > 1 ? 'home.tab.empty' : 'home.empty')}</Message>
          ) : (
            <>
              <Text style={{ color: c.secondary, fontSize: 13, paddingHorizontal: 4 }}>{t('fav.reorder')}</Text>
              <DragList
                items={shown}
                onMove={move}
                onDragging={(on) => setScrolling(!on)}
                handleLabel={t('fav.reorder')}
                render={(f) => {
                  const title = titleOf(f, t('home.lines'))
                  const badges = f.kind === 'lineStop' ? [f.route] : f.routes.slice(0, f.kind === 'badges' ? 4 : tabs.length > 1 ? 2 : 3)
                  const body = (
                    <>
                      <Text numberOfLines={1} style={{ flex: 1, color: c.label, fontSize: 17 }}>
                        {title}
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 3 }}>
                        {badges.map((r) => (
                          <RouteBadge key={r.routeId} route={r} fit />
                        ))}
                      </View>
                    </>
                  )
                  return (
                    <>
                      <RemoveButton label={t('routes.remove', { line: title })} onPress={() => remove(f.id)} />
                      {f.kind === 'badges' ? (
                        // The Lines card: its lines are edited on their own page
                        <Pressable
                          onPress={() => router.push({ pathname: '/favorites', params: { lines: f.id } })}
                          accessibilityRole="button"
                          accessibilityLabel={t('home.editLines')}
                          style={({ pressed }) => ({ flex: 1, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 8, opacity: pressed ? 0.5 : 1 })}
                        >
                          {body}
                          <Chevron />
                        </Pressable>
                      ) : (
                        body
                      )}
                      {tabs.length > 1 && (
                        <Pressable onPress={() => setMoving(f.id)} hitSlop={6} accessibilityRole="button" accessibilityLabel={t('home.tab.moveTo')} style={({ pressed }) => ({ padding: 6, opacity: pressed ? 0.5 : 1 })}>
                          <SwapIcon size={20} color={c.accent} />
                        </Pressable>
                      )}
                    </>
                  )
                }}
              />
            </>
          )}
          <PickerSheet
            visible={!!moving}
            onClose={() => setMoving(null)}
            groups={[{ label: t('home.tab.moveTo'), value: tab, options: tabs.map((x) => ({ value: x.id, title: nameOf(x) })), onChange: (to) => moving && to !== tab && moveToTab(moving, to) }]}
          />
          {naming && (
            <NameDialog
              title={t(naming === 'new' ? 'home.tab.new' : 'home.tab.rename')}
              initial={naming === 'rename' ? (current?.name ?? '') : ''}
              onClose={() => setNaming(null)}
              onDone={(name) => {
                if (!name) return
                if (naming === 'rename') renameTab(tab, name)
                else addTab(name)
              }}
            />
          )}
        </>
      )}
    </Page>
  )
}

/** The lines of a Lines card: drag to reorder, the bin takes one out (the last one takes the card with it) */
function LinesEdit({ id }: { id: string }) {
  const t = useT()
  const { favorites, setLines } = useFavorites()
  const card = favorites.find((f) => f.id === id)
  const routes: RouteRef[] = card?.kind === 'badges' ? card.routes : []
  const gone = routes.length === 0
  useEffect(() => {
    if (gone && router.canGoBack()) router.back()
  }, [gone])
  const move = (routeId: string, before: string | null) => {
    const list = routes.filter((r) => r.routeId !== routeId)
    const to = before == null ? -1 : list.findIndex((r) => r.routeId === before)
    list.splice(to < 0 ? list.length : to, 0, routes.find((r) => r.routeId === routeId)!)
    setLines(id, list)
  }
  return (
    <Page title={t('home.editLines')}>
      {(setScrolling) => (
        <DragList
          items={routes.map((route) => ({ id: route.routeId, route }))}
          onMove={move}
          onDragging={(on) => setScrolling(!on)}
          handleLabel={t('fav.reorder')}
          render={({ route }) => (
            <>
              <RemoveButton label={t('routes.remove', { line: route.shortName ?? route.routeId })} onPress={() => setLines(id, routes.filter((r) => r.routeId !== route.routeId))} />
              <RouteBadge route={route} />
              <View style={{ flex: 1 }} />
            </>
          )}
        />
      )}
    </Page>
  )
}

/** Asks for a name (a tab's): a small dialog with one field */
function NameDialog({ title, initial, onDone, onClose }: { title: string; initial: string; onDone: (name: string) => void; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const [name, setName] = useState(initial)
  const done = () => {
    onDone(name.trim())
    onClose()
  }
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} style={{ flex: 1, justifyContent: 'center', padding: 32, backgroundColor: 'rgba(0,0,0,0.3)' }}>
        <Pressable style={{ borderRadius: 20, padding: SPACE.gutter, gap: 12, backgroundColor: c.surface }}>
          <Text style={{ color: c.label, fontSize: 17, fontWeight: '600' }}>{title}</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            autoFocus
            maxLength={30}
            placeholder={t('home.tab.name')}
            placeholderTextColor={c.secondary}
            returnKeyType="done"
            onSubmitEditing={done}
            style={{ borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.fill, color: c.label, fontSize: 17 }}
          />
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 24 }}>
            <Pressable onPress={onClose} hitSlop={8}>
              <Text style={{ color: c.accent, fontSize: 17 }}>{t('common.cancel')}</Text>
            </Pressable>
            <Pressable onPress={done} hitSlop={8}>
              <Text style={{ color: c.accent, fontSize: 17, fontWeight: '600' }}>{t('common.done')}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}
