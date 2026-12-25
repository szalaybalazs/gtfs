import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, RefreshControl, View, type ViewStyle } from 'react-native'
import Animated, { type AnimatedRef } from 'react-native-reanimated'
import { Text } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { HEADED, ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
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
      contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: SPACE.xl, paddingHorizontal: SPACE.gutter, gap: SPACE.gutter }}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} progressViewOffset={insets.top} /> : undefined}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.xs, marginBottom: SPACE.l - SPACE.gutter }}>
        {back && (
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={({ pressed }) => ({ marginLeft: -6, padding: SPACE.s, opacity: pressed ? 0.5 : 1 })}>
            <BackIcon size={ICON.l} color={c.label} />
          </Pressable>
        )}
        <Text style={{ flex: 1, color: c.label, ...TYPE.page }}>{title}</Text>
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
    <View style={[title ? HEADED : null, style]}>
      {(title || trailing) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s, paddingHorizontal: SPACE.xs, paddingBottom: SPACE.s }}>
          <Text style={{ flexShrink: 1, color: c.label, ...TYPE.section }}>{title}</Text>
          {beside}
          <View style={{ flex: 1 }} />
          {trailing}
        </View>
      )}
      <View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>{children}</View>
    </View>
  )
}

export function Message({ children }: { children: ReactNode }) {
  const c = useColors()
  return <Text style={{ padding: SPACE.xl, textAlign: 'center', color: c.secondary, ...TYPE.body }}>{children}</Text>
}
