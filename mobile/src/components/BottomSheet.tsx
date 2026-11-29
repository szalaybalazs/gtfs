import { useT } from '@gone/shared/i18n'
import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { Modal, Pressable, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

const IN = { duration: 260, easing: Easing.out(Easing.cubic) }
const OUT = { duration: 200, easing: Easing.in(Easing.cubic) }

/**
 * A sheet from the bottom: the backdrop fades while the panel slides (a Modal's own "slide" would move both). Tapping the
 * backdrop or Back closes it; call `close` (not `onClose`) so it slides away first, optionally doing something after.
 */
export default function BottomSheet({ onClose, style, children }: { onClose: () => void; style?: StyleProp<ViewStyle>; children: (close: (then?: () => void) => void) => ReactNode }) {
  const t = useT()
  const { height } = useWindowDimensions()
  const shown = useSharedValue(0)
  const closing = useRef(false)
  useEffect(() => {
    shown.value = withTiming(1, IN)
  }, [shown])
  const close = useCallback(
    (then?: () => void) => {
      if (closing.current) return
      closing.current = true
      const done = then ?? onClose
      shown.value = withTiming(0, OUT, () => {
        'worklet'
        scheduleOnRN(done)
      })
    },
    [onClose, shown],
  )
  const dim = useAnimatedStyle(() => ({ opacity: shown.value }))
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - shown.value) * height }] }))
  return (
    <Modal transparent animationType="none" onRequestClose={() => close()} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.3)' }, dim]}>
          <Pressable style={{ flex: 1 }} onPress={() => close()} accessibilityLabel={t('common.close')} />
        </Animated.View>
        <Animated.View accessibilityViewIsModal style={[{ overflow: 'hidden' }, style, slide]}>
          {children(close)}
        </Animated.View>
      </View>
    </Modal>
  )
}
