import { useFavorites, type Favorite } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import * as Haptics from 'expo-haptics'
import { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { GestureDetector, ScrollView, usePanGesture } from 'react-native-gesture-handler'
import Animated, { useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import Header from '../../../components/Header'
import { MenuIcon, TrashIcon } from '../../../components/Icons'
import { Message } from '../../../components/Screen'
import RouteBadge from '../../../components/RouteBadge'
import { SPACE, useColors } from '../../../theme'

const ROW = 60

const titleOf = (f: Favorite) => (f.kind === 'line' ? (f.route.shortName ?? '') : f.kind === 'lineStop' ? f.stopName : f.name)

/**
 * Edit favourites: drag the handles to reorder, the bin removes one (iOS's FavoritesEditView). The order is the one Home
 * uses within each group.
 */
export default function FavoritesEdit() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const { favorites, move, remove } = useFavorites()
  const [scrolling, setScrolling] = useState(true)
  const ids = favorites.map((f) => f.id)
  const key = ids.join('\n')
  // Where each row sits while dragging (ids top to bottom); back in line with the store after each change
  const order = useSharedValue(ids)
  useEffect(() => {
    order.value = key ? key.split('\n') : []
  }, [key, order])
  const dragging = useSharedValue<string | null>(null)
  const dragY = useSharedValue(0)
  const from = useSharedValue(0)

  // Shrinks with the rows sliding up after a removal, so the last one isn't cut off
  const listStyle = useAnimatedStyle(() => ({ height: withTiming(favorites.length * ROW, { duration: 150 }) }), [favorites.length])

  const onGrab = () => {
    setScrolling(false)
    void Haptics.selectionAsync()
  }
  const onDrop = (a: number, b: number) => {
    setScrolling(true)
    move(a, b)
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header title={t('fav.editTitle')} />
      {favorites.length === 0 ? (
        <Message>{t('home.empty')}</Message>
      ) : (
        <ScrollView scrollEnabled={scrolling} contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: 8, paddingBottom: insets.bottom + 32 }}>
          <Text style={{ color: c.secondary, fontSize: 13, paddingHorizontal: 4, paddingBottom: 8 }}>{t('fav.reorderHint')}</Text>
          <Animated.View style={[{ backgroundColor: c.surface, borderRadius: 16, overflow: 'hidden' }, listStyle]}>
            {favorites.map((f, i) => (
              <EditRow
                key={f.id}
                fav={f}
                index={i}
                count={favorites.length}
                order={order}
                dragging={dragging}
                dragY={dragY}
                from={from}
                onGrab={onGrab}
                onDrop={onDrop}
                onRemove={() => remove(f.id)}
                removeLabel={t('routes.remove', { line: titleOf(f) })}
              />
            ))}
          </Animated.View>
        </ScrollView>
      )}
    </View>
  )
}

function EditRow({
  fav,
  index,
  count,
  order,
  dragging,
  dragY,
  from,
  onGrab,
  onDrop,
  onRemove,
  removeLabel,
}: {
  fav: Favorite
  index: number
  count: number
  order: SharedValue<string[]>
  dragging: SharedValue<string | null>
  dragY: SharedValue<number>
  from: SharedValue<number>
  onGrab: () => void
  onDrop: (from: number, to: number) => void
  onRemove: () => void
  removeLabel: string
}) {
  const c = useColors()
  const id = fav.id
  const y = useSharedValue(index * ROW)
  // Others slide out of the way as the dragged row passes them
  useAnimatedReaction(
    () => order.value.indexOf(id),
    (i, prev) => {
      if (i < 0 || i === prev || dragging.value === id) return
      y.value = prev == null ? i * ROW : withTiming(i * ROW, { duration: 150 })
    },
  )
  const pan = usePanGesture({
    minDistance: 0,
    onActivate: () => {
      'worklet'
      const i = order.value.indexOf(id)
      from.value = i
      dragY.value = i * ROW
      dragging.value = id
      scheduleOnRN(onGrab)
    },
    onUpdate: (e) => {
      'worklet'
      if (dragging.value !== id) return
      dragY.value = Math.max(0, Math.min((count - 1) * ROW, from.value * ROW + e.translationY))
      const to = Math.round(dragY.value / ROW)
      const now = order.value.indexOf(id)
      if (to !== now && now >= 0) {
        const next = order.value.slice()
        next.splice(now, 1)
        next.splice(to, 0, id)
        order.value = next
      }
    },
    onFinalize: () => {
      'worklet'
      if (dragging.value !== id) return
      const to = order.value.indexOf(id)
      y.value = dragY.value
      y.value = withTiming(to * ROW, { duration: 150 })
      dragging.value = null
      scheduleOnRN(onDrop, from.value, to)
    },
  })
  const style = useAnimatedStyle(() => {
    const mine = dragging.value === id
    return {
      transform: [{ translateY: mine ? dragY.value : y.value }],
      zIndex: mine ? 2 : 1,
      elevation: mine ? 6 : 0,
      shadowOpacity: mine ? 0.2 : 0,
    }
  })
  const routes = fav.kind === 'lines' || fav.kind === 'stop' || fav.kind === 'station' ? fav.routes.slice(0, 3) : []
  const badge = fav.kind === 'line' || fav.kind === 'lineStop' ? fav.route : null
  return (
    <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, height: ROW, backgroundColor: c.surface, borderBottomWidth: 0.5, borderBottomColor: c.separator }, style]}>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 4, paddingRight: SPACE.gutter }}>
        <Pressable onPress={onRemove} hitSlop={6} accessibilityRole="button" accessibilityLabel={removeLabel} style={({ pressed }) => ({ padding: 8, opacity: pressed ? 0.5 : 1 })}>
          <TrashIcon size={24} color={c.late} />
        </Pressable>
        {badge && <RouteBadge route={badge} fit />}
        <Text numberOfLines={1} style={{ flex: 1, color: c.label, fontSize: 17 }}>
          {fav.kind === 'line' ? '' : titleOf(fav)}
        </Text>
        <View style={{ flexDirection: 'row', gap: 3 }}>
          {routes.map((r) => (
            <RouteBadge key={r.routeId} route={r} fit />
          ))}
        </View>
        <GestureDetector gesture={pan}>
          <View hitSlop={8} style={{ paddingVertical: 12, paddingLeft: 8 }} accessibilityLabel="Drag">
            <MenuIcon size={24} color={c.secondary} />
          </View>
        </GestureDetector>
      </View>
    </Animated.View>
  )
}
