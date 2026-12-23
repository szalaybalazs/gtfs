import { CLOSE_MS, fillMs, OPENING, strungLine, viaAt } from '@gone/shared/trip'
import { useEffect, useState, type ReactNode } from 'react'
import Animated, { Easing, useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { scheduleOnRN } from 'react-native-worklets'

const AnimatedPath = Animated.createAnimatedComponent(Path)

/**
 * A ride's stops between, opened and closed by the chevron (iOS: ViaStops in JourneyView.swift): the line is pulled out into a
 * string and a drip fills it (owner, 2026-12-23). On the UI thread; the system's reduced motion shows them at once.
 */
export default function ViaStops({ open, color, count, children }: { open: boolean; color: string; count: number; children: () => ReactNode }) {
  const reduced = useReducedMotion()
  // Kept until it has closed
  const [there, setThere] = useState(open)
  if (open && !there) setThere(true)
  /** The rows' height, once they are laid out */
  const [full, setFull] = useState(0)
  const ms = useSharedValue(0)
  const opening = useSharedValue(open)
  useEffect(() => {
    if (!full) return
    const end = open ? OPENING.fillAfter + fillMs(count) : CLOSE_MS
    opening.value = open
    ms.value = reduced ? end : 0
    if (reduced) {
      if (!open) setThere(false)
      return
    }
    ms.value = withTiming(end, { duration: end, easing: Easing.linear }, (finished) => {
      'worklet'
      if (finished && !open) scheduleOnRN(setThere, false)
    })
    // (`full` only starts it: text that grows later just makes it taller)
  }, [open, full > 0, count, reduced, ms, opening])
  const box = useAnimatedStyle(() => ({ height: full * viaAt(ms.value, count, opening.value).grown }), [full, count])
  const rows = useAnimatedStyle(() => ({ opacity: opening.value ? 1 : Math.max(0, 1 - ms.value / 120) }))
  const line = useAnimatedProps(() => {
    const { grown, filled } = viaAt(ms.value, count, opening.value)
    return { d: strungLine(full * grown + 1, filled, !opening.value) }
  }, [full, count])
  if (!there) return null
  return (
    <Animated.View style={[{ overflow: 'hidden' }, box]}>
      {/* (whole pixels and one more: a fractional height left the last row of pixels unpainted) */}
      <Svg width={6} height={Math.ceil(full) + 1} style={{ position: 'absolute', top: 0, left: 77 }}>
        <AnimatedPath animatedProps={line} fill={color} />
      </Svg>
      <Animated.View onLayout={(e) => setFull(e.nativeEvent.layout.height)} style={[{ position: 'absolute', top: 0, left: 0, right: 0 }, rows]}>
        {children()}
      </Animated.View>
    </Animated.View>
  )
}
