import { restFrom, restNow } from '@gone/shared/planner/journeyMode'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '@gone/shared/i18n'
import { activeJourney, catchRide, changeJourney, endJourney, keepProgress, openJourneySheet, OVER_MS, useActiveJourney, useEarlier, useJourneySheet, useRest, type ActiveJourney, type Way } from '@gone/shared/planner/activeJourney'
import { canCatch, canSwap, journeyStep, stepText, troubleText, type Trouble } from '@gone/shared/planner/journeyMode'
import { useWalkKmh } from '@gone/shared/planner/places'
import { clock, durationText } from '@gone/shared/planner/text'
import { useLiveJourney, type LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { othersFrom, rideRoute } from '@gone/shared/planner/usePlanner'
import { useNow } from '@gone/shared/useTimetable'
import { useDragDown } from '../lib/useDragDown'
import { useSheetHistory } from '../lib/useSheetHistory'
import { ChevronUpIcon, WalkIcon } from './Icons'
import JourneySummary from './JourneySummary'
import JourneyTimeline from './JourneyTimeline'
import MiniMap from './MiniMap'
import RouteBadge from './RouteBadge'

// MapLibre stays out of the first load
const JourneyMap = lazy(() => import('./JourneyMap'))

/** Journey mode (T-71): the started journey in a bar above the tabs, on every page; it opens into the whole journey */
export default function JourneyBar() {
  const a = useActiveJourney()
  // Here, not in the sheet: its history entry has to go also when the journey ends
  useSheetHistory(true, useJourneySheet(), () => openJourneySheet(false), 'journey')
  return a && <Bar a={a} />
}

function Bar({ a }: { a: ActiveJourney }) {
  const t = useT()
  const live = useLiveJourney(a.planned, useWalkKmh())!
  const now = useNow(10_000).getTime()
  const open = useJourneySheet()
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
  return (
    <>
      <button type="button" onClick={() => openJourneySheet(true)} aria-label={`${t('journey.title')}: ${title}, ${detail}`} className="journey-bar flex h-[3.75rem] w-full items-center border-t border-separator bg-canvas/85 backdrop-blur-xl active:opacity-60">
        <span className="mx-auto flex w-full max-w-2xl items-center gap-3 px-gutter text-left">
          <span className="flex min-w-10 shrink-0 justify-center">{ride ? <RouteBadge route={rideRoute(ride)} /> : <WalkIcon className="h-6 w-6 text-accent" />}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] leading-tight font-semibold tabular-nums">{title}</span>
            <span className={`block truncate text-[13px] leading-tight ${!tone ? 'text-secondary' : tone === 'risky' ? 'font-medium text-[#c2410c] dark:text-[#fb923c]' : 'font-medium text-late'}`}>{detail}</span>
          </span>
          <ChevronUpIcon className="h-4 w-4 shrink-0 text-secondary" />
        </span>
      </button>
      {open && <Sheet a={a} live={live} now={now} />}
    </>
  )
}

async function notify(title: string, body: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  const options = { body, tag: 'journey', icon: '/icon-192.png' }
  const worker = await navigator.serviceWorker?.getRegistration().catch(() => undefined)
  if (worker) await worker.showNotification(title, options).catch(() => {})
  else new Notification(title, options)
}

/** What is wrong with the journey, the other ways on, and "I caught it" when that can be */
export function TroubleCard({ trouble, canCatch, onOthers }: { trouble: Trouble; canCatch: boolean; onOthers: () => void }) {
  const t = useT()
  return (
    <div className="overflow-hidden rounded-2xl bg-surface">
      <button type="button" onClick={onOthers} className="flex w-full items-center justify-between gap-3 px-gutter py-row text-left active:opacity-60">
        {/* The state as a solid chip, the sentence in the text's own colour: coloured text didn't read (owner, 2026-12-18) */}
        <span className="min-w-0">
          <span className={`inline-block rounded-full px-2 py-px text-[12px] font-semibold ${trouble.kind === 'risky' ? 'bg-[#f59e0b] text-black' : 'bg-[#dc2626] text-white'}`}>{t(`journey.word.${trouble.kind}`)}</span>
          <span className="mt-1.5 block text-[15px] font-medium">{troubleText(t, trouble, true)}</span>
        </span>
        <span className="shrink-0 text-[15px] font-semibold text-accent">{t('journey.others')}</span>
      </button>
      {canCatch && (
        <button type="button" onClick={() => catchRide(trouble.ride)} className="w-full border-t border-separator px-gutter py-row text-[15px] font-semibold text-accent active:opacity-60">
          {t('journey.caught')}
        </button>
      )}
    </div>
  )
}

function Sheet({ a, live, now }: { a: ActiveJourney; live: LiveJourney; now: number }) {
  const t = useT()
  const close = () => openJourneySheet(false)
  const { ref, style } = useDragDown(close)
  const [swap, setSwap] = useState<number | null>(null)
  const { journey: j, baseMs } = live
  const { trouble } = journeyStep(j, baseMs, now)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return createPortal(
    <div className="fixed inset-0 left-[var(--sidebar)] z-[1100] bg-black/30" onClick={(e) => e.target === e.currentTarget && close()}>
      <div ref={ref} style={style} role="dialog" aria-label={t('journey.title')} className="journey-sheet absolute inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] bottom-0 mx-auto flex max-w-2xl flex-col rounded-t-3xl bg-canvas">
        <div data-handle className="relative shrink-0 touch-none px-gutter pt-5 pb-3 select-none">
          <span aria-hidden className="absolute top-2 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-secondary/30" />
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[22px] leading-tight font-bold tabular-nums">
              {clock(baseMs, j.departure)} – {clock(baseMs, j.arrival)} <span className="ml-1 text-[17px] font-normal text-secondary">{durationText(t, j.arrival - j.departure)}</span>
            </h2>
          </div>
        </div>
        <div data-scroll className="min-h-0 flex-1 space-y-gutter overflow-y-auto overscroll-contain px-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
          {swap != null ? (
            <Rest key={swap} a={a} live={live} at={swap} onDone={() => setSwap(null)} />
          ) : (
            <>
              {trouble && <TroubleCard trouble={trouble} canCatch={canCatch(trouble, baseMs, now)} onOthers={() => setSwap(trouble.at)} />}
              <div className="relative isolate">
                <Suspense fallback={<div className="h-[220px] rounded-2xl bg-surface" />}>
                  <MiniMap height={220} preview={<JourneyMap live={live} />} expand={(shut) => <JourneyMap live={live} onClose={shut} />} />
                </Suspense>
              </div>
              <JourneyTimeline live={live} swaps={(at) => canSwap(j, baseMs, at, now)} onSwap={setSwap} />
              <button type="button" onClick={endJourney} className="w-full rounded-2xl bg-surface px-gutter py-3.5 text-[17px] font-semibold text-late active:bg-fill">
                {t('journey.end')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The other ways on from a change: picking one puts it in the place of the rest of the journey */
function Rest({ a, live, at, onDone }: { a: ActiveJourney; live: LiveJourney; at: number; onDone: () => void }) {
  const t = useT()
  const { status, list } = useRest(a, live.journey, at)
  const from = live.journey.legs[at]?.from
  /** How many times "Earlier departures" was asked for */
  const [pages, setPages] = useState(0)
  const asked = pages > 0
  const earlier = useEarlier(a, live.journey, at, list, pages)
  // What it does now, to compare arrivals with; crossed out once that vehicle can't be caught
  const now = restNow(live.journey, at)
  const gone = restFrom(live.journey, a.planned.baseMs, at, Date.now()).gone
  /** Tapped: nothing changes before OK (owner, 2026-12-23) */
  const [picked, setPicked] = useState<Way | null>(null)
  const way = (w: Way) => {
    const { rest } = w, on = picked?.rest.key === rest.key && picked.rest.baseMs === rest.baseMs
    return (
    <button
      key={`${rest.baseMs}|${rest.key}`}
      type="button"
      onClick={() => setPicked(on ? null : w)}
      aria-pressed={on}
      className={`block w-full rounded-2xl bg-surface px-gutter py-row text-left active:bg-fill ${on ? 'ring-2 ring-accent' : ''}`}
    >
      <JourneySummary onward planned={rest} now={null} />
    </button>
    )
  }
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h3 className="text-xl font-bold">{othersFrom(t, from?.name)}</h3>
        <button type="button" onClick={onDone} className="shrink-0 text-[17px] text-accent active:opacity-60">
          {t('common.cancel')}
        </button>
      </div>
      {status === 'done' && (!asked || earlier?.more) && (
        <button type="button" onClick={() => setPages((n) => n + 1)} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-surface px-gutter py-row text-[15px] font-semibold text-accent active:bg-fill">
          <ChevronUpIcon className="h-4 w-4" />
          {t('journey.earlier')}
        </button>
      )}
      {asked && !earlier && <div className="h-28 animate-pulse rounded-2xl bg-surface" />}
      {earlier && !earlier.left.length && !earlier.ahead.length && <p className="px-1 text-[15px] text-secondary">{t('journey.noEarlier')}</p>}
      {!!earlier?.left.length && (
        <>
          <div className="px-1 pt-1">
            <h4 className="text-[17px] font-semibold">{t('journey.alreadyLeft')}</h4>
            <p className="text-[13px] text-secondary">{t('journey.alreadyLeftHint')}</p>
          </div>
          {earlier.left.map(way)}
        </>
      )}
      {!!earlier?.ahead.length && (
        <>
          <h4 className="px-1 pt-1 text-[17px] font-semibold">{t('journey.ahead')}</h4>
          {earlier.ahead.map(way)}
        </>
      )}
      {now && (
        <div className="rounded-2xl bg-surface px-gutter py-row opacity-70">
          <p className="mb-1 text-[13px] font-semibold text-secondary">{t('journey.planNow')}</p>
          <JourneySummary onward struck={gone} planned={{ baseMs: a.planned.baseMs, journey: now }} now={null} />
        </div>
      )}
      {asked && earlier && !!list.length && <h4 className="px-1 pt-1 text-[17px] font-semibold">{t('journey.later')}</h4>}
      {status === 'loading' && [0, 1].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-surface" />)}
      {status === 'done' && !list.length && <p className="rounded-2xl bg-surface p-gutter text-secondary">{t('journey.noOthers')}</p>}
      {list.map(way)}
      <div className="sticky bottom-0 pt-2">
        <button
          type="button"
          disabled={!picked}
          onClick={() => {
            if (picked && activeJourney() === a) changeJourney(picked.whole)
            onDone()
          }}
          className="w-full rounded-2xl bg-accent py-3.5 text-[17px] font-semibold text-white shadow-lg active:opacity-80 disabled:hidden"
        >
          {t('common.ok')}
        </button>
      </div>
    </div>
  )
}
