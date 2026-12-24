import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { CLOSE_MS, fillMs, OPENING, stopInWait, strungLine, viaAt } from '@gone/shared/trip'
import { Link } from 'react-router'
import { formatDistance } from '@gone/shared/geo'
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
        <h2 className="text-section font-bold">{t('plan.details')}</h2>
        {hasLive && updated != null && (
          <span className="flex text-body" role="status" aria-label={t('plan.liveTimes')}>
            <AgeSince at={updated} />
          </span>
        )}
      </div>
      <ol className="overflow-hidden rounded-card bg-surface py-2">
        {!there(first) && (
          <Row time={clock(baseMs, j.departure)} mark={<End />}>
            <p className="py-2 text-row font-semibold">{first.from.name ?? t('plan.myLocation')}</p>
          </Row>
        )}
        {j.legs.map((l, i) => (l.kind === 'walk' ? <Walk key={i} leg={l} baseMs={baseMs} started={!!swaps} /> : <Ride key={`${i}|${l.tripId}`} leg={l} baseMs={baseMs} others={options.get(i) ?? []} folded={othersFolded(j, i, baseMs)} swap={swaps?.(i)} onSwap={() => onSwap?.(i)} />))}
        {!there(last) && (
          <Row time={clock(baseMs, j.arrival)} mark={<End />}>
            <p className="py-2 text-row font-semibold">{last.to.name ?? t('plan.destination')}</p>
          </Row>
        )}
      </ol>
    </div>
  )
}

const End = () => <span className="h-3 w-3 rounded-full bg-accent" />
/** The line's colour running down beside a ride's rows */
const Bar = ({ color, half }: { color: string; half?: 'top' | 'bottom' }) => (
  <span className="absolute left-1/2 w-1.5 -translate-x-1/2" style={{ background: color, top: half === 'bottom' ? '50%' : 0, bottom: half === 'top' ? '50%' : 0 }} />
)

/**
 * To try, in local builds only (owner's idea, 2026-12-24): closing as the opposite of the drip. The list is pushed together, so its line
 * swells where the two ends meet, then settles with a small wobble. `press`: 0…1 while it closes, on to 2 as it settles.
 */
const BULGE = import.meta.env.DEV
const SETTLE_MS = 300
function bulgedLine(h: number, press: number) {
  const q = press - 1, out = press < 1 ? 5.5 * press * press : 5.5 * Math.exp(-4.5 * q) * Math.cos(6.5 * q)
  const c = h / 2, l = 26 - 8 * Math.min(1, press), right = 6 + out, left = -out
  return `M0 ${Math.min(0, c - l)}H6V${c - l}C6 ${c - l * 0.45} ${right} ${c - l * 0.55} ${right} ${c}C${right} ${c + l * 0.55} 6 ${c + l * 0.45} 6 ${c + l}V${Math.max(h, c + l)}H0V${c + l}C0 ${c + l * 0.45} ${left} ${c + l * 0.55} ${left} ${c}C${left} ${c - l * 0.55} 0 ${c - l * 0.45} 0 ${c - l}Z`
}

/** The stops between, opened and closed by the chevron: the line is pulled out into a string and a drip fills it (owner, 2026-12-23) */
function ViaStops({ open, color, count, children }: { open: boolean; color: string; count: number; children: () => ReactNode }) {
  // Kept until it has closed
  const [there, setThere] = useState(open)
  if (open && !there) setThere(true)
  const box = useRef<HTMLLIElement>(null), rows = useRef<HTMLOListElement>(null), line = useRef<SVGPathElement>(null)
  const was = useRef(open)
  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    const li = box.current, ol = rows.current
    if (!li || !ol) return
    const start = performance.now(), full = ol.offsetHeight
    const end = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : open ? OPENING.fillAfter + fillMs(count) : CLOSE_MS + (BULGE ? SETTLE_MS : 0)
    li.style.zIndex = open ? '' : '1'
    if (!open) ol.animate({ opacity: [1, 0] }, { duration: 120, fill: 'forwards' })
    let frame = 0
    const draw = (now: number) => {
      const ms = Math.max(0, now - start)
      if (ms >= end) {
        if (!open) {
          // (still closed until it is gone: as tall as its rows again it pushed everything under it down for a frame; owner, 2026-12-24)
          li.style.height = '0px'
          setThere(false)
          return
        }
        // (as tall as its rows again; its line stretches with them)
        li.style.height = ''
        line.current?.setAttribute('d', strungLine(9999, 1))
        return
      }
      const { grown, filled } = viaAt(ms, count, open), height = full * grown
      li.style.height = `${height}px`
      line.current?.setAttribute('d', !open && BULGE ? bulgedLine(height, ms < CLOSE_MS ? ms / CLOSE_MS : 1 + (ms - CLOSE_MS) / SETTLE_MS) : strungLine(height, filled, !open))
      frame = requestAnimationFrame(draw)
    }
    draw(start)
    return () => cancelAnimationFrame(frame)
  }, [open, count])
  if (!there) return null
  return (
    <li ref={box} className="relative">
      {/* (the svg itself cuts off what is longer than the list, but for a swelling at its end) */}
      <svg aria-hidden width={6} className={`absolute top-0 left-[77px] h-full ${BULGE && !open ? 'min-h-px overflow-visible' : ''}`}>
        <path ref={line} d={strungLine(9999, 1)} fill={color} />
      </svg>
      <div className="h-full overflow-hidden">
        <ol ref={rows} className="relative">{children()}</ol>
      </div>
    </li>
  )
}

function Row({ time, tone = '', planned, mark, wait, children }: { /** ms before it comes in, when it was folded away */ wait?: number; time?: string; tone?: string; /** The timetable's time, crossed out under a real one that differs */ planned?: string | null; mark?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-stretch pr-gutter" style={wait == null ? undefined : ({ '--wait': `${wait}ms` } as CSSProperties)}>
      <span className="flex w-16 shrink-0 flex-col items-end justify-center tabular-nums">
        {time && <span className={`text-body font-semibold ${tone}`}>{time}</span>}
        {planned && <s className="text-note text-secondary">{planned}</s>}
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
    <p className="mt-1 flex items-start gap-1.5 text-body">
      <span className={`inline-block shrink-0 rounded-full px-2 py-px text-note font-semibold ${kind === 'risky' ? 'bg-[#f59e0b] text-black' : 'bg-[#dc2626] text-white'}`}>{t(`journey.word.${kind}`)}</span>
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
        <p className="flex items-center gap-1.5 text-body text-secondary">
          {!still && <WalkIcon className="h-5 w-5 shrink-0" />}
          {still ? t('plan.change') : `${t('plan.walkMin', { n: Math.max(1, minutes(leg.durationS)) })} · ${formatDistance(leg.distanceM)}${exit ? ` · ${exit}` : ''}`}
        </p>
        {leg.role === 'transfer' && c && (
          missesChange(leg) ? (
            flagged('missed', t('plan.missed'))
          ) : isRisky(c) && !started ? (
            flagged('risky', c.ifMissedArrival != null ? t('plan.miss', { time: clock(baseMs, c.ifMissedArrival) }) : t('plan.risky'))
          ) : (
            <p className="text-note text-secondary">{t('plan.spare', { n: Math.max(0, Math.floor(c.marginS / 60)) })}</p>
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
  const ring = <span className="relative h-3.5 w-3.5 rounded-full border-[3px] bg-surface" style={{ borderColor: color }} />
  const stop = (s: { stopId: string; name: string }, bold = true) => (
    <Link to={`/stops/${encodeURIComponent(s.stopId)}`} className={`block truncate active:opacity-60 ${bold ? 'py-2 text-row font-semibold' : 'py-1 text-body text-secondary'}`}>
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
            <span className="block truncate text-body font-medium">{leg.headsign ?? '—'}</span>
            {leg.cancelled ? (
              <span className="text-note font-semibold text-late">{t('plan.cancelled')}</span>
            ) : (
              leg.live && (
                <span className={`flex items-center gap-1 text-note font-medium ${statusColor[status]}`}>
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
            <button type="button" onClick={onSwap} className="rounded-full bg-accent/10 px-3 py-1.5 text-note font-semibold text-accent active:opacity-60">
              {t('journey.others')}
            </button>
          </div>
        </Row>
      )}
      <Row mark={<Bar color={color} />}>
        <button type="button" disabled={!leg.via.length} onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-1 py-1.5 text-note text-secondary active:opacity-60">
          {t('trip.statsStops', { n: leg.via.length + 1 })} · {durationText(t, leg.arr - leg.dep)}
          {leg.via.length > 0 && <ChevronIcon className={`h-3 w-3 transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />}
        </button>
      </Row>
      <ViaStops open={open} color={color} count={leg.via.length}>
        {() =>
          leg.via.map((s, i) => (
            <Row key={i} wait={stopInWait(i, leg.via.length)} mark={<span className="dot-in relative h-1 w-1 rounded-full bg-white" />}>
              <div className="stop-in">{stop(s, false)}</div>
            </Row>
          ))
        }
      </ViaStops>
      {others.length > 0 && (
        <Row mark={<Bar color={color} />}>
          {/* You may be at the stop sooner than planned, or miss this one */}
          <div className="py-1.5">
            {folded ? (
              <button type="button" onClick={() => setOthersOpen(!othersOpen)} aria-expanded={othersOpen} className="flex items-center gap-1 text-note text-secondary active:opacity-60">
                {t('plan.others')} · {others.length}
                <ChevronIcon className={`h-3 w-3 ${othersOpen ? '-rotate-90' : 'rotate-90'}`} />
              </button>
            ) : (
              <p className="text-note text-secondary">{t('plan.others')}</p>
            )}
            {(!folded || othersOpen) && others.map((o) => (
              <Link key={`${o.tripId}|${o.serviceDate}`} {...tripLink(o)} className="mt-1.5 flex items-center gap-2 text-body font-medium tabular-nums active:opacity-60">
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
