import { lazy, Suspense, useState } from 'react'
import { Navigate } from 'react-router'
import JourneyTimeline from '../components/JourneyTimeline'
import MiniMap from '../components/MiniMap'
import NavBar from '../components/NavBar'
import { clock, durationText } from '@gone/shared/planner/text'
import { useT } from '@gone/shared/i18n'
import { useWalkKmh } from '@gone/shared/planner/places'
import { useLiveJourney } from '@gone/shared/planner/useLiveJourney'
import { selectedJourney } from '@gone/shared/planner/usePlanner'

// MapLibre stays out of the first load
const JourneyMap = lazy(() => import('../components/JourneyMap'))

/** One planned journey as it stands now: its legs and vehicles on the map, and as a timeline. */
export default function JourneyPage() {
  const t = useT()
  const [planned] = useState(selectedJourney)
  const live = useLiveJourney(planned, useWalkKmh())
  // Opened without a journey (a reload): back to the planner
  if (!live) return <Navigate to="/plan" replace />
  const { journey: j, baseMs } = live
  return (
    <div className="min-h-dvh">
      <NavBar
        title={
          <span className="tabular-nums">
            {clock(baseMs, j.departure)} – {clock(baseMs, j.arrival)}{' '}
            <span className="ml-1 text-[17px] font-normal tracking-normal text-secondary">{durationText(t, j.arrival - j.departure)}</span>
          </span>
        }
      />
      <main className="mx-auto max-w-2xl space-y-gutter px-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        {/* isolate: the map's own layers stay under the sticky header */}
        <div className="relative isolate">
          <Suspense fallback={<div className="h-[220px] rounded-2xl bg-surface" />}>
            <MiniMap height={220} preview={<JourneyMap live={live} />} expand={(close) => <JourneyMap live={live} onClose={close} />} />
          </Suspense>
        </div>
        <JourneyTimeline live={live} />
      </main>
    </div>
  )
}
