import { stopInWait } from '@gone/shared/trip'
import { useT } from '@gone/shared/i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native'
import { Text } from './Text'
import Animated, { Easing, FadeInUp, FadeOut, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useColors } from '../theme'
import { ChevronUpIcon } from './Icons'

const CLOSED = 44

/**
 * "12 earlier stops", and those stops once it is tapped (iOS: EarlierStops). They are made then; the list grows downwards
 * with its line, and the stops slide in along it, the one nearest the vehicle first. All on the UI thread; the system's
 * reduced motion shows them at once.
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
  /** At the top of the list its line fades in from nothing; under a stop that stays shown it joins that stop's */
  atTop: boolean
  /** The rows, `count` of them, each `rowHeight` tall */
  children: () => ReactNode
}) {
  const t = useT()
  const c = useColors()
  const reduced = useReducedMotion()
  const [opened, setOpened] = useState(false)
  const grown = useSharedValue(0)
  useEffect(() => {
    if (opened) grown.value = reduced ? 1 : withTiming(1, { duration: 500, easing: Easing.bezier(0.4, 0, 0.1, 1) })
  }, [opened, reduced, grown])
  const full = count * rowHeight
  const box = useAnimatedStyle(() => ({ height: CLOSED + (full - CLOSED) * grown.value }), [full])
  return (
    <Animated.View style={[{ overflow: 'hidden' }, box]}>
      {/* Held at the bottom: the stops next to the vehicle are there first, the earlier ones appear above them */}
      {opened && <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: full }}>{children()}</View>}
      {!opened && (
        <Animated.View exiting={FadeOut.duration(150)} style={{ position: 'absolute', left: 0, right: 0, top: 0 }}>
          <Pressable
            onPress={() => setOpened(true)}
            accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', height: CLOSED, paddingLeft: indented ? 8 : 12, paddingRight: 12, backgroundColor: pressed ? c.fill : undefined })}
          >
            {indented && <View style={{ width: 30 }} />}
            <View style={{ width: 28, marginRight: 6, alignItems: 'center' }}>
              <Svg width={8} height={CLOSED}>
                <Defs>
                  <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={color} stopOpacity={atTop ? 0 : 0.45} />
                    <Stop offset="1" stopColor={color} stopOpacity={0.45} />
                  </LinearGradient>
                </Defs>
                <Rect width={8} height={CLOSED} fill="url(#fade)" />
              </Svg>
            </View>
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

/**
 * A part of a row that slides down into place when the row was folded away (`order`: 0 comes first); without an `order` it
 * is just there. No opacity in `style`: the animation sets it.
 */
export function Arriving({ order, style, children }: { order?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  if (order == null) return <View style={style}>{children}</View>
  return (
    <Animated.View entering={FadeInUp.delay(stopInWait(order)).duration(360).easing(Easing.bezier(0.2, 0.8, 0.2, 1))} style={style}>
      {children}
    </Animated.View>
  )
}
