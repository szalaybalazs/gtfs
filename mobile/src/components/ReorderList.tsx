import * as Haptics from 'expo-haptics'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useWindowDimensions } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { scrollTo, useAnimatedReaction, useAnimatedStyle, useFrameCallback, useReducedMotion, useScrollOffset, useSharedValue, withTiming, type AnimatedRef, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'

/** What the cells share while one is lifted */
type Drag = {
  gap: number
  ms: number
  horizontal: boolean
  order: SharedValue<string[]>
  sizes: SharedValue<Record<string, number>>
  lifted: SharedValue<string | null>
  /** The one let go last: it stays above the others while it glides into its place */
  last: SharedValue<string | null>
  pos: SharedValue<number>
  trans: SharedValue<number>
  finger: SharedValue<number>
  slots: SharedValue<number[]>
  lift: (id: string) => void
  place: () => void
  drop: (id: string) => void
}

/**
 * Cards (or chips, `horizontal`) of any size that are reordered by a long press anywhere on one, then a drag (iOS's
 * ReorderList in HomeView.swift). The lifted one follows the finger, the others make way as it passes them; letting go
 * reports `onMove(id, before)` (`before`: the one now after it, null: it is last). Every cell is placed by its measured
 * size and the order held on the UI thread, not by React's order, so nothing jumps when the saved order arrives.
 * A finger that moves before the hold completes scrolls the page as usual. `scroll`: the page, scrolled under a card held
 * near its top or bottom edge. `render`'s second argument is the lifted id, for a shadow.
 */
export default function ReorderList<T extends { id: string }>({
  items,
  render,
  onMove,
  onDragging,
  horizontal = false,
  gap = 8,
  scroll,
}: {
  items: T[]
  render: (item: T, lifted: SharedValue<string | null>) => ReactNode
  onMove: (id: string, before: string | null) => void
  onDragging?: (on: boolean) => void
  horizontal?: boolean
  gap?: number
  scroll?: AnimatedRef<Animated.ScrollView>
}) {
  const ms = useReducedMotion() ? 0 : 180
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const ids = items.map((x) => x.id)
  const key = ids.join('\n')
  const order = useSharedValue(ids)
  useEffect(() => {
    order.value = key ? key.split('\n') : []
  }, [key, order])
  // Each cell's size along the list, and (sideways) the tallest one: the cells are absolute, so the box needs a height
  const sizes = useSharedValue<Record<string, number>>({})
  const cross = useSharedValue(0)
  const measured = useRef<Record<string, number>>({})
  // Until every cell has been measured they lie in the ordinary flow, so the first frames look right: absolute cells without a
  // size sat on each other and the page below slid under them (seen on the phone, 2026-12-18)
  const [ready, setReady] = useState(false)
  const tallest = useRef(0)
  const onSize = (id: string, main: number, other: number) => {
    if (measured.current[id] !== main) {
      measured.current[id] = main
      sizes.value = { ...measured.current }
    }
    if (other > tallest.current) cross.value = tallest.current = other
    if (!ready && ids.every((x) => measured.current[x] != null)) setReady(true)
  }
  const lifted = useSharedValue<string | null>(null)
  const last = useSharedValue<string | null>(null)
  const pos = useSharedValue(0)
  const start = useSharedValue(0)
  const from = useSharedValue(0)
  const trans = useSharedValue(0)
  const finger = useSharedValue(0)
  // Where the lifted cell starts when it sits before each of the others (one more: the end), from their sizes alone
  const slots = useSharedValue<number[]>([])
  const offset = useScrollOffset(scroll ?? null)
  const startOffset = useSharedValue(0)
  const onGrab = () => {
    onDragging?.(true)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
  }
  const onPass = () => void Haptics.selectionAsync()
  const onDrop = (id: string, before: string | null, moved: boolean) => {
    onDragging?.(false)
    if (moved) onMove(id, before)
  }
  const lift = (id: string) => {
    'worklet'
    const i = order.value.indexOf(id)
    if (i < 0) return
    const s = [0]
    for (const other of order.value) if (other !== id) s.push(s[s.length - 1] + (sizes.value[other] ?? 0) + gap)
    slots.value = s
    from.value = i
    start.value = pos.value = s[i]
    trans.value = 0
    startOffset.value = offset.value
    lifted.value = id
    scheduleOnRN(onGrab)
  }
  const place = () => {
    'worklet'
    const id = lifted.value
    const s = slots.value
    if (!id || s.length === 0) return
    // The page may have scrolled under the finger since the card was lifted
    const at = Math.max(0, Math.min(s[s.length - 1], start.value + trans.value + offset.value - startOffset.value))
    pos.value = at
    const now = order.value.indexOf(id)
    let near = now
    for (let i = 0; i < s.length; i++) if (Math.abs(s[i] - at) < Math.abs(s[near] - at)) near = i
    // Clearly nearer, so a finger resting on the border doesn't flip it
    if (near !== now && Math.abs(s[near] - at) + 12 < Math.abs(s[now] - at)) {
      const next = order.value.filter((x) => x !== id)
      next.splice(near, 0, id)
      order.value = next
      scheduleOnRN(onPass)
    }
  }
  const drop = (id: string) => {
    'worklet'
    const to = order.value.indexOf(id)
    last.value = id
    lifted.value = null
    scheduleOnRN(onDrop, id, order.value[to + 1] ?? null, to !== from.value)
  }
  // A card held near the page's top or bottom edge: the page scrolls under it
  useFrameCallback(() => {
    'worklet'
    if (!scroll || horizontal || !lifted.value) return
    const band = 70
    const top = insets.top + band
    const bottom = height - insets.bottom - 90 - band
    const y = finger.value
    const speed = y < top ? Math.max(-1, (y - top) / band) : y > bottom ? Math.min(1, (y - bottom) / band) : 0
    if (speed === 0) return
    scrollTo(scroll, 0, Math.max(0, offset.value + speed * 10), false)
    place()
  })
  const box = useAnimatedStyle(() => {
    let total = 0
    for (const id of order.value) total += (sizes.value[id] ?? 0) + gap
    total = Math.max(0, total - gap)
    return horizontal ? { width: total, height: cross.value } : { height: total }
  })
  const drag: Drag = { gap, ms, horizontal, order, sizes, lifted, last, pos, trans, finger, slots, lift, place, drop }
  return (
    <Animated.View style={ready ? box : { flexDirection: horizontal ? 'row' : 'column', gap }}>
      {items.map((item) => (
        <Cell key={item.id} id={item.id} drag={drag} onSize={onSize} ready={ready}>
          {render(item, lifted)}
        </Cell>
      ))}
    </Animated.View>
  )
}

function Cell({ id, drag, onSize, ready, children }: { id: string; drag: Drag; onSize: (id: string, main: number, other: number) => void; ready: boolean; children: ReactNode }) {
  const { gap, ms, horizontal, order, sizes, lifted, last, pos, trans, finger, slots, lift, place, drop } = drag
  const at = useSharedValue(0)
  // Hidden until everything before it is measured: unplaced cells would lie on top of each other
  const placed = useSharedValue(false)
  useAnimatedReaction(
    () => {
      let to = 0
      for (const other of order.value) {
        if (other === id) return to
        const size = sizes.value[other]
        if (size == null) return -1
        to += size + gap
      }
      return -1
    },
    (to, prev) => {
      if (to < 0 || to === prev || lifted.value === id) return
      at.value = placed.value ? withTiming(to, { duration: ms }) : to
      placed.value = true
    },
  )
  const pan = usePanGesture({
    // A hold lifts it; a finger that moves first fails this, and the page (or the row of chips) scrolls
    activateAfterLongPress: 300,
    onActivate: (e) => {
      'worklet'
      if (lifted.value) return
      finger.value = e.absoluteY
      lift(id)
    },
    onUpdate: (e) => {
      'worklet'
      if (lifted.value !== id) return
      trans.value = horizontal ? e.translationX : e.translationY
      finger.value = e.absoluteY
      place()
    },
    onFinalize: () => {
      'worklet'
      if (lifted.value !== id) return
      // From where the finger left it to its place
      at.value = pos.value
      at.value = withTiming(slots.value[order.value.indexOf(id)] ?? pos.value, { duration: ms })
      drop(id)
    },
  })
  const style = useAnimatedStyle(() => {
    const mine = lifted.value === id
    const to = mine ? pos.value : at.value
    const scale = withTiming(mine ? 1.03 : 1, { duration: ms })
    return { opacity: placed.value ? 1 : 0, zIndex: mine ? 3 : last.value === id ? 2 : 1, transform: horizontal ? [{ translateX: to }, { scale }] : [{ translateY: to }, { scale }] }
  })
  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout
          onSize(id, horizontal ? width : height, horizontal ? height : width)
        }}
        style={ready ? [{ position: 'absolute', top: 0, left: 0 }, !horizontal && { right: 0 }, style] : undefined}
      >
        {children}
      </Animated.View>
    </GestureDetector>
  )
}
