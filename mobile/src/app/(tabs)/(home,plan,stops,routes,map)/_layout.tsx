import { Stack } from 'expo-router'

/**
 * Each bottom tab has its own stack (as on iOS): a stop, line or trip opened from a tab opens in that tab, with the tab
 * bar still there, and Back returns within it. The folder is an array group, so these pages exist in every tab; each
 * tab starts at its own anchor.
 */
export const unstable_settings = {
  anchor: 'index',
  home: { anchor: 'index' },
  plan: { anchor: 'plan' },
  stops: { anchor: 'stops' },
  routes: { anchor: 'routes' },
  map: { anchor: 'map' },
}

export default function TabStack() {
  return (
    <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
      {/* Up from its bar */}
      <Stack.Screen name="active-journey" options={{ animation: 'slide_from_bottom' }} />
    </Stack>
  )
}
