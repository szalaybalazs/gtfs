import { lazy, Suspense, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { useT } from '@gone/shared/i18n'
import { activeJourney, catchRide, changeJourney, endJourney, useActiveJourney, useEarlier, useRest, type ActiveJourney, type Way } from '@gone/shared/planner/activeJourney'
import { canCatch, canSwap, journeyStep, restFrom, restNow, troubleText, type Trouble } from '@gone/shared/planner/journeyMode'
import { useWalkKmh } from '@gone/shared/planner/places'
import { clock, durationText } from '@gone/shared/planner/text'
import { useLiveJourney, type LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { othersFrom } from '@gone/shared/planner/usePlanner'
import { useNow } from '@gone/shared/useTimetable'
import { ChevronUpIcon } from '../components/Icons'
import JourneySummary from '../components/JourneySummary'
import JourneyTimeline from '../components/JourneyTimeline'
import MiniMap from '../components/MiniMap'
import NavBar from '../components/NavBar'
import SideColumn from '../components/SideColumn'
import { historyIdx } from '../lib/pageTitles'

// MapLibre stays out of the first load
const JourneyMap = lazy(() => import('../components/JourneyMap'))

/** The started journey (T-71), opened from its bar: what is wrong, the map, its legs, the other ways on */
export default function ActiveJourneyPage() {
  const a = useActiveJourney()
  const navigate = useNavigate()
  // Ended (here, or it is over), or opened without one: back where it was opened from
  const none = !a
  useEffect(() => {
    if (!none) return
    if (historyIdx() > 0) navigate(-1)
    else navigate('/', { replace: true })
  }, [none, navigate])
  return a && <Active a={a} />
}

function Active({ a }: { a: ActiveJourney }) {
  const t = useT()
  const live = useLiveJourney(a.planned, useWalkKmh())!
  const now = useNow(10_000).getTime()
  const [swap, setSwap] = useState<number | null>(null)
  const { journey: j, baseMs } = live
  const { trouble } = journeyStep(j, baseMs, now)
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
      <main className="page space-y-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        {swap != null ? (
          <Rest key={swap} a={a} live={live} at={swap} onDone={() => setSwap(null)} />
        ) : (
          <div className="two-col gap-gutter xl:grid-cols-2 xl:gap-section">
            <SideColumn className="space-y-gutter xl:order-2">
            {trouble && <TroubleCard trouble={trouble} canCatch={canCatch(trouble, baseMs, now)} onOthers={() => setSwap(trouble.at)} />}
            {/* isolate: the map's own layers stay under the sticky header */}
            <div className="relative isolate">
              <Suspense fallback={<div className="h-52 rounded-card bg-surface" />}>
                <MiniMap height="h-52 xl:h-[min(36rem,calc(100dvh-9rem))]" preview={<JourneyMap live={live} />} expand={(close) => <JourneyMap live={live} onClose={close} />} />
              </Suspense>
            </div>
            </SideColumn>
            <div className="space-y-gutter">
            <JourneyTimeline live={live} swaps={(at) => canSwap(j, baseMs, at, now)} onSwap={setSwap} />
            <button type="button" onClick={endJourney} className="w-full rounded-card bg-surface px-gutter py-3.5 text-row font-semibold text-late hover:bg-fill/60 active:bg-fill">
              {t('journey.end')}
            </button>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

/** What is wrong with the journey, the other ways on, and "I caught it" when that can be */
export function TroubleCard({ trouble, canCatch, onOthers }: { trouble: Trouble; canCatch: boolean; onOthers: () => void }) {
  const t = useT()
  return (
    <div className="overflow-hidden rounded-card bg-surface">
      <button type="button" onClick={onOthers} className="flex w-full items-center justify-between gap-3 px-gutter list-row text-left active:opacity-60">
        {/* The state as a solid chip, the sentence in the text's own colour: coloured text didn't read (owner, 2026-12-18) */}
        <span className="min-w-0">
          <span className={`inline-block rounded-full px-2 py-px text-note font-semibold ${trouble.kind === 'risky' ? 'bg-[#f59e0b] text-black' : 'bg-[#dc2626] text-white'}`}>{t(`journey.word.${trouble.kind}`)}</span>
          <span className="mt-1.5 block text-body font-medium">{troubleText(t, trouble, true)}</span>
        </span>
        <span className="shrink-0 text-body font-semibold text-accent">{t('journey.others')}</span>
      </button>
      {canCatch && (
        <button type="button" onClick={() => catchRide(trouble.ride)} className="w-full border-t border-separator px-gutter list-row text-body font-semibold text-accent active:opacity-60">
          {t('journey.caught')}
        </button>
      )}
    </div>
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
      className={`block w-full rounded-card bg-surface px-gutter list-row text-left hover:bg-fill/60 active:bg-fill ${on ? 'ring-2 ring-accent' : ''}`}
    >
      <JourneySummary onward planned={rest} now={null} />
    </button>
    )
  }
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h3 className="text-section font-bold">{othersFrom(t, from?.name)}</h3>
        <button type="button" onClick={onDone} className="shrink-0 text-row text-accent active:opacity-60">
          {t('common.cancel')}
        </button>
      </div>
      {status === 'done' && (!asked || earlier?.more) && (
        <button type="button" onClick={() => setPages((n) => n + 1)} className="flex w-full items-center justify-center gap-2 rounded-card bg-surface px-gutter list-row text-body font-semibold text-accent hover:bg-fill/60 active:bg-fill">
          <ChevronUpIcon className="h-4 w-4" />
          {t('journey.earlier')}
        </button>
      )}
      {asked && !earlier && <div className="h-28 animate-pulse rounded-card bg-surface" />}
      {earlier && !earlier.left.length && !earlier.ahead.length && <p className="px-1 text-body text-secondary">{t('journey.noEarlier')}</p>}
      {!!earlier?.left.length && (
        <>
          <div className="px-1 pt-1">
            <h4 className="text-row font-semibold">{t('journey.alreadyLeft')}</h4>
            <p className="text-note text-secondary">{t('journey.alreadyLeftHint')}</p>
          </div>
          {earlier.left.map(way)}
        </>
      )}
      {!!earlier?.ahead.length && (
        <>
          <h4 className="px-1 pt-1 text-row font-semibold">{t('journey.ahead')}</h4>
          {earlier.ahead.map(way)}
        </>
      )}
      {now && (
        <div className="rounded-card bg-surface px-gutter list-row opacity-70">
          <p className="mb-1 text-note font-semibold text-secondary">{t('journey.planNow')}</p>
          <JourneySummary onward struck={gone} planned={{ baseMs: a.planned.baseMs, journey: now }} now={null} />
        </div>
      )}
      {asked && earlier && !!list.length && <h4 className="px-1 pt-1 text-row font-semibold">{t('journey.later')}</h4>}
      {status === 'loading' && [0, 1].map((i) => <div key={i} className="h-28 animate-pulse rounded-card bg-surface" />)}
      {status === 'done' && !list.length && <p className="rounded-card bg-surface p-gutter text-secondary">{t('journey.noOthers')}</p>}
      {list.map(way)}
      <div className="sticky bottom-0 pt-2">
        <button
          type="button"
          disabled={!picked}
          onClick={() => {
            if (picked && activeJourney() === a) changeJourney(picked.whole)
            onDone()
          }}
          className="w-full rounded-card bg-accent py-3.5 text-row font-semibold text-white shadow-lg active:opacity-80 disabled:hidden"
        >
          {t('common.ok')}
        </button>
      </div>
    </div>
  )
}
