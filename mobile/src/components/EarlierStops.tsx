import { fillMs, OPENING, openingAt, pulledLine, stopInWait } from '@gone/shared/trip'
import { nearBlack } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native'
import { Text } from './Text'
import Animated, { Easing, FadeInLeft, FadeOut, useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, ZoomIn } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import Svg, { Path } from 'react-native-svg'
import { useColors } from '../theme'
import { ChevronUpIcon } from './Icons'

const CLOSED = 44
const AnimatedPath = Animated.createAnimatedComponent(Path)
/** The fold is opening: its line is drawn here, the rows leave theirs out */
const Opening = createContext(false)

/**
 * "12 earlier stops", and those stops once it is tapped (iOS: EarlierStops). They are made then. The list opening
 * pulls its line out into a thin string; the line then fills up from the vehicle's end, a drip climbing it, and each stop appears
 * as it is reached (owner, 2026-12-23). All on the UI thread; the system's reduced motion shows them at once.
 */
export default function EarlierStops({
  count,
  rowHeight,
  color,
  indented,
  atTop,
  children,
}: {
  count: number
  rowHeight: number
  color: string
  /** The rows have a column of minutes before the line */
  indented: boolean
  /** At the top of the list its line begins as a drip; under a stop that stays shown that stop's runs out into a point first */
  atTop: boolean
  /** The rows, `count` of them, each `rowHeight` tall */
  children: () => ReactNode
}) {
  const t = useT()
  const c = useColors()
  const reduced = useReducedMotion()
  const [opened, setOpened] = useState(false)
  const [done, setDone] = useState(false)
  // Milliseconds since the tap
  const ms = useSharedValue(0)
  const full = count * rowHeight, total = OPENING.fillAfter + fillMs(count)
  useEffect(() => {
    if (!opened) return
    if (reduced) {
      ms.value = total
      setDone(true)
    } else
      ms.value = withTiming(total, { duration: total, easing: Easing.linear }, (finished) => {
        'worklet'
        if (finished) scheduleOnRN(setDone, true)
      })
  }, [opened, reduced, ms, total])
  const box = useAnimatedStyle(() => ({ height: CLOSED + (full - CLOSED) * openingAt(ms.value, count).grown }), [full, count])
  const line = useAnimatedProps(() => {
    const { grown, filled } = openingAt(ms.value, count), height = CLOSED + (full - CLOSED) * grown
    return { d: pulledLine(atTop, height, Math.min(height, full * filled), CLOSED) }
  }, [full, count, atTop])
  return (
    <Animated.View style={[{ overflow: 'hidden' }, box]}>
      {/* Held at the bottom: the stops next to the vehicle are there first, the earlier ones appear above them */}
      {!done && (
        <Svg width={12} height={Math.max(full, CLOSED)} style={{ position: 'absolute', top: 0, left: (indented ? 38 : 12) + 8, opacity: 0.45 }}>
          <AnimatedPath x={2} animatedProps={line} fill={color} stroke={nearBlack(color) ? c.lineEdge : undefined} />
        </Svg>
      )}
      {opened && (
        <Opening.Provider value={!done}>
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: full }}>{children()}</View>
        </Opening.Provider>
      )}
      {!opened && (
        <Animated.View exiting={FadeOut.duration(150)} style={{ position: 'absolute', left: 0, right: 0, top: 0 }}>
          <Pressable
            onPress={() => setOpened(true)}
            accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', height: CLOSED, paddingLeft: indented ? 8 : 12, paddingRight: 12, backgroundColor: pressed ? c.fill : undefined })}
          >
            {indented && <View style={{ width: 30 }} />}
            <View style={{ width: 28, marginRight: 6 }} />
            <ChevronUpIcon size={16} color={c.accent} />
            <Text numberOfLines={1} style={{ flex: 1, marginLeft: 4, color: c.accent, fontSize: 15, fontWeight: '500' }}>
              {t('trip.earlierStops', { n: count })}
            </Text>
          </Pressable>
        </Animated.View>
      )}
    </Animated.View>
  )
}

/** A trip's line beside a row, 8 wide */
export function TripLine({ top, height, color, opacity = 1 }: { top: number; height: number; color: string; opacity?: number }) {
  const c = useColors()
  const side = nearBlack(color) ? 1 : 0
  if (useContext(Opening)) return null
  return <View style={{ position: 'absolute', top, height, width: 8, backgroundColor: color, opacity, borderColor: c.lineEdge, borderLeftWidth: side, borderRightWidth: side }} />
}

/**
 * A part of a row that comes in when the row was folded away (`order` 0 first, `of` so many): its dot swells out of the line, its
 * texts come from there. Without an `order` it is just there. No opacity in `style`: the animation sets it.
 */
export function Arriving({ order, of = 1, dot, style, children }: { order?: number; of?: number; dot?: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  if (order == null) return <View style={style}>{children}</View>
  const wait = stopInWait(order, of)
  const entering = dot
    ? ZoomIn.delay(wait).duration(300).easing(Easing.out(Easing.back(1.7)))
    : FadeInLeft.delay(wait).duration(280).easing(Easing.bezier(0.2, 0.8, 0.2, 1)).withInitialValues({ opacity: 0, transform: [{ translateX: -8 }] })
  return (
    <Animated.View entering={entering} style={style}>
      {children}
    </Animated.View>
  )
}
