import { useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router'
import { useT } from '@gone/shared/i18n'
import { endJourney, keepProgress, OVER_MS, useActiveJourney, type ActiveJourney } from '@gone/shared/planner/activeJourney'
import { journeyStep, stepText, troubleText } from '@gone/shared/planner/journeyMode'
import { useWalkKmh } from '@gone/shared/planner/places'
import { useLiveJourney } from '@gone/shared/planner/useLiveJourney'
import { rideRoute } from '@gone/shared/planner/usePlanner'
import { useNow } from '@gone/shared/useTimetable'
import { ChevronUpIcon, WalkIcon } from './Icons'
import RouteBadge from './RouteBadge'

/** Journey mode (T-71): the started journey in a bar above the tabs, on every page but its own, which it opens */
export default function JourneyBar() {
  const a = useActiveJourney()
  return a && <Bar a={a} />
}

function Bar({ a }: { a: ActiveJourney }) {
  const t = useT()
  const live = useLiveJourney(a.planned, useWalkKmh())!
  const now = useNow(10_000).getTime()
  const open = useLocation().pathname === '/journey'
  const { journey: j, baseMs } = live
  useEffect(() => keepProgress(a.planned, j), [a, j])
  const state = journeyStep(j, baseMs, now)
  const { title, detail, tone } = stepText(t, j, baseMs, state, now)
  const over = now > baseMs + j.arrival * 1000 + OVER_MS
  useEffect(() => {
    if (over) endJourney()
  }, [over])
  // Once per thing that goes wrong, and only when the page isn't being looked at (a closed app can't tell)
  const { trouble } = state
  const told = useRef(trouble?.id ?? null)
  useEffect(() => {
    if (trouble && told.current !== trouble.id && document.hidden) void notify(t('journey.title'), troubleText(t, trouble))
    told.current = trouble?.id ?? null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trouble?.id])
  const { step } = state
  const ride = step.kind === 'walk' || step.kind === 'there' ? null : step.ride
  // (still counting on its own page, for the warnings and its end)
  if (open) return null
  return (
      <Link to="/journey" aria-label={`${t('journey.title')}: ${title}, ${detail}`} className="journey-bar flex h-[3.75rem] w-full items-center border-t border-separator bg-canvas/85 backdrop-blur-xl active:opacity-60">
        <span className="page flex items-center gap-3">
          <span className="flex min-w-10 shrink-0 justify-center">{ride ? <RouteBadge route={rideRoute(ride)} /> : <WalkIcon className="h-6 w-6 text-accent" />}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-semibold tabular-nums">{title}</span>
            <span className={`block truncate text-note ${!tone ? 'text-secondary' : tone === 'risky' ? 'font-medium text-[#c2410c] dark:text-[#fb923c]' : 'font-medium text-late'}`}>{detail}</span>
          </span>
          <ChevronUpIcon className="h-4 w-4 shrink-0 text-secondary" />
        </span>
      </Link>
  )
}

async function notify(title: string, body: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  const options = { body, tag: 'journey', icon: '/icon-192.png' }
  const worker = await navigator.serviceWorker?.getRegistration().catch(() => undefined)
  if (worker) await worker.showNotification(title, options).catch(() => {})
  else new Notification(title, options)
}
