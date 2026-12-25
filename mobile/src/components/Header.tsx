import { hasSnow, withoutSnow } from '@gone/shared/snow'
import { router, useNavigation, useRoute } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Text } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ICON, SPACE, TOUCH, TYPE, useColors } from '../theme'
import { justSwapped } from '../lib/openPage'
import { useInSheet } from '../lib/sheet'
import { Grabber } from './BottomSheet'
import { BackIcon, CloseIcon } from './Icons'
import SnowIcon from './SnowIcon'

/** Top bar of a pushed page: back arrow, title, trailing actions (web's NavBar) */
export default function Header({ title, trailing }: { title?: string; trailing?: ReactNode }) {
  const snow = hasSnow(title)
  const c = useColors()
  const insets = useSafeAreaInsets()
  // As a sheet over the map: no status bar above it, a handle to drag by, and an X instead of the arrow
  const sheet = useInSheet()
  // A page opened inside the sheet goes back to the one before it
  const navigation = useNavigation()
  const { key } = useRoute()
  const at = navigation.getState()?.routes.findIndex((r) => r.key === key) ?? 0
  const first = sheet && (at < 0 ? justSwapped() : at === 0)
  const top = sheet ? SPACE.m : insets.top
  return (
    <View style={{ paddingTop: top, backgroundColor: c.canvas, flexDirection: 'row', alignItems: 'center', minHeight: top + TOUCH, paddingHorizontal: sheet ? SPACE.s : SPACE.xs }}>
      {sheet && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Grabber />
        </View>
      )}
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        hitSlop={8}
        style={({ pressed }) => ({ padding: SPACE.s, opacity: pressed ? 0.5 : 1 })}
        accessibilityRole="button"
        accessibilityLabel={first ? 'Close' : 'Back'}
      >
        {first ? <CloseIcon size={ICON.l} color={c.label} /> : <BackIcon size={ICON.l} color={c.label} />}
      </Pressable>
      <Text numberOfLines={1} style={{ flex: 1, color: c.label, ...TYPE.section, fontWeight: '600', marginLeft: SPACE.xs }}>
        {snow ? withoutSnow(title!) : (title ?? '')}
        {snow && <SnowIcon size={ICON.s} color={c.label} />}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingRight: SPACE.s }}>{trailing}</View>
    </View>
  )
}
