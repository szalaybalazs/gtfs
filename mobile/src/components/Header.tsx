import { hasSnow, withoutSnow } from '@gone/shared/snow'
import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useColors } from '../theme'
import { useInSheet } from '../lib/sheet'
import { BackIcon, CloseIcon } from './Icons'
import SnowIcon from './SnowIcon'

/** Top bar of a pushed page: back arrow, title, trailing actions (web's NavBar) */
export default function Header({ title, trailing }: { title?: string; trailing?: ReactNode }) {
  const snow = hasSnow(title)
  const c = useColors()
  const insets = useSafeAreaInsets()
  // As a sheet over the map: no status bar above it, a handle to drag by, and an X instead of the arrow
  const sheet = useInSheet()
  const top = sheet ? 10 : insets.top
  return (
    <View style={{ paddingTop: top, backgroundColor: c.canvas, flexDirection: 'row', alignItems: 'center', minHeight: top + 52, paddingHorizontal: 4 }}>
      {sheet && <View style={{ position: 'absolute', top: 6, alignSelf: 'center', left: '50%', marginLeft: -18, width: 36, height: 5, borderRadius: 3, backgroundColor: c.separator }} />}
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        hitSlop={8}
        style={({ pressed }) => ({ padding: 10, opacity: pressed ? 0.5 : 1 })}
        accessibilityRole="button"
        accessibilityLabel={sheet ? 'Close' : 'Back'}
      >
        {sheet ? <CloseIcon size={24} color={c.label} /> : <BackIcon size={24} color={c.label} />}
      </Pressable>
      <Text numberOfLines={1} style={{ flex: 1, color: c.label, fontSize: 18, fontWeight: '600', marginLeft: 4 }}>
        {snow ? withoutSnow(title!) : (title ?? '')}
        {snow && <SnowIcon size={17} color={c.label} />}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 8 }}>{trailing}</View>
    </View>
  )
}
