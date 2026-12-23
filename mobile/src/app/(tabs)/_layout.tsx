import { useT } from '@gone/shared/i18n'
import { Tabs } from 'expo-router'
import type { ComponentType } from 'react'
import type { ColorValue } from 'react-native'
import { BusIcon, HomeIcon, MapIcon, PinIcon, PlanIcon, type IconProps } from '../../components/Icons'
import TabBar from '../../components/TabBar'
import { ICON } from '../../theme'

// web Layout TABS: h-6 w-6 (24 px), tinted by the tab's active colour
const icon = (Glyph: ComponentType<IconProps>) => ({ color }: { color: ColorValue; size: number }) => <Glyph color={color as string} size={ICON.l} />

/** The web app's five tabs: Home, Stops, Routes, Map, Plan (Nearby opens from Stops); each its own stack ((home,plan,…)/_layout.tsx) */
export default function TabLayout() {
  const t = useT()
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="(home)" options={{ title: t('nav.home'), tabBarIcon: icon(HomeIcon) }} />
      <Tabs.Screen name="(stops)" options={{ title: t('tab.stops'), tabBarIcon: icon(PinIcon) }} />
      <Tabs.Screen name="(routes)" options={{ title: t('nav.routes'), tabBarIcon: icon(BusIcon) }} />
      <Tabs.Screen name="(map)" options={{ title: t('nav.map'), tabBarIcon: icon(MapIcon) }} />
      <Tabs.Screen name="(plan)" options={{ title: t('nav.plan'), tabBarIcon: icon(PlanIcon) }} />
    </Tabs>
  )
}
