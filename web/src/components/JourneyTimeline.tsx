import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { formatDistance, nearBlack } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { missesChange } from '@gone/shared/planner/live'
import type { RideLeg, WalkLeg } from '@gone/shared/planner/plan'
import type { LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { exitText, isRisky, minutes, optionArrival, othersFolded, plannedTime, rideRoute, rideStatus, rideTrip } from '@gone/shared/planner/usePlanner'
import { statusColor } from '@gone/shared/realtimeStatus'
import { formatDelay } from '@gone/shared/time'
import { clock, durationText } from '@gone/shared/planner/text'
import HurryNow from './HurryNow'
import { ArrowRightIcon, ChevronIcon, LiveIcon, WalkIcon } from './Icons'
import { AgeSince } from './RefreshedAge'
import RouteBadge from './RouteBadge'

/** What to do now, how fresh the times are, then every leg in order. */
export default function JourneyTimeline({ live, swaps, onSwap }: { live: LiveJourney; /** A started journey: whether the rest can be changed from a ride on (journeyMode.ts) */ swaps?: (at: number) => boolean; onSwap?: (at: number) => void }) {
  const t = useT()
  const { journey: j, baseMs, options, updated } = live
  const first = j.legs[0], last = j.legs[j.legs.length - 1]
  // None at a platform of the stop picked: the ride's own first or last row is the end
  const there = (l: typeof first) => l.kind === 'walk' && l.role !== 'transfer' && l.distanceM === 0 && l.durationS === 0
  const hasLive = j.legs.some((l) => l.kind === 'ride' && l.live)
  return (
    <div className="space-y-3">
      {/* Only while choosing: once started, hurrying and risky changes are the journey bar's and the warnings' to say */}
      {!swaps && <HurryNow planned={live} />}
      <div className="flex items-center justify-between px-1">
        <h2 className="text-xl font-bold">{t('plan.details')}</h2>
        {hasLive && updated != null && (
          <span className="flex text-[15px]" role="status" aria-label={t('plan.liveTimes')}>
            <AgeSince at={updated} />
          </span>
        )}
      </div>
      <ol className="overflow-hidden rounded-2xl bg-surface py-2">
        {!there(first) && (
          <Row time={clock(baseMs, j.departure)} mark={<End />}>
            <p className="py-2 text-[17px] font-semibold">{first.from.name ?? t('plan.myLocation')}</p>
          </Row>
        )}
        {j.legs.map((l, i) => (l.kind === 'walk' ? <Walk key={i} leg={l} baseMs={baseMs} started={!!swaps} /> : <Ride key={`${i}|${l.tripId}`} leg={l} baseMs={baseMs} others={options.get(i) ?? []} folded={othersFolded(j, i, baseMs)} swap={swaps?.(i)} onSwap={() => onSwap?.(i)} />))}
        {!there(last) && (
          <Row time={clock(baseMs, j.arrival)} mark={<End />}>
            <p className="py-2 text-[17px] font-semibold">{last.to.name ?? t('plan.destination')}</p>
          </Row>
        )}
      </ol>
    </div>
  )
}

const End = () => <span className="h-3 w-3 rounded-full bg-accent" />
/** The thin sides of a line that is black on dark */
export const sides = (color: string) => (nearBlack(color) ? 'inset 1px 0 var(--line-edge), inset -1px 0 var(--line-edge)' : undefined)
/** The line's colour running down beside a ride's rows */
const Bar = ({ color, half }: { color: string; half?: 'top' | 'bottom' }) => (
  <span className="absolute left-1/2 w-1.5 -translate-x-1/2" style={{ background: color, boxShadow: sides(color), top: half === 'bottom' ? '50%' : 0, bottom: half === 'top' ? '50%' : 0 }} />
)

function Row({ time, tone = '', planned, mark, children }: { time?: string; tone?: string; /** The timetable's time, crossed out under a real one that differs */ planned?: string | null; mark?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-stretch pr-gutter">
      <span className="flex w-16 shrink-0 flex-col items-end justify-center tabular-nums">
        {time && <span className={`text-[15px] leading-tight font-semibold ${tone}`}>{time}</span>}
        {planned && <s className="text-[13px] leading-tight text-secondary">{planned}</s>}
      </span>
      <span className="relative flex w-8 shrink-0 items-center justify-center">{mark}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  )
}


function Walk({ leg, baseMs, started }: { leg: WalkLeg; baseMs: number; started: boolean }) {
  const t = useT()
  const c = leg.connection
  // A solid chip says what it is, the sentence beside it is ordinary text: coloured text was hard to read (owner, style C)
  const flagged = (kind: 'missed' | 'risky', text: string) => (
    <p className="mt-1 flex items-start gap-1.5 text-[15px]">
      <span className={`inline-block shrink-0 rounded-full px-2 py-px text-[12px] font-semibold ${kind === 'risky' ? 'bg-[#f59e0b] text-black' : 'bg-[#dc2626] text-white'}`}>{t(`journey.word.${kind}`)}</span>
      {text}
    </p>
  )
  // Changing at the same stop: no walk to show, only the time there is
  const still = leg.distanceM < 10 && leg.role === 'transfer'
  if (leg.durationS < 30 && leg.role !== 'transfer') return null
  // (the metro exit it uses, when that has a letter)
  const exit = exitText(t, leg)
  return (
    <Row
      mark={
        <span className="flex flex-col gap-[5px]">
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className="h-1 w-1 rounded-full bg-secondary/50" />
          ))}
        </span>
      }
    >
      <div className="py-2">
        <p className="flex items-center gap-1.5 text-[15px] text-secondary">
          {!still && <WalkIcon className="h-5 w-5 shrink-0" />}
          {still ? t('plan.change') : `${t('plan.walkMin', { n: Math.max(1, minutes(leg.durationS)) })} · ${formatDistance(leg.distanceM)}${exit ? ` · ${exit}` : ''}`}
        </p>
        {leg.role === 'transfer' && c && (
          missesChange(leg) ? (
            flagged('missed', t('plan.missed'))
          ) : isRisky(c) && !started ? (
            flagged('risky', c.ifMissedArrival != null ? t('plan.miss', { time: clock(baseMs, c.ifMissedArrival) }) : t('plan.risky'))
          ) : (
            <p className="text-[13px] text-secondary">{t('plan.spare', { n: Math.max(0, Math.floor(c.marginS / 60)) })}</p>
          )
        )}
      </div>
    </Row>
  )
}

const tripLink = (r: RideLeg) => {
  const { tripId, date, from } = rideTrip(r)
  return { to: `/trips/${encodeURIComponent(tripId)}?date=${date}&from=${encodeURIComponent(from)}`, state: { route: rideRoute(r), headsign: r.headsign } }
}

function Ride({ leg, baseMs, others, folded, swap, onSwap }: { swap?: boolean; onSwap: () => void; leg: RideLeg; baseMs: number; others: RideLeg[]; /** The other vehicles in one line */ folded: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [othersOpen, setOthersOpen] = useState(false)
  const color = `#${(rideRoute(leg).color || '6b7280').replace('#', '')}`
  const status = rideStatus(leg)
  const planned = (end: 'dep' | 'arr') => {
    const p = plannedTime(leg, end)
    return p == null ? null : clock(baseMs, p)
  }
  const ring = <span className="relative h-3.5 w-3.5 rounded-full border-[3px] bg-surface" style={{ borderColor: color, backgroundColor: nearBlack(color) ? 'var(--line-inside)' : undefined }} />
  const stop = (s: { stopId: string; name: string }, bold = true) => (
    <Link to={`/stops/${encodeURIComponent(s.stopId)}`} className={`block truncate active:opacity-60 ${bold ? 'py-2 text-[17px] font-semibold' : 'py-1 text-[15px] text-secondary'}`}>
      {s.name}
    </Link>
  )
  return (
    <>
      <Row time={clock(baseMs, leg.dep)} tone={statusColor[status]} planned={planned('dep')} mark={<><Bar color={color} half="bottom" />{ring}</>}>
        {stop(leg.from)}
      </Row>
      <Row mark={<Bar color={color} />}>
        <Link {...tripLink(leg)} className="flex items-center gap-2 py-1.5 active:opacity-60">
          <RouteBadge route={rideRoute(leg)} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-medium">{leg.headsign ?? '—'}</span>
            {leg.cancelled ? (
              <span className="text-[13px] font-semibold text-late">{t('plan.cancelled')}</span>
            ) : (
              leg.live && (
                <span className={`flex items-center gap-1 text-[13px] font-medium ${statusColor[status]}`}>
                  <LiveIcon className="h-3 w-3" aria-hidden />
                  {status === 'onTime' ? t('trip.onTime') : formatDelay(leg.delayS)}
                </span>
              )
            )}
          </span>
          <ChevronIcon className="h-4 w-4 shrink-0 text-secondary/60" />
        </Link>
      </Row>
      {swap && (
        <Row mark={<Bar color={color} />}>
          <div className="flex flex-wrap gap-2 py-1.5">
            <button type="button" onClick={onSwap} className="rounded-full bg-accent/10 px-3 py-1.5 text-[13px] font-semibold text-accent active:opacity-60">
              {t('journey.others')}
            </button>
          </div>
        </Row>
      )}
      <Row mark={<Bar color={color} />}>
        <button type="button" disabled={!leg.via.length} onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-1 py-1.5 text-[13px] text-secondary active:opacity-60">
          {t('trip.statsStops', { n: leg.via.length + 1 })} · {durationText(t, leg.arr - leg.dep)}
          {leg.via.length > 0 && <ChevronIcon className={`h-3 w-3 transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />}
        </button>
      </Row>
      {open &&
        leg.via.map((s, i) => (
          <Row key={i} mark={<><Bar color={color} /><span className="relative h-1 w-1 rounded-full bg-white" /></>}>
            {stop(s, false)}
          </Row>
        ))}
      {others.length > 0 && (
        <Row mark={<Bar color={color} />}>
          {/* You may be at the stop sooner than planned, or miss this one */}
          <div className="py-1.5">
            {folded ? (
              <button type="button" onClick={() => setOthersOpen(!othersOpen)} aria-expanded={othersOpen} className="flex items-center gap-1 text-[13px] text-secondary active:opacity-60">
                {t('plan.others')} · {others.length}
                <ChevronIcon className={`h-3 w-3 ${othersOpen ? '-rotate-90' : 'rotate-90'}`} />
              </button>
            ) : (
              <p className="text-[13px] text-secondary">{t('plan.others')}</p>
            )}
            {(!folded || othersOpen) && others.map((o) => (
              <Link key={`${o.tripId}|${o.serviceDate}`} {...tripLink(o)} className="mt-1.5 flex items-center gap-2 text-[15px] font-medium tabular-nums active:opacity-60">
                <RouteBadge route={rideRoute(o)} />
                <span className={`flex items-center gap-1 ${statusColor[rideStatus(o)]}`}>
                  {clock(baseMs, o.dep)}
                  {o.live && <LiveIcon className="h-3 w-3" aria-hidden />}
                </span>
                {optionArrival(o) != null && (
                  <span className="ml-auto flex items-center gap-1 whitespace-nowrap">
                    <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 text-secondary" />
                    {t('plan.optionArrives', { time: clock(baseMs, optionArrival(o)!) })}
                  </span>
                )}
              </Link>
            ))}
          </div>
        </Row>
      )}
      <Row time={clock(baseMs, leg.arr)} tone={statusColor[rideStatus(leg, 'arr')]} planned={planned('arr')} mark={<><Bar color={color} half="top" />{ring}</>}>
        {stop(leg.to)}
      </Row>
    </>
  )
}
