import { useEffect, useState } from 'react'
import { useT } from '@gone/shared/i18n'
import { isStarted, useActiveJourney } from '@gone/shared/planner/activeJourney'
import { goneText, hurryText, hurryUntil, journeyWarning, type PlannedJourney } from '@gone/shared/planner/usePlanner'
import { clock } from '@gone/shared/planner/text'
import { WalkIcon } from './Icons'

/** "Reach the stop within 11 min…": only for what has to be done now, catching the first vehicle (a risky change later is said at that change); or that it can't be caught any more */
export default function HurryNow({ planned }: { planned: Pick<PlannedJourney, 'journey' | 'baseMs'> }) {
  const t = useT()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000)
    return () => clearInterval(id)
  }, [])
  const active = useActiveJourney()
  const w = journeyWarning(planned.journey)
  // Under way, its bar says what to do
  if (isStarted(active, planned.journey)) return null
  // The first vehicle has left, or can't be reached even hurrying: said plainly, nothing to hurry for
  if (w?.kind === 'missed') return <p className="rounded-control bg-late/10 px-3 py-2 text-body font-medium text-late">{goneText(t, w, (s) => clock(planned.baseMs, s))}</p>
  if (w?.kind !== 'hurry' || now > hurryUntil(planned)) return null
  return (
    <p className="flex items-start gap-2 rounded-control bg-accent/10 px-3 py-2 text-body font-medium text-accent">
      <WalkIcon className="mt-0.5 h-5 w-5 shrink-0" />
      <span>{hurryText(t, planned, w, now, (s) => clock(planned.baseMs, s))}</span>
    </p>
  )
}
