import { Tabs } from 'expo-router'
import { useEffect, useState, type ComponentProps } from 'react'
import { Pressable, useWindowDimensions, View } from 'react-native'
import { Text } from './Text'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, TYPE, useColors } from '../theme'
import JourneyBar from './JourneyBar'

type Props = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0]

const PILL = { width: 56, height: 30 }
// The edge in front runs ahead and the one behind follows, so the highlight stretches on its way and settles at once
const LEAD = { stiffness: 420, damping: 34, mass: 0.8 }
const TRAIL = { stiffness: 190, damping: 25, mass: 0.8 }

/** The tab bar: a highlight behind the chosen tab's icon that slides to the next one picked (no ripple from the touch) */
export default function TabBar({ state, descriptors, emitter, navigateToTab }: Props) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const { width } = useWindowDimensions()
  const slot = (width - insets.left - insets.right) / state.routes.length
  // The tab just pressed, until its page is there: the highlight goes first, or a page that takes a moment made the press look lost
  const [chosen, setChosen] = useState<number | null>(null)
  useEffect(() => setChosen(null), [state.index])
  const index = chosen ?? state.index
  const at = slot * (index + 0.5) - PILL.width / 2
  const left = useSharedValue(at)
  const right = useSharedValue(at + PILL.width)
  useEffect(() => {
    const onward = at > left.value
    left.value = reduced ? at : withSpring(at, onward ? TRAIL : LEAD)
    right.value = reduced ? at + PILL.width : withSpring(at + PILL.width, onward ? LEAD : TRAIL)
  }, [at, left, right, reduced])
  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: left.value }], width: Math.max(PILL.height, right.value - left.value) }))
  return (
    <>
    <JourneyBar />
    <View style={{ backgroundColor: c.surface, borderTopWidth: 0.5, borderTopColor: c.separator, paddingTop: SPACE.s, paddingBottom: insets.bottom + 7, paddingLeft: insets.left, paddingRight: insets.right }}>
      <View style={{ flexDirection: 'row' }} accessibilityRole="tablist">
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, height: PILL.height, borderRadius: PILL.height / 2, backgroundColor: `${c.accent}24` }, pill]} />
        {state.routes.map((route, i) => {
          const { options } = descriptors[route.key]
          const on = i === index
          const color = on ? c.accent : c.secondary
          return (
            <Pressable
              key={route.key}
              onPress={() => {
                const e = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
                if (i === state.index || e.defaultPrevented) return setChosen(null)
                setChosen(i)
                requestAnimationFrame(() => setTimeout(() => navigateToTab(route.key), 0))
              }}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={options.title}
              style={{ flex: 1, alignItems: 'center' }}
            >
              <View style={{ height: PILL.height, justifyContent: 'center' }}>{options.tabBarIcon?.({ focused: on, color, size: 24 })}</View>
              <Text numberOfLines={1} style={{ color, ...TYPE.tag, fontWeight: on ? '600' : '500', marginTop: SPACE.xs }}>
                {options.title}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </View>
    </>
  )
}
