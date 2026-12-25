// First: the shared code's Android platform (storage, schedule files, API origin) before any shared module runs
import { useWarmPlanner } from '@gone/shared/planner/usePlanner'
import '../platform'
import { initLocale } from '@gone/shared/i18n'
import { startSchedule } from '@gone/shared/schedule/store'
import { focusManager, notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { NavigationBar } from 'expo-navigation-bar'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { AppState } from 'react-native'
import { handsOn } from '@gone/shared/slices'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { installOsmFootRouter } from '@gone/shared/planner/osmFootRouter'
import { installDeviceGeocoder } from '@gone/shared/planner/placeSearch'
import { deviceGeocoder } from '../lib/deviceGeocoder'
import { sendCrashReports } from '../lib/crashReports'
import { restoreFollowed } from '../lib/tripFollow'
import { locateAtStart } from '../lib/useGeolocation'
import { refreshWidgets } from '../widget/taskHandler'

initLocale()
startSchedule()
// Walks at a journey's ends and their lines on its map, from the OpenStreetMap foot router (as the web)
installOsmFootRouter()
installDeviceGeocoder(deviceGeocoder)
restoreFollowed()
// Offline or not deployed yet: tried again at the next start
sendCrashReports().catch(() => {})

// Answers that come together (Home's cards share one request) are drawn together
let waiting: (() => void)[] = []
notifyManager.setScheduler((cb) => {
  if (waiting.push(cb) > 1) return
  setTimeout(() => {
    const all = waiting
    waiting = []
    all.forEach((run) => run())
  }, 16)
})

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
})

export default function RootLayout() {
  // The position (and the permission, the first time) as the app opens: the map and the nearby stops have it when opened
  useEffect(locateAtStart, [])
  // The planner's network a few seconds in, while nothing else is going on: the Plan tab answers at once
  useWarmPlanner()
  // Refetch when the app comes back, as the web app does on tab focus
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      focusManager.setFocused(s === 'active')
      // Leaving the app: redraw the home-screen widgets with the latest favourites and departures
      if (s === 'background') refreshWidgets()
    })
    return () => sub.remove()
  }, [])
  return (
    <GestureHandlerRootView style={{ flex: 1 }} onTouchStart={handsOn} onTouchEnd={handsOn}>
      <QueryClientProvider client={queryClient}>
        {/* Both follow the app's own theme, not the phone's */}
        <StatusBar style="auto" />
        <NavigationBar style="auto" />
        {/* Every page lives inside the tabs ((tabs)/(home,plan,stops,routes,map)/…), so the tab bar stays */}
        <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
          <Stack.Screen name="(tabs)" />
        </Stack>
      </QueryClientProvider>
    </GestureHandlerRootView>
  )
}
