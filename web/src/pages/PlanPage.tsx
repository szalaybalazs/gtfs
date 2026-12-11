import { Fragment, useEffect, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router'
import NavBar from '../components/NavBar'
import Menu from '../components/Menu'
import PlacePicker from '../components/PlacePicker'
import RouteBadge from '../components/RouteBadge'
import Segmented from '../components/Segmented'
import { ChevronIcon, ClockIcon, LocationIcon, PinIcon, UpDownIcon, WalkIcon } from '../components/Icons'
import { clock, delayColor, durationText } from '../lib/planText'
import { useGeolocation, useLatestFix } from '../lib/useGeolocation'
import { useSheetHistory } from '../lib/useSheetHistory'
import { intlLocale, useT, type MessageKey, type TFunction } from '@gone/shared/i18n'
import type { RideLeg } from '@gone/shared/planner/plan'
import { setPlanForm, setWalkKmh, usePlanForm, useWalkKmh, WALK_SPEEDS, type PlanEnd, type PlanMode, type WalkKmh } from '@gone/shared/planner/places'
import { hurryLeg, minutes, rideRoute, selectJourney, shownDelay, usePlanner, type PlannedJourney } from '@gone/shared/planner/usePlanner'
import { localDate, serviceBase } from '@gone/shared/schedule/engine'
import { formatTime, localParts, TIME_ZONE } from '@gone/shared/time'

const DAYS_AHEAD = 6
const subscribeVisible = (l: () => void) => {
  document.addEventListener('visibilitychange', l)
  return () => document.removeEventListener('visibilitychange', l)
}
const usePageVisible = () => useSyncExternalStore(subscribeVisible, () => document.visibilityState === 'visible')
function useNow(everyMs: number) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(id)
  }, [everyMs])
  return now
}

const dayLabel = (t: TFunction, date: string, today: string) =>
  date === today
    ? t('day.today')
    : date === localDate(serviceBase(today) + 36 * 3_600_000)
      ? t('day.tomorrow')
      : new Date(serviceBase(date) + 12 * 3_600_000).toLocaleDateString(intlLocale(), { weekday: 'short', month: 'short', day: 'numeric', timeZone: TIME_ZONE })

/** A→B journey planner: the two ends, when, and the journeys found by the offline engine. */
export default function PlanPage() {
  const t = useT()
  const form = usePlanForm()
  const walkKmh = useWalkKmh()
  const needsHere = form.from === 'here' || form.to === 'here'
  const geo = useGeolocation(needsHere)
  const fix = useLatestFix()
  const here = geo.coords ?? fix
  const resolve = (e: PlanEnd) => (e === 'here' ? (here ? { lat: here.lat, lon: here.lon, name: t('plan.myLocation') } : null) : e)
  const visible = usePageVisible()
  const planner = usePlanner({ from: resolve(form.from), to: resolve(form.to), mode: form.mode, at: form.at, walkKmh, active: visible })
  const now = useNow(15_000)

  const [picking, setPicking] = useState<'from' | 'to' | null>(null)
  useSheetHistory(true, picking != null, () => setPicking(null))
  const [timeOpen, setTimeOpen] = useState(false)

  const today = localDate(now)
  const at = form.at ?? now
  const parts = localParts(new Date(at))
  const setMode = (mode: PlanMode) => {
    // Leave: the next five minutes; arrive: an hour from now
    const start = Math.ceil((Date.now() + (mode === 'arrive' ? 3_600_000 : 0)) / 300_000) * 300_000
    setPlanForm({ mode, at: mode === 'now' ? null : (form.at ?? start) })
  }
  const setAt = (date: string, hm: string) => {
    const [h, m] = hm.split(':').map(Number)
    if (Number.isFinite(h) && Number.isFinite(m)) setPlanForm({ at: serviceBase(date) + (h * 60 + m) * 60_000 })
  }
  const days = Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => localDate(serviceBase(today) + (i * 24 + 12) * 3_600_000))
  if (!days.includes(parts.date)) days.unshift(parts.date)
  const timeText = `${parts.date === today ? '' : `${dayLabel(t, parts.date, today)} `}${formatTime(new Date(at))}`
  const whenLabel = form.mode === 'now' ? t('plan.leaveNow') : t(form.mode === 'depart' ? 'plan.leaveAtTime' : 'plan.arriveByTime', { time: timeText })

  const endRow = (which: 'from' | 'to') => {
    const end = form[which]
    return (
      <button type="button" onClick={() => setPicking(which)} className="flex w-full items-center gap-3 py-row pr-2 pl-gutter text-left active:bg-fill">
        {end === 'here' ? <LocationIcon className="h-5 w-5 shrink-0 text-accent" /> : <PinIcon className="h-5 w-5 shrink-0 text-secondary" />}
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] leading-tight text-secondary">{t(which === 'from' ? 'plan.from' : 'plan.to')}</span>
          <span className={`block truncate text-[17px] font-medium ${end ? '' : 'text-secondary'}`}>{end === 'here' ? t('plan.myLocation') : (end?.name ?? t('plan.choose'))}</span>
        </span>
      </button>
    )
  }

  const { status, journeys } = planner
  const message =
    status === 'missing'
      ? t('plan.noSchedule')
      : status === 'idle'
        ? needsHere && !here
          ? (geo.error ?? t('nearby.finding'))
          : t('plan.pickEnds')
        : status === 'done' && journeys.length === 0
          ? t('plan.none')
          : null

  return (
    <div className="min-h-dvh">
      <NavBar title={t('nav.plan')} menu />
      <main className="mx-auto max-w-2xl space-y-gutter px-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        <section className="flex items-center overflow-hidden rounded-2xl bg-surface">
          <div className="min-w-0 flex-1 divide-y divide-separator">
            {endRow('from')}
            {endRow('to')}
          </div>
          <button type="button" onClick={() => setPlanForm({ from: form.to, to: form.from })} aria-label={t('plan.swap')} className="mr-2 rounded-full bg-fill p-2.5 active:opacity-60">
            <UpDownIcon className="h-5 w-5" />
          </button>
        </section>

        <section className="rounded-2xl bg-surface">
          <button type="button" onClick={() => setTimeOpen(!timeOpen)} aria-expanded={timeOpen} className="flex w-full items-center gap-3 px-gutter py-row text-left active:opacity-60">
            <ClockIcon className="h-5 w-5 shrink-0 text-secondary" />
            <span className="min-w-0 flex-1 truncate text-[17px] font-medium">{whenLabel}</span>
            <ChevronIcon className={`h-4 w-4 shrink-0 text-secondary/60 transition-transform ${timeOpen ? '-rotate-90' : 'rotate-90'}`} />
          </button>
          {timeOpen && (
            <div className="space-y-3 border-t border-separator px-gutter py-row">
              <Segmented<PlanMode>
                label={t('plan.when')}
                value={form.mode}
                onChange={setMode}
                options={[
                  { value: 'now', label: t('plan.leaveNow') },
                  { value: 'depart', label: t('plan.leaveAt') },
                  { value: 'arrive', label: t('plan.arriveBy') },
                ]}
              />
              {form.mode !== 'now' && (
                <div className="flex gap-2">
                  <select aria-label={t('plan.day')} value={parts.date} onChange={(e) => setAt(e.target.value, `${parts.hour}:${parts.minute}`)} className="h-10 min-w-0 flex-1 rounded-[10px] bg-fill px-3 text-[17px]">
                    {days.map((d) => (
                      <option key={d} value={d}>
                        {dayLabel(t, d, today)}
                      </option>
                    ))}
                  </select>
                  <input type="time" aria-label={t('plan.time')} value={`${parts.hour}:${parts.minute}`} onChange={(e) => setAt(parts.date, e.target.value)} className="h-10 rounded-[10px] bg-fill px-3 text-[17px] tabular-nums" />
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[17px]">{t('plan.walkSpeed')}</span>
                <Menu
                  label={t('plan.walkSpeed')}
                  value={String(walkKmh)}
                  options={WALK_SPEEDS.map((v) => ({ value: String(v), title: t(`plan.speed.${v}` as MessageKey), detail: t('plan.kmh', { n: v }) }))}
                  onChange={(v) => setWalkKmh(Number(v) as WalkKmh)}
                  icon={
                    <span className="flex items-center gap-1 text-[17px] text-secondary">
                      {t(`plan.speed.${walkKmh}` as MessageKey)}
                      <UpDownIcon className="h-4 w-4" />
                    </span>
                  }
                />
              </div>
            </div>
          )}
        </section>

        {message && <p className="rounded-2xl bg-surface p-gutter text-secondary">{message}</p>}
        {(status === 'loading' || status === 'planning') && (
          <div aria-busy="true" aria-label={status === 'loading' ? t('plan.scheduleLoading') : t('common.loading')} className="space-y-gutter">
            {status === 'loading' && <p className="px-1 text-[15px] text-secondary">{t('plan.scheduleLoading')}</p>}
            {[0, 1, 2].map((i) => (
              <div key={i} className="animate-pulse space-y-3 rounded-2xl bg-surface px-gutter py-row">
                <div className="h-6 w-2/5 rounded bg-fill" />
                <div className="h-6 w-3/5 rounded bg-fill" />
                <div className="h-4 w-1/2 rounded bg-fill" />
              </div>
            ))}
          </div>
        )}
        {journeys.map((p) => (
          <JourneyCard key={`${p.baseMs}|${p.key}`} planned={p} now={form.mode === 'now' ? now : null} />
        ))}
        {status === 'done' && planner.canLater && (
          <button type="button" onClick={planner.later} className="w-full rounded-full bg-fill py-3 text-[15px] font-semibold active:opacity-60">
            {t('plan.later')}
          </button>
        )}
      </main>
      {picking && (
        <PlacePicker
          title={t(picking === 'from' ? 'plan.from' : 'plan.to')}
          here={here}
          onClose={() => setPicking(null)}
          onPick={(end) => {
            // Picking what the other end already is swaps them
            const other = picking === 'from' ? 'to' : 'from'
            const same = end === 'here' ? form[other] === 'here' : end && form[other] && form[other] !== 'here' && end.name === form[other].name && end.lat === form[other].lat
            setPlanForm(same ? { [picking]: end, [other]: form[picking] } : { [picking]: end })
            setPicking(null)
          }}
        />
      )}
    </div>
  )
}

const CHIPS = ['fastest', 'fewest-transfers', 'least-walking', 'robust', 'walk'] as const

function JourneyCard({ planned, now }: { planned: PlannedJourney; /** set when leaving now: "Leave in 5 min" */ now: number | null }) {
  const t = useT()
  const { journey: j, baseMs } = planned
  const rides = j.legs.filter((l): l is RideLeg => l.kind === 'ride')
  const shown = j.legs.filter((l) => l.kind === 'ride' || l.durationS >= 60 || j.legs.length === 1)
  const inMin = now == null ? null : Math.floor((baseMs + j.departure * 1000 - now) / 60_000)
  const hurry = j.kind === 'hurry' ? hurryLeg(j) : null
  const third = [
    inMin == null ? null : inMin <= 0 ? t('plan.leaveNow') : t('plan.leaveIn', { n: inMin }),
    j.walkS >= 30 && rides.length > 0 ? t('plan.walkMin', { n: Math.max(1, minutes(j.walkS)) }) : null,
  ].filter(Boolean)
  const chips = CHIPS.filter((c) => j.labels.includes(c))
  return (
    <Link to="/plan/journey" onClick={() => selectJourney(planned)} className="block rounded-2xl bg-surface px-gutter py-row active:bg-fill">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[22px] leading-tight font-bold tabular-nums">
          <span className={delayColor(shownDelay(rides[0]))}>{clock(baseMs, j.departure)}</span>
          {' – '}
          <span className={delayColor(shownDelay(rides[rides.length - 1]))}>{clock(baseMs, j.arrival)}</span>
        </p>
        <p className="shrink-0 text-[17px] text-secondary">{durationText(t, j.arrival - j.departure)}</p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-1.5">
        {shown.map((l, i) => (
          <Fragment key={i}>
            {i > 0 && <ChevronIcon className="h-3.5 w-3.5 shrink-0 text-secondary/60" />}
            {l.kind === 'ride' ? (
              <RouteBadge route={rideRoute(l)} />
            ) : (
              <span className="flex items-center text-[15px] text-secondary tabular-nums">
                <WalkIcon className="h-5 w-5" />
                {Math.max(1, minutes(l.durationS))}
              </span>
            )}
          </Fragment>
        ))}
      </div>
      {third.length > 0 && <p className="mt-2 text-[15px] text-secondary">{third.join(' · ')}</p>}
      {chips.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <span key={c} className="rounded-full bg-fill px-2.5 py-0.5 text-[13px] font-medium">
              {t(`plan.label.${c}`)}
            </span>
          ))}
        </div>
      )}
      {hurry && (
        <p className="mt-2 rounded-xl bg-accent/10 px-3 py-2 text-[15px] leading-snug font-medium text-accent">
          {t('plan.hurry.be', { stop: hurry.stop, n: hurry.needMin, kmh: hurry.kmh.toLocaleString(intlLocale()) })}
          {hurry.gainMin != null && `: ${t('plan.hurry.gain', { n: hurry.gainMin })}`}
          {hurry.ifMissed != null && `. ${t('plan.hurry.miss', { time: clock(baseMs, hurry.ifMissed) })}`}
        </p>
      )}
    </Link>
  )
}
