import * as Haptics from 'expo-haptics'
import { useEffect, type ReactNode } from 'react'
import { View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { ICON, RADIUS, SPACE, useColors } from '../theme'
import { MenuIcon } from './Icons'

export const DRAG_ROW = 60

/**
 * Rows of one height that are reordered by dragging the handle at their right end. The lifted row follows the finger (its
 * position is never animated while held) and the others slide out of its way; letting go reports where it landed:
 * `onMove(id, before)`, `before` being the row now under it (null: it is last). `onDragging` lets the page stop scrolling.
 */
export default function DragList<T extends { id: string }>({
  items,
  render,
  onMove,
  onDragging,
  handleLabel,
}: {
  items: T[]
  render: (item: T) => ReactNode
  onMove: (id: string, before: string | null) => void
  onDragging: (on: boolean) => void
  handleLabel: string
}) {
  const c = useColors()
  const ids = items.map((x) => x.id)
  const key = ids.join('\n')
  // Where each row sits while dragging (ids top to bottom); back in line with the list after each change
  const order = useSharedValue(ids)
  useEffect(() => {
    order.value = key ? key.split('\n') : []
  }, [key, order])
  const dragging = useSharedValue<string | null>(null)
  const dragY = useSharedValue(0)
  // Shrinks with the rows sliding up after a removal, so the last one isn't cut off
  const listStyle = useAnimatedStyle(() => ({ height: withTiming(items.length * DRAG_ROW, { duration: 150 }) }), [items.length])
  const onGrab = () => {
    onDragging(true)
    void Haptics.selectionAsync()
  }
  const onDrop = (id: string, before: string | null, moved: boolean) => {
    onDragging(false)
    if (moved) onMove(id, before)
  }
  return (
    <Animated.View style={[{ backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' }, listStyle]}>
      {items.map((item, i) => (
        <Row key={item.id} id={item.id} index={i} count={items.length} order={order} dragging={dragging} dragY={dragY} onGrab={onGrab} onDrop={onDrop} handleLabel={handleLabel}>
          {render(item)}
        </Row>
      ))}
    </Animated.View>
  )
}

function Row({
  id,
  index,
  count,
  order,
  dragging,
  dragY,
  onGrab,
  onDrop,
  handleLabel,
  children,
}: {
  id: string
  index: number
  count: number
  order: SharedValue<string[]>
  dragging: SharedValue<string | null>
  dragY: SharedValue<number>
  onGrab: () => void
  onDrop: (id: string, before: string | null, moved: boolean) => void
  handleLabel: string
  children: ReactNode
}) {
  const c = useColors()
  const y = useSharedValue(index * DRAG_ROW)
  const from = useSharedValue(0)
  // Others slide out of the way as the dragged row passes them
  useAnimatedReaction(
    () => order.value.indexOf(id),
    (i, prev) => {
      if (i < 0 || i === prev || dragging.value === id) return
      y.value = prev == null ? i * DRAG_ROW : withTiming(i * DRAG_ROW, { duration: 150 })
    },
  )
  const pan = usePanGesture({
    minDistance: 0,
    onActivate: () => {
      'worklet'
      const i = order.value.indexOf(id)
      from.value = i
      dragY.value = i * DRAG_ROW
      dragging.value = id
      scheduleOnRN(onGrab)
    },
    onUpdate: (e) => {
      'worklet'
      if (dragging.value !== id) return
      dragY.value = Math.max(0, Math.min((count - 1) * DRAG_ROW, from.value * DRAG_ROW + e.translationY))
      const to = Math.round(dragY.value / DRAG_ROW)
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
      // From where the finger left it to its slot
      y.value = dragY.value
      y.value = withTiming(to * DRAG_ROW, { duration: 150 })
      dragging.value = null
      scheduleOnRN(onDrop, id, order.value[to + 1] ?? null, to !== from.value)
    },
  })
  const style = useAnimatedStyle(() => {
    const mine = dragging.value === id
    return { transform: [{ translateY: mine ? dragY.value : y.value }], zIndex: mine ? 2 : 1, elevation: mine ? 6 : 0, shadowOpacity: mine ? 0.2 : 0 }
  })
  return (
    <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, height: DRAG_ROW, backgroundColor: c.surface, borderBottomWidth: 0.5, borderBottomColor: c.separator }, style]}>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.s, paddingLeft: SPACE.xs, paddingRight: SPACE.gutter }}>
        {children}
        <GestureDetector gesture={pan}>
          <View hitSlop={8} style={{ paddingVertical: SPACE.m, paddingLeft: SPACE.s }} accessibilityLabel={handleLabel}>
            <MenuIcon size={ICON.l} color={c.secondary} />
          </View>
        </GestureDetector>
      </View>
    </Animated.View>
  )
}
