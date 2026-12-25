import { stopInWait } from '@gone/shared/trip'
import { useT } from '@gone/shared/i18n'
import { requireNativeView } from 'expo'
import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, processColor, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native'
import { Text } from './Text'
import Animated, { Easing, FadeInLeft, FadeOut, useReducedMotion, ZoomIn } from 'react-native-reanimated'
import { ICON, SPACE, TYPE, useColors } from '../theme'
import { ChevronUpIcon } from './Icons'

const CLOSED = 44
const Native = requireNativeView<ViewProps & { opened: boolean; still: boolean; count: number; closed: number; row: number; lineLeft: number; atTop: boolean; lineColor: number }>('Fold')

/** The rows are made ahead, so many at a time with room for a tap between, once the page itself has been there a moment */
const AHEAD_MS = 900, STEP = 2, STEP_MS = 40

/**
 * "12 earlier stops", and those stops once it is tapped (iOS: EarlierStops). The list opening pulls its line out into a thin string; the
 * line then fills up from the vehicle's end, a drip climbing it, and each stop appears as it is reached (owner, 2026-12-23). The line and
 * all that moves are modules/fold's, on the UI thread; the system's reduced motion shows them at once.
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
  /** The rows from the `from`th on, each `rowHeight` tall */
  children: (from: number) => ReactNode
}) {
  const t = useT()
  const c = useColors()
  const reduced = useReducedMotion()
  const [opened, setOpened] = useState(false)
  const [made, setMade] = useState(0)
  useEffect(() => {
    if (opened || made >= count) return
    const timer = setTimeout(() => setMade((n) => Math.min(count, n + STEP)), made ? STEP_MS : AHEAD_MS)
    return () => clearTimeout(timer)
  }, [opened, made, count])
  return (
    <Native
      opened={opened}
      still={reduced}
      count={count}
      closed={CLOSED}
      row={rowHeight}
      lineLeft={(indented ? 38 : 12) + 10}
      atTop={atTop}
      lineColor={processColor(color) as number}
      style={{ height: opened ? count * rowHeight : CLOSED, overflow: 'hidden' }}
    >
      {(opened || made > 0) && (
        // Held at the bottom: the stops next to the vehicle are there first, the earlier ones appear above them
        <View nativeID="rows" collapsable={false} pointerEvents={opened ? 'auto' : 'none'} importantForAccessibility={opened ? 'auto' : 'no-hide-descendants'} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, opacity: opened ? 1 : 0 }}>
          {children(opened ? 0 : count - made)}
        </View>
      )}
      {!opened && (
        <Animated.View exiting={FadeOut.duration(150)} style={{ position: 'absolute', left: 0, right: 0, top: 0 }}>
          {/* (no pressed look, as on iOS: its grey lay over the line and stayed as the stops came; the list opening at once answers the touch) */}
          <Pressable onPress={() => setOpened(true)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', height: CLOSED, paddingLeft: indented ? 8 : 12, paddingRight: SPACE.m }}>
            {indented && <View style={{ width: 30 }} />}
            <View style={{ width: 28, marginRight: SPACE.xs }} />
            <ChevronUpIcon size={ICON.s} color={c.accent} />
            <Text numberOfLines={1} style={{ flex: 1, marginLeft: SPACE.xs, color: c.accent, ...TYPE.body, fontWeight: '500' }}>
              {t('trip.earlierStops', { n: count })}
            </Text>
          </Pressable>
        </Animated.View>
      )}
    </Native>
  )
}

/** A trip's line beside a row, 8 wide */
export const TripLine = ({ top, height, color, opacity = 1 }: { top: number; height: number; color: string; opacity?: number }) => (
  <View nativeID="line" collapsable={false} style={{ position: 'absolute', top, height, width: 8, backgroundColor: color, opacity }} />
)

/** A part of a stop's row: modules/fold finds it by its name and brings it in, the dot swelling out of the line, the texts coming from there */
export const RowPart = ({ dot, style, children }: { dot?: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) => (
  <View nativeID={dot ? 'dot' : 'part'} collapsable={false} style={style}>
    {children}
  </View>
)

/**
 * The same for a journey's stops between (ViaStops): a part of a row that comes in when the row was folded away (`order` 0 first, `of` so many): its dot swells out of the line, its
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
