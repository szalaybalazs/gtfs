import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useT } from '@gone/shared/i18n'
import { localParts } from '@gone/shared/time'
import { hasSnow, SNOW_PATH } from '@gone/shared/snow'
import { lineModifier } from '@gone/shared/timetableModifier'
import type { TimetableChip, TimetableSource } from '@gone/shared/schedule/timetable'
import { variantCss } from '@gone/shared/lineVariants'
import { timetableChipKey, useTimetableView } from '@gone/shared/timetableView'
import { ClockIcon } from './Icons'
import Menu from './Menu'

/**
 * Classic hour / minute timetable for one or more lines at a stop, as on iOS (StopTimetable.swift): hours down the side,
 * minutes as chips, past ones dimmed. Scheduled times only, from the offline schedule (the API for stops it doesn't
 * have): no delays, no live marks. The day label picks one of the next 7 days; today starts at the current hour unless
 * "Earlier" is on. With several lines, minutes are coloured per line (and the stop header's badges follow: shared timetableView.ts).
 */
export default function Timetable({ lines }: { lines: TimetableSource[] }) {
  const t = useT()
  const navigate = useNavigate()
  // Which day, "Earlier", "Full day", the entries by day and hour, and each line's colour: shared timetableView.ts
  const { now, today, day, dayLabel, days, pick, earlier, toggleEarlier, fullDay, toggleFullDay, canShowFullDay, entries, pending, failed, retry, sections, empty, cell, variant, underline, legend } = useTimetableView(lines)
  const [note, setNote] = useState(false)
  const tint = (shortName: string | null | undefined) => {
    const v = variant(shortName)
    // Past the palette the colours repeat: bold minutes tell those lines apart
    return v ? { color: variantCss(v), fontWeight: v.cycle > 0 ? 700 : undefined } : undefined
  }

  const chip = (e: TimetableChip, hour: string) => {
    const minute = localParts(e.departure).minute
    const mod = lineModifier(e.route.shortName)
    return (
      <button
        key={timetableChipKey(e)}
        type="button"
        onClick={() => navigate(`/trips/${encodeURIComponent(e.tripId)}?date=${e.serviceDate}&from=${encodeURIComponent(e.stopId)}`)}
        // One line: plain. Several lines: each departure takes its line's colour. Wheelchair accessible: underlined (see the legend)
        className={`rounded-small px-0.5 py-0.5 text-left text-row font-medium whitespace-nowrap tabular-nums hover:bg-fill/60 active:bg-fill ${e.departure < now ? 'opacity-50' : ''} ${
          e.accessible && underline ? 'underline underline-offset-2' : ''
        }`}
        style={{ width: cell, ...tint(e.route.shortName) }}
        aria-label={`${e.route.shortName ?? ''} ${hour}:${minute}`}
      >
        {minute}
        {mod && (
          // The snowflake is drawn as small as a modifier letter's capital ("A")
          <span className="ml-px text-note font-semibold">
            {hasSnow(mod) ? (
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="inline h-[0.72em] w-[0.72em] align-baseline">
                <path d={SNOW_PATH} />
              </svg>
            ) : (
              mod
            )}
          </span>
        )}
      </button>
    )
  }

  return (
    <section className="space-y-2">
      {/* The day menu hangs out of the card, so only the part under the header clips to the rounded corners */}
      <div className="rounded-card bg-surface">
        {/* Like the departures' time controls: the day on the left, "Earlier" on the right */}
        <div className="flex items-center gap-1.5 border-b border-separator py-0.5 pr-gutter pl-2 text-note">
          <Menu
            label={t('after.day')}
            value={String(day)}
            options={days}
            onChange={(v) => pick(Number(v))}
            align="left"
            icon={
              <span className={`flex items-center gap-1 text-note font-medium ${day === today ? '' : 'text-accent'}`}>
                <ClockIcon className="h-4 w-4 shrink-0" />
                {dayLabel(day)}
              </span>
            }
          />
          <button type="button" onClick={() => setNote((n) => !n)} aria-expanded={note} aria-label={t('timetable.about')} title={t('timetable.about')} className="rounded-full p-1 text-secondary active:opacity-50">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v5M12 7.8v.1" />
            </svg>
          </button>
          <span className="ml-auto" />
          {day === today && (
            // A toggle (earlier hours of today stay shown), so it looks like the departures' Arrivals
            <button type="button" aria-pressed={earlier} onClick={toggleEarlier} className={`rounded-full px-2.5 py-0.5 text-note font-medium ${earlier ? 'bg-accent text-white' : 'bg-fill'}`}>
              {t('after.earlier')}
            </button>
          )}
        </div>
        {note && <p className="border-b border-separator px-gutter py-2.5 text-note text-secondary">{t('timetable.scheduledNote')}</p>}

        <div className="overflow-hidden rounded-b-card">
        {pending ? (
          <div className="space-y-3 p-gutter">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="h-9 animate-pulse rounded-control bg-fill" />
            ))}
          </div>
        ) : failed && entries.length === 0 ? (
          <p className="p-5 text-center text-secondary">
            {t('timetable.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={retry}>
              {t('common.retry')}
            </button>
          </p>
        ) : empty ? (
          <p className="p-5 text-center text-secondary">{t('timetable.noneDay')}</p>
        ) : (
          <ul className="divide-y divide-separator">
            {/* Every day is its own section; the shown day's empty one says so (never a bare "Tomorrow" under "Today") */}
            {sections[0].hours.length === 0 && <li className="px-gutter py-2.5 text-body text-secondary">{day === today ? t('timetable.noneToday') : t('timetable.noneDay')}</li>}
            {sections
              .filter((s) => s.hours.length > 0)
              .flatMap((s) => [
                // The shown day is named by the header; a following one by its own row
                ...(s.day !== day
                  ? [
                      <li key={`day${s.day}`} className="px-gutter py-2.5 text-body font-semibold text-secondary">
                        {dayLabel(s.day)}
                      </li>,
                    ]
                  : []),
                ...s.hours.map(({ hour, chips }) => (
                  <li key={`${s.day}-${hour}`} className="flex">
                    <span className="flex w-10 shrink-0 items-start justify-center bg-fill py-1.5 text-row font-bold tabular-nums">{hour}</span>
                    <div className="grid min-w-0 flex-1 gap-px px-1.5 py-1" style={{ gridTemplateColumns: `repeat(auto-fill, ${cell}px)` }}>
                      {chips.map((e) => chip(e, hour))}
                    </div>
                  </li>
                )),
              ])}
          </ul>
        )}
        {/* A picked day shows whole */}
        {canShowFullDay && (
          <button type="button" onClick={toggleFullDay} className="w-full border-t border-separator py-2.5 text-body font-semibold text-accent hover:bg-fill/60 active:bg-fill">
            {fullDay ? t('timetable.showLess') : t('timetable.fullDay')}
          </button>
        )}
        </div>
      </div>
      {/* What the underline means: only needed when the accessibility mark is shown */}
      {legend && (
        <p className="flex items-center gap-2 px-1 text-note text-secondary">
          <span className="text-body font-semibold text-label tabular-nums underline underline-offset-2">00</span>
          {t('common.wheelchair')}
        </p>
      )}
    </section>
  )
}
