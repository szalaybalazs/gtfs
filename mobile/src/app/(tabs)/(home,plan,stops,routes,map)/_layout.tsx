import { Stack } from 'expo-router'
import type { ComponentProps } from 'react'
import { SHEET_PART } from '../../../components/map/StandIn'
import { TabInFront } from '../../../lib/tabInFront'
import { RADIUS } from '../../../theme'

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

type Options = Exclude<ComponentProps<typeof Stack.Screen>['options'], ((...a: never[]) => unknown) | undefined>
/**
 * The system's own bottom sheet (Material's, through react-native-screens), alike everywhere. The page in it rounds its own
 * corners; behind them must be nothing, not the navigator's white.
 */
const SHEET: Options = { presentation: 'formSheet', animation: 'slide_from_bottom', sheetCornerRadius: RADIUS.sheet, contentStyle: { backgroundColor: 'transparent' } }
const FULL: Options = { ...SHEET, sheetAllowedDetents: [1] }
const OVER_MAP: Options = { ...SHEET, sheetAllowedDetents: [SHEET_PART, 1], sheetLargestUndimmedDetentIndex: 0 }

export default function TabStack() {
  return (
    <TabInFront>
    <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
      {/* The started journey: a sheet over whatever is showing, not a page of the tab (it leaves when the tab is left) */}
      <Stack.Screen name="active-journey" options={FULL} />
      {/* Over the map: a sheet resting at 42 % with the map
          still live above it, or pulled up to the whole page */}
      <Stack.Screen name="sheet-station/[id]" options={OVER_MAP} />
      <Stack.Screen name="sheet-trip/[id]" options={OVER_MAP} />
      {/* Every small sheet (pickers, filters…): as tall as what is in it, the page behind dimmed */}
      <Stack.Screen name="sheet" options={{ ...SHEET, sheetAllowedDetents: 'fitToContents', contentStyle: { backgroundColor: 'transparent' } }} />
      {/* Service changes and searches: always the whole height, long or short */}
      <Stack.Screen name="sheet-full" options={{ ...FULL, contentStyle: { backgroundColor: 'transparent' } }} />
    </Stack>
    </TabInFront>
  )
}
