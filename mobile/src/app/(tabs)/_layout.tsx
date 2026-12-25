import { useT } from '@gone/shared/i18n'
import { Tabs } from 'expo-router'
import { useEffect, useState, type ComponentType } from 'react'
import type { ColorValue } from 'react-native'
import { BusIcon, HomeIcon, MapIcon, PinIcon, PlanIcon, type IconProps } from '../../components/Icons'
import TabBar from '../../components/TabBar'
import { ICON } from '../../theme'

// web Layout TABS: h-6 w-6 (24 px), tinted by the tab's active colour
const icon = (Glyph: ComponentType<IconProps>) => ({ color }: { color: ColorValue; size: number }) => <Glyph color={color as string} size={ICON.l} />

/** Our own option (patches/expo-router.patch): the page stays drawn, under the others */
const KEPT_BELOW = { keptBelow: true } as object

const AHEAD = ['(routes)', '(stops)', '(plan)']

/** The web app's five tabs: Home, Stops, Routes, Map, Plan (Nearby opens from Stops); each its own stack ((home,plan,…)/_layout.tsx) */
export default function TabLayout() {
  const t = useT()
  // The pages behind the other tabs are made one by one while nothing else goes on, so their first opening is as quick as any
  // (not the map: it holds a native map's memory, for weak phones only once it is wanted)
  const [ready, setReady] = useState(0)
  useEffect(() => {
    if (ready >= AHEAD.length) return
    let idle: number | undefined
    const timer = setTimeout(() => (idle = requestIdleCallback(() => setReady(ready + 1))), ready ? 1_500 : 5_000)
    return () => {
      clearTimeout(timer)
      if (idle != null) cancelIdleCallback(idle)
    }
  }, [ready])
  const lazy = (name: string) => !AHEAD.slice(0, ready).includes(name)
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false }}
      // Not taken off the screen but drawn or not (patches/expo-router.patch): the map lost its surface each time, a black hole at every switch
      detachInactiveScreens={false}
    >
      <Tabs.Screen name="(home)" options={{ title: t('nav.home'), tabBarIcon: icon(HomeIcon) }} />
      <Tabs.Screen name="(stops)" options={{ lazy: lazy('(stops)'), title: t('tab.stops'), tabBarIcon: icon(PinIcon) }} />
      <Tabs.Screen name="(routes)" options={{ lazy: lazy('(routes)'), title: t('nav.routes'), tabBarIcon: icon(BusIcon) }} />
      <Tabs.Screen name="(map)" options={{ ...KEPT_BELOW, title: t('nav.map'), tabBarIcon: icon(MapIcon) }} />
      <Tabs.Screen name="(plan)" options={{ lazy: lazy('(plan)'), title: t('nav.plan'), tabBarIcon: icon(PlanIcon) }} />
    </Tabs>
  )
}
