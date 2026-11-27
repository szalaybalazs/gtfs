import { useT } from '@gone/shared/i18n'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { Tabs } from 'expo-router'
import type { ComponentProps } from 'react'
import type { ColorValue } from 'react-native'
import { useColors } from '../../theme'

type Icon = ComponentProps<typeof MaterialIcons>['name']
const icon = (name: Icon) => ({ color, size }: { color: ColorValue; size: number }) => <MaterialIcons name={name} color={color as string} size={size} />

/** The web app's and iOS's five tabs: Home, Stops, Routes, Map, Nearby */
export default function TabLayout() {
  const t = useT()
  const c = useColors()
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.secondary,
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.separator },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('nav.home'), tabBarIcon: icon('home') }} />
      <Tabs.Screen name="stops" options={{ title: t('tab.stops'), tabBarIcon: icon('place') }} />
      <Tabs.Screen name="routes" options={{ title: t('nav.routes'), tabBarIcon: icon('directions-bus') }} />
      <Tabs.Screen name="map" options={{ title: t('nav.map'), tabBarIcon: icon('map') }} />
      <Tabs.Screen name="nearby" options={{ title: t('nav.nearby'), tabBarIcon: icon('near-me') }} />
    </Tabs>
  )
}
