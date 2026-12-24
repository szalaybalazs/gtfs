// First: the shared code's browser platform (storage, IndexedDB, fetch origin) must be in place before any shared module runs
import './platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import './index.css'
import Layout from './components/Layout'
import { MapPage, PhonePreviewPage, RouteDetailsPage, StationPage, TripPage, UxMapPage, preloadMapWhenIdle } from './lib/lazyPages'
import { initLocale } from '@gone/shared/i18n'
import { applyTheme } from './lib/theme'
import { initInstallTracking } from './lib/analytics'
import { startSchedule } from '@gone/shared/schedule/store'
import { installOsmFootRouter } from '@gone/shared/planner/osmFootRouter'
import { locateAtStart } from './lib/useGeolocation'
import HomePage from './pages/HomePage'
import NearbyDeparturesPage from './pages/NearbyDeparturesPage'
import AlertsPage from './pages/AlertsPage'
import LinesPage from './pages/LinesPage'
import RoutesPage from './pages/RoutesPage'
import PlanPage from './pages/PlanPage'
import JourneyPage from './pages/JourneyPage'
import ActiveJourneyPage from './pages/ActiveJourneyPage'
import PlacePage from './pages/PlacePage'
import SettingsPage from './pages/SettingsPage'
import StopPage from './pages/StopPage'
import StopsPage from './pages/StopsPage'

applyTheme()
initLocale((locale) => (document.documentElement.lang = locale))
preloadMapWhenIdle()
initInstallTracking()
startSchedule()
// Real walks at a planned journey's ends (OpenStreetMap foot router)
installOsmFootRouter()
locateAtStart()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Suspense fallback={null}>
        <Routes>
          <Route path="/phone" element={<PhonePreviewPage />} />
          <Route path="/ux" element={<UxMapPage />} />
          <Route element={<Layout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/plan" element={<PlanPage />} />
            <Route path="/plan/journey" element={<JourneyPage />} />
            <Route path="/plan/:end" element={<PlacePage />} />
            <Route path="/plan/:end/map" element={<PlacePage onMap />} />
            <Route path="/journey" element={<ActiveJourneyPage />} />
            <Route path="/routes" element={<RoutesPage />} />
            <Route path="/routes/:routeId" element={<RouteDetailsPage />} />
            <Route path="/lines" element={<LinesPage />} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/stops" element={<StopsPage />} />
            <Route path="/stops/:stopId" element={<StopPage />} />
            <Route path="/stations/:stationId" element={<StationPage />} />
            <Route path="/trips/:tripId" element={<TripPage />} />
            <Route path="/departures" element={<NearbyDeparturesPage />} />
            <Route path="/map" element={<MapPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
        </Routes>
        </Suspense>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)

// Installable app + offline shell. Production only, so dev reloads stay fresh.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}
