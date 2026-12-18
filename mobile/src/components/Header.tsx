import { hasSnow, withoutSnow } from '@gone/shared/snow'
import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useColors } from '../theme'
import { BackIcon } from './Icons'
import SnowIcon from './SnowIcon'

/** Top bar of a pushed page: back arrow, title, trailing actions (web's NavBar) */
export default function Header({ title, trailing }: { title?: string; trailing?: ReactNode }) {
  const snow = hasSnow(title)
  const c = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ paddingTop: insets.top, backgroundColor: c.canvas, flexDirection: 'row', alignItems: 'center', minHeight: insets.top + 52, paddingHorizontal: 4 }}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        hitSlop={8}
        style={({ pressed }) => ({ padding: 10, opacity: pressed ? 0.5 : 1 })}
        accessibilityRole="button"
        accessibilityLabel="Back"
      >
        <BackIcon size={24} color={c.label} />
      </Pressable>
      <Text numberOfLines={1} style={{ flex: 1, color: c.label, fontSize: 18, fontWeight: '600', marginLeft: 4 }}>
        {snow ? withoutSnow(title!) : (title ?? '')}
        {snow && <SnowIcon size={17} color={c.label} />}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 8 }}>{trailing}</View>
    </View>
  )
}
