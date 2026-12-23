import type { RouteRef } from '@gone/shared/api'
import { useFavorites } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { useEffect, useState } from 'react'
import { Pressable, useWindowDimensions, View } from 'react-native'
import { GestureHandlerRootView, ScrollView } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ICON, RADIUS, SPACE, useColors } from '../theme'
import BottomSheet from './BottomSheet'
import DragList, { DRAG_ROW } from './DragList'
import { MinusIcon } from './Icons'
import RouteBadge from './RouteBadge'

/**
 * The lines of a Lines card (`id`), in a sheet as iOS's LinesEditor: drag by the handles, the minus takes one out (the
 * last one takes the card with it, and the sheet). The sheet is its own window: gestures need their own root view in it.
 */
export default function LinesSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const { favorites, setLines } = useFavorites()
  const [scrolling, setScrolling] = useState(true)
  const card = favorites.find((f) => f.id === id)
  const routes: RouteRef[] = card?.kind === 'badges' ? card.routes : []
  const gone = routes.length === 0
  useEffect(() => {
    if (gone) onClose()
  }, [gone, onClose])
  if (gone) return null
  const move = (routeId: string, before: string | null) => {
    const list = routes.filter((r) => r.routeId !== routeId)
    const to = before == null ? -1 : list.findIndex((r) => r.routeId === before)
    list.splice(to < 0 ? list.length : to, 0, routes.find((r) => r.routeId === routeId)!)
    setLines(id, list)
  }
  return (
    <BottomSheet onClose={onClose} title={t('home.editLines')}>
      {() => (
        <GestureHandlerRootView style={{ paddingBottom: insets.bottom + SPACE.gutter }}>
          {/* As tall as its rows, up to most of the screen */}
          <ScrollView scrollEnabled={scrolling} style={{ height: Math.min(routes.length * DRAG_ROW, height * 0.6), marginHorizontal: SPACE.gutter }}>
            <DragList
              items={routes.map((route) => ({ id: route.routeId, route }))}
              onMove={move}
              onDragging={(on) => setScrolling(!on)}
              handleLabel={t('fav.reorder')}
              render={({ route }) => (
                <>
                  <Pressable
                    onPress={() => setLines(id, routes.filter((r) => r.routeId !== route.routeId))}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={t('routes.remove', { line: route.shortName ?? route.routeId })}
                    style={({ pressed }) => ({ padding: SPACE.s, opacity: pressed ? 0.5 : 1 })}
                  >
                    <View style={{ width: 22, height: 22, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: c.late }}>
                      <MinusIcon size={ICON.s} color="#ffffff" />
                    </View>
                  </Pressable>
                  <RouteBadge route={route} />
                  <View style={{ flex: 1 }} />
                </>
              )}
            />
          </ScrollView>
        </GestureHandlerRootView>
      )}
    </BottomSheet>
  )
}
