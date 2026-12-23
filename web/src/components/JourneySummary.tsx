import { Fragment } from 'react'
import { useT } from '@gone/shared/i18n'
import type { RideLeg } from '@gone/shared/planner/plan'
import { journeyWarning, minutes, plannedTime, rideRoute, rideStatus, stopPhrase, type PlannedJourney } from '@gone/shared/planner/usePlanner'
import { journeyTags } from '@gone/shared/planner/tags'
import { statusColor } from '@gone/shared/realtimeStatus'
import { clock, durationText } from '@gone/shared/planner/text'
import HurryNow from './HurryNow'
import { ChevronIcon, LiveIcon, WalkIcon } from './Icons'
import RouteBadge from './RouteBadge'

/** A journey in a few lines: its lines in order, the first departure, when to leave and the one warning (the plan's cards, the map's card). */
export default function JourneySummary({ planned, now, bare, onward, struck }: { /** the plan it replaces, above the other ways: its times crossed out */ struck?: boolean; planned: Pick<PlannedJourney, 'journey' | 'baseMs'>; /** set when leaving now: "Leave in 5 min" */ now: number | null; /** In the map's card (the chosen journey): room for its close button */ bare?: boolean; /** Another way on in a started journey: no hurry notice */ onward?: boolean }) {
  const t = useT()
  const chosen = !!bare
  const { journey: j, baseMs } = planned
  const first = j.legs.find((l): l is RideLeg => l.kind === 'ride')
  const shown = j.legs.filter((l) => l.kind === 'ride' || l.durationS >= 120 || l.role === 'direct')
  const inMin = now == null ? null : Math.floor((baseMs + j.departure * 1000 - now) / 60_000)
  const warning = journeyWarning(j)
  const third = [
    inMin == null ? null : inMin <= 0 ? t('plan.leaveNow') : t('plan.leaveIn', { n: inMin }),
    // The whole journey's walking, to compare options by; not on the chosen one, where it read as one walk
    !chosen && j.walkS >= 30 && j.rides > 0 ? t('plan.walkMin', { n: Math.max(1, minutes(j.walkS)) }) : null,
  ].filter(Boolean)
  const tags = journeyTags(j)
  const before = first && plannedTime(first, 'dep')
  return (
    <>
      <div className={`flex items-baseline justify-between gap-3 ${bare ? 'pr-10' : ''}`}>
        <p className={`text-[22px] leading-tight font-bold tabular-nums ${struck ? 'text-secondary line-through' : ''}`}>
          {clock(baseMs, j.departure)} – {clock(baseMs, j.arrival)}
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
      {first && (
        <p className="mt-2 flex items-baseline gap-2 text-[15px]">
          <span className={`flex items-center gap-1 font-semibold tabular-nums ${statusColor[rideStatus(first)]}`}>
            {clock(baseMs, first.dep)}
            {first.live && <LiveIcon className="h-3 w-3" aria-label={t('plan.liveTimes')} />}
          </span>
          {before != null && <s className="text-[13px] text-secondary tabular-nums">{clock(baseMs, before)}</s>}
          <span className="min-w-0 truncate text-secondary">{first.from.name}</span>
        </p>
      )}
      {(third.length > 0 || tags.length > 0) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="mr-auto text-[15px] text-secondary">{third.join(' · ')}</span>
          {tags.map((tag) => (
            <span key={tag} className="rounded-full bg-accent/10 px-2.5 py-0.5 text-[13px] font-medium text-accent">
              {t(tag)}
            </span>
          ))}
        </div>
      )}
      {!onward && (warning?.kind === 'hurry' || warning?.kind === 'missed') && (
        <div className="mt-2 empty:hidden">
          <HurryNow planned={planned} />
        </div>
      )}
      {warning?.kind === 'risky' && <p className="mt-2 text-[15px] font-medium text-[#c2410c] dark:text-[#fb923c]">{t('plan.riskyAt', { stop: stopPhrase(t.locale, warning.stop, 'at') })}</p>}
    </>
  )
}
