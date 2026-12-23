import { useT } from '@gone/shared/i18n'
import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from '../Text'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { SlideInDown, SlideOutDown, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../../theme'
import { CloseIcon } from '../Icons'

/**
 * The map's bottom card (web's MapCard): handle, ✕, content, the button into the page. It follows the finger: dragged down
 * it closes, pulled up it opens its page.
 */
export default function MapCard({ onClose, action, children, bottom }: { onClose: () => void; action: { label: string; onPress: () => void } | null; children: ReactNode; bottom: number }) {
  const t = useT()
  const c = useColors()
  const y = useSharedValue(0)
  const height = useSharedValue(300)
  const open = action?.onPress
  const pan = usePanGesture({
    // A tap on a button stays a tap
    activeOffsetY: [-10, 10],
    onUpdate: (e) => {
      'worklet'
      // Upwards it only gives a little, and not at all without a page to open
      y.value = e.translationY > 0 ? e.translationY : open ? Math.max(-48, e.translationY / 3) : 0
    },
    onDeactivate: (e) => {
      'worklet'
      const down = e.translationY > 80 || (e.translationY > 20 && e.velocityY > 600)
      const up = e.translationY < -60 || (e.translationY < -20 && e.velocityY < -600)
      if (down) {
        y.value = withTiming(height.value, { duration: 160 }, () => {
          'worklet'
          scheduleOnRN(onClose)
        })
        return
      }
      y.value = withTiming(0, { duration: 180 })
      if (up && open) scheduleOnRN(open)
    },
  })
  const moved = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }))
  return (
    <GestureDetector gesture={pan}>
      <Animated.View entering={SlideInDown.duration(220)} exiting={SlideOutDown.duration(220)}>
        <Animated.View
          onLayout={(e) => {
            height.value = e.nativeEvent.layout.height
          }}
          style={[{ backgroundColor: c.surface, borderTopLeftRadius: RADIUS.sheet, borderTopRightRadius: RADIUS.sheet, paddingBottom: SPACE.l + bottom, elevation: 12 }, moved]}
        >
          <View style={{ height: 36, alignItems: 'center' }}>
            <View style={{ marginTop: SPACE.s, width: 36, height: 4, borderRadius: 2, backgroundColor: c.separator }} />
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={t('card.close')}
              hitSlop={8}
              style={({ pressed }) => ({ position: 'absolute', top: 8, right: 12, borderRadius: RADIUS.pill, backgroundColor: c.fill, padding: SPACE.xs, opacity: pressed ? 0.6 : 1 })}
            >
              <CloseIcon size={ICON.s} color={c.label} />
            </Pressable>
          </View>
          {children}
          {action && (
            <Pressable
              onPress={action.onPress}
              accessibilityRole="button"
              style={({ pressed }) => ({ marginTop: SPACE.xs, marginHorizontal: SPACE.gutter, borderRadius: RADIUS.control, backgroundColor: c.accent, paddingVertical: SPACE.m, alignItems: 'center', opacity: pressed ? 0.6 : 1 })}
            >
              <Text style={{ color: '#ffffff', ...TYPE.row, fontWeight: '600' }}>{action.label}</Text>
            </Pressable>
          )}
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  )
}
