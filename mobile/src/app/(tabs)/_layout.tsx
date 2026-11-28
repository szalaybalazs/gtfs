import { useT } from '@gone/shared/i18n'
import { Tabs } from 'expo-router'
import type { ComponentType } from 'react'
import type { ColorValue } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { BusIcon, HomeIcon, LocationIcon, MapIcon, PinIcon, type IconProps } from '../../components/Icons'
import { useColors } from '../../theme'

// web Layout TABS: h-6 w-6 (24 px), tinted by the tab's active colour
const icon = (Glyph: ComponentType<IconProps>) => ({ color }: { color: ColorValue; size: number }) => <Glyph color={color as string} size={24} />

/** The web app's and iOS's five tabs: Home, Stops, Routes, Map, Nearby; each its own stack ((home,stops,…)/_layout.tsx) */
export default function TabLayout() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.secondary,
        // A little more room under the labels than the library's default
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.separator, height: 64 + insets.bottom, paddingTop: 6, paddingBottom: insets.bottom + 8 },
      }}
    >
      <Tabs.Screen name="(home)" options={{ title: t('nav.home'), tabBarIcon: icon(HomeIcon) }} />
      <Tabs.Screen name="(stops)" options={{ title: t('tab.stops'), tabBarIcon: icon(PinIcon) }} />
      <Tabs.Screen name="(routes)" options={{ title: t('nav.routes'), tabBarIcon: icon(BusIcon) }} />
      <Tabs.Screen name="(map)" options={{ title: t('nav.map'), tabBarIcon: icon(MapIcon) }} />
      <Tabs.Screen name="(nearby)" options={{ title: t('nav.nearby'), tabBarIcon: icon(LocationIcon) }} />
    </Tabs>
  )
}
