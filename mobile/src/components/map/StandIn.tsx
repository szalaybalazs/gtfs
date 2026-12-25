import { memo, useEffect, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { AsSheet, standIn } from '../../lib/sheet'
import { RADIUS, SPACE, useColors } from '../../theme'
import Header from '../Header'

/** The part of the map a sheet over it takes (its first stop, `sheetAllowedDetents`) */
export const SHEET_PART = 0.42

/** How far down it is, 1 (away) to 0 (up), and what moves it: called straight from the tap, so it is on its way before anything is drawn again */
export function useStandIn() {
  const down = useSharedValue(1)
  return {
    down,
    raise: () => {
      standIn.shown = true
      down.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.cubic) })
    },
    lower: () => {
      standIn.shown = false
      down.value = 1
    },
  }
}

/**
 * What a sheet over the map looks like as it opens, drawn by the map itself: up right after the tap, when the real page still takes a weak
 * phone half a second to make. That one takes its place without a sign (`SheetPage`). It waits below, ready made. `children`: the page's
 * first card.
 */
export default memo(function StandIn({ down, height, children }: { down: SharedValue<number>; height: number; children: ReactNode }) {
  const c = useColors()
  const moved = useAnimatedStyle(() => ({ opacity: down.value < 1 ? 1 : 0, transform: [{ translateY: down.value * height }] }))
  return (
    // (it takes the touches, so none falls on the map under it, but answers none)
    <Animated.View pointerEvents="box-only" importantForAccessibility="no-hide-descendants" style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, height, overflow: 'hidden', backgroundColor: c.canvas, borderTopLeftRadius: RADIUS.sheet, borderTopRightRadius: RADIUS.sheet }, moved]}>
      <AsSheet>
        <Header />
      </AsSheet>
      <View style={{ paddingHorizontal: SPACE.gutter, paddingTop: SPACE.s }}>{children}</View>
    </Animated.View>
  )
})

/** Its card, a frame after the rest: made together with it, the slide skipped */
export function NextFrame({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(id)
  }, [])
  return ready ? children : null
}
