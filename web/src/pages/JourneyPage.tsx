import { lazy, Suspense, useState, type ReactNode } from 'react'
import { Link, Navigate } from 'react-router'
import MiniMap from '../components/MiniMap'
import NavBar from '../components/NavBar'
import RouteBadge from '../components/RouteBadge'
import { ChevronIcon, WalkIcon } from '../components/Icons'
import { clock, delayColor, durationText } from '../lib/planText'
import { formatDistance } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import type { RideLeg, WalkLeg } from '@gone/shared/planner/plan'
import { minutes, rideRoute, selectedJourney, shownDelay } from '@gone/shared/planner/usePlanner'
import { formatDelay } from '@gone/shared/time'

// MapLibre stays out of the first load
const JourneyMap = lazy(() => import('../components/JourneyMap'))

/** One planned journey: its legs on the map and as a timeline. */
export default function JourneyPage() {
  const t = useT()
  const [planned] = useState(selectedJourney)
  // Opened without a journey (a reload): back to the planner
  if (!planned) return <Navigate to="/plan" replace />
  const { journey: j, baseMs } = planned
  const first = j.legs[0], last = j.legs[j.legs.length - 1]
  const endName = (p: { name?: string }, fallback: string) => p.name ?? fallback
  return (
    <div className="min-h-dvh">
      <NavBar
        title={
          <span className="tabular-nums">
            {clock(baseMs, j.departure)} – {clock(baseMs, j.arrival)}
            <span className="ml-2 text-[17px] font-normal tracking-normal text-secondary">{durationText(t, j.arrival - j.departure)}</span>
          </span>
        }
      />
      <main className="mx-auto max-w-2xl space-y-gutter px-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        {/* isolate: the map's own layers stay under the sticky header */}
        <div className="relative isolate">
          <Suspense fallback={<div className="h-[220px] rounded-2xl bg-surface" />}>
            <MiniMap height={220} preview={<JourneyMap journey={j} />} expand={(close) => <JourneyMap journey={j} onClose={close} />} />
          </Suspense>
        </div>
        <ol className="overflow-hidden rounded-2xl bg-surface">
          <Row time={clock(baseMs, j.departure)}>
            <p className="text-[17px] font-semibold">{endName(first.from, t('plan.from'))}</p>
          </Row>
          {j.legs.map((l, i) => (l.kind === 'walk' ? <Walk key={i} leg={l} baseMs={baseMs} /> : <Ride key={i} leg={l} baseMs={baseMs} />))}
          <Row time={clock(baseMs, j.arrival)}>
            <p className="text-[17px] font-semibold">{endName(last.to, t('plan.destination'))}</p>
          </Row>
        </ol>
      </main>
    </div>
  )
}

function Row({ time, tone = '', children }: { time?: string; tone?: string; children: ReactNode }) {
  return (
    <li className="flex gap-3 border-b border-separator px-gutter py-row last:border-b-0">
      <span className={`w-12 shrink-0 pt-px text-[17px] font-semibold tabular-nums ${tone}`}>{time}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  )
}

function Walk({ leg, baseMs }: { leg: WalkLeg; baseMs: number }) {
  const t = useT()
  const c = leg.connection
  // Changing at the same stop: no walk to show, only the time there is
  const still = leg.distanceM < 10 && leg.role === 'transfer'
  if (leg.durationS < 30 && !c) return null
  const spare = c && leg.role !== 'access' && !c.hurry ? Math.floor(c.marginS / 60) : null
  return (
    <Row>
      <p className="flex flex-wrap items-center gap-x-1.5 text-[15px] text-secondary">
        {!still && <WalkIcon className="h-5 w-5 shrink-0" />}
        <span>
          {[still ? t('plan.change') : `${t('plan.walkMin', { n: Math.max(1, minutes(leg.durationS)) })} · ${formatDistance(leg.distanceM)}`, spare != null && t('plan.spare', { n: Math.max(0, spare) })].filter(Boolean).join(' · ')}
        </span>
      </p>
      {c?.hurry && (
        <p className="mt-1 text-[15px] font-medium text-accent">
          {t('plan.hurry.be', { stop: leg.to.name ?? '', n: Math.max(1, Math.ceil(c.hurry.needS / 60)), kmh: c.hurry.kmh })}
          {c.ifMissedArrival != null && `. ${t('plan.hurry.miss', { time: clock(baseMs, c.ifMissedArrival) })}`}
        </p>
      )}
      {c?.fragile && (
        <p className="mt-1 text-[15px] font-medium text-late">
          {t('plan.tight')}
          {c.ifMissedArrival != null && ` · ${t('plan.ifMissed', { time: clock(baseMs, c.ifMissedArrival) })}`}
        </p>
      )}
    </Row>
  )
}

function Ride({ leg, baseMs }: { leg: RideLeg; baseMs: number }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const delay = shownDelay(leg)
  const tone = delayColor(delay)
  const stop = (s: { stopId: string; name: string }, bold = true) => (
    <Link to={`/stops/${encodeURIComponent(s.stopId)}`} className={`block truncate active:opacity-60 ${bold ? 'text-[17px] font-semibold' : 'text-[15px] text-secondary'}`}>
      {s.name}
    </Link>
  )
  return (
    <>
      <Row time={clock(baseMs, leg.dep)} tone={tone}>
        {stop(leg.from)}
        <Link
          to={`/trips/${encodeURIComponent(leg.tripId)}?date=${leg.serviceDate}&from=${encodeURIComponent(leg.from.stopId)}`}
          state={{ route: rideRoute(leg), headsign: leg.headsign }}
          className="mt-1.5 flex items-center gap-2 active:opacity-60"
        >
          <RouteBadge route={rideRoute(leg)} />
          <span className="min-w-0 flex-1 truncate text-[15px]">{leg.headsign ?? '—'}</span>
          <ChevronIcon className="h-4 w-4 shrink-0 text-secondary/60" />
        </Link>
        {delay !== 0 && <p className={`mt-1 text-[13px] font-medium ${tone}`}>{formatDelay(delay)}</p>}
        {leg.via.length > 0 && (
          <>
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-1.5 flex items-center gap-1 text-[15px] text-secondary active:opacity-60">
              {t('trip.statsStops', { n: leg.via.length })}
              <ChevronIcon className={`h-3.5 w-3.5 transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
            </button>
            {open && (
              <ul className="mt-1 space-y-1 border-l-2 border-separator pl-3">
                {leg.via.map((s, i) => (
                  <li key={i}>{stop(s, false)}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </Row>
      <Row time={clock(baseMs, leg.arr)} tone={tone}>
        {stop(leg.to)}
      </Row>
    </>
  )
}
