import { Stack } from 'expo-router'
import type { ComponentProps } from 'react'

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

const OVER_MAP: ComponentProps<typeof Stack.Screen>['options'] = { presentation: 'formSheet', animation: 'slide_from_bottom', sheetAllowedDetents: [0.42, 1], sheetLargestUndimmedDetentIndex: 0, sheetCornerRadius: 20 }

export default function TabStack() {
  return (
    <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
      {/* The started journey: a sheet over whatever is showing, not a page of the tab (it leaves when the tab is left) */}
      <Stack.Screen name="active-journey" options={{ presentation: 'formSheet', animation: 'slide_from_bottom', sheetAllowedDetents: [1], sheetCornerRadius: 20 }} />
      {/* Over the map: the system's own bottom sheet (Material's, through react-native-screens), resting at 42 % with the map
          still live above it, or pulled up to the whole page */}
      <Stack.Screen name="sheet-station/[id]" options={OVER_MAP} />
      <Stack.Screen name="sheet-trip/[id]" options={OVER_MAP} />
      {/* Every small sheet (pickers, filters, alerts…): as tall as what is in it, the page behind dimmed */}
      <Stack.Screen name="sheet" options={{ presentation: 'formSheet', animation: 'slide_from_bottom', sheetAllowedDetents: 'fitToContents', sheetCornerRadius: 24, contentStyle: { backgroundColor: 'transparent' } }} />
    </Stack>
  )
}
