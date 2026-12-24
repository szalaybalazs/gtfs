import { lazy, Suspense, useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import JourneyTimeline from '../components/JourneyTimeline'
import MiniMap from '../components/MiniMap'
import NavBar from '../components/NavBar'
import SideColumn from '../components/SideColumn'
import { clock, durationText } from '@gone/shared/planner/text'
import { useT } from '@gone/shared/i18n'
import { useWalkKmh } from '@gone/shared/planner/places'
import { startJourney, useActiveJourney } from '@gone/shared/planner/activeJourney'
import { useLiveJourney } from '@gone/shared/planner/useLiveJourney'
import { selectedJourney } from '@gone/shared/planner/usePlanner'

// MapLibre stays out of the first load
const JourneyMap = lazy(() => import('../components/JourneyMap'))

/** One planned journey as it stands now: its legs and vehicles on the map, and as a timeline. */
export default function JourneyPage() {
  const t = useT()
  const [selected] = useState(selectedJourney)
  const navigate = useNavigate()
  const planned = selected?.planned ?? null
  const live = useLiveJourney(planned, useWalkKmh())
  const started = useActiveJourney()?.planned.key === planned?.key
  // Opened without a journey (a reload): back to the planner
  if (!live) return <Navigate to="/plan" replace />
  const { journey: j, baseMs } = live
  return (
    <div className="min-h-dvh">
      <NavBar
        title={
          <span className="tabular-nums">
            {clock(baseMs, j.departure)} – {clock(baseMs, j.arrival)}{' '}
            <span className="ml-1 text-row font-normal tracking-normal text-secondary">{durationText(t, j.arrival - j.departure)}</span>
          </span>
        }
      />
      <main className="page two-col gap-gutter pt-gutter xl:grid-cols-2 xl:gap-section pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        <SideColumn className="space-y-gutter xl:order-2">
        {/* isolate: the map's own layers stay under the sticky header */}
        <div className="relative isolate">
          <Suspense fallback={<div className="h-52 rounded-card bg-surface" />}>
            <MiniMap height="h-52 xl:h-[min(36rem,calc(100dvh-9rem))]" preview={<JourneyMap live={live} />} expand={(close) => <JourneyMap live={live} onClose={close} />} />
          </Suspense>
        </div>
        {!started && baseMs + j.arrival * 1000 > Date.now() && (
          <button
            type="button"
            onClick={() => {
              // For the warnings when the page is in the background
              if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
              startJourney({ key: planned!.key, baseMs, journey: j }, selected!.to)
              // Back to the list: the journey is in the bar at the bottom now, and this page would only repeat it
              navigate(-1)
            }}
            className="w-full rounded-control bg-accent py-[14px] text-row font-semibold text-white active:opacity-60"
          >
            {t('journey.start')}
          </button>
        )}
        </SideColumn>
        <JourneyTimeline live={live} />
      </main>
    </div>
  )
}
