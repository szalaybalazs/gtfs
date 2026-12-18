import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, RefreshControl, View, type ViewStyle } from 'react-native'
import Animated, { type AnimatedRef } from 'react-native-reanimated'
import { Text } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, useColors } from '../theme'
import { BackIcon } from './Icons'

/**
 * A tab's page: large title, scrolling content on the grouped background, pull to refresh. `back`: opened from another page.
 * `scrollRef` and `scrollEnabled`: for a list that is dragged into a new order on it (ReorderList).
 */
export function Screen({
  title,
  trailing,
  children,
  refreshing,
  onRefresh,
  back,
  scrollRef,
  scrollEnabled,
}: {
  title: string
  back?: boolean
  trailing?: ReactNode
  children: ReactNode
  refreshing?: boolean
  onRefresh?: () => void
  scrollRef?: AnimatedRef<Animated.ScrollView>
  scrollEnabled?: boolean
}) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  return (
    <Animated.ScrollView
      ref={scrollRef}
      scrollEnabled={scrollEnabled}
      style={{ flex: 1, backgroundColor: c.canvas }}
      contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: 32, paddingHorizontal: SPACE.gutter, gap: SPACE.section }}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} progressViewOffset={insets.top} /> : undefined}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
        {back && (
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={({ pressed }) => ({ marginLeft: -6, padding: 10, opacity: pressed ? 0.5 : 1 })}>
            <BackIcon size={24} color={c.label} />
          </Pressable>
        )}
        <Text style={{ flex: 1, color: c.label, fontSize: 34, fontWeight: '700' }}>{title}</Text>
        {trailing}
      </View>
      {children}
    </Animated.ScrollView>
  )
}

/** A titled group of rows on a rounded card */
/** `beside` sits right after the title, `trailing` at the row's far end */
export function Section({ title, beside, trailing, children, style }: { title?: string; beside?: ReactNode; trailing?: ReactNode; children: ReactNode; style?: ViewStyle }) {
  const c = useColors()
  return (
    <View style={style}>
      {(title || trailing) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingBottom: 8 }}>
          <Text style={{ flexShrink: 1, color: c.label, fontSize: 20, fontWeight: '700' }}>{title}</Text>
          {beside}
          <View style={{ flex: 1 }} />
          {trailing}
        </View>
      )}
      <View style={{ backgroundColor: c.surface, borderRadius: 16, overflow: 'hidden' }}>{children}</View>
    </View>
  )
}

export function Message({ children }: { children: ReactNode }) {
  const c = useColors()
  return <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>{children}</Text>
}
