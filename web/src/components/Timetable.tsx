import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { intlLocale, useT } from '@gone/shared/i18n'
import { TIME_ZONE, localParts } from '@gone/shared/time'
import { useNow } from '@gone/shared/useTimetable'
import { hasSnow, SNOW_PATH } from '@gone/shared/snow'
import { lineModifier } from '@gone/shared/timetableModifier'
import { timetableCell, timetableMixed } from '@gone/shared/timetableGrid'
import { dayNoon, localDay, timetableSections, useScheduleTimetable, type TimetableChip, type TimetableSource } from '@gone/shared/schedule/timetable'
import { timetableVariants, variantCss, variantOf } from '@gone/shared/lineVariants'
import { useShownMarks } from '@gone/shared/shownMarks'
import { useTimetableOnScreen } from '../lib/timetableColours'
import { ClockIcon } from './Icons'
import Menu from './Menu'

/** Days offered in the day menu: today and the six after it */
const DAYS = 7

/**
 * Classic hour / minute timetable for one or more lines at a stop, as on iOS (StopTimetable.swift): hours down the side,
 * minutes as chips, past ones dimmed. Scheduled times only, from the offline schedule (the API for stops it doesn't
 * have): no delays, no live marks. The day label picks one of the next 7 days; today starts at the current hour unless
 * "Earlier" is on. With several lines, minutes are coloured per line (and the stop header's badges follow: timetableColours).
 */
export default function Timetable({ lines }: { lines: TimetableSource[] }) {
  const t = useT()
  // Moves once a minute at most matters here: departed times dim
  const now = useNow(30_000)
  const navigate = useNavigate()
  const { shows } = useShownMarks()
  const today = localDay(now)
  /** A later day picked from the day label; null = today */
  const [picked, setPicked] = useState<number | null>(null)
  // A picked day that has arrived (or passed) is today
  const day = picked != null && picked > today ? picked : today
  const [earlier, setEarlier] = useState(false)
  const [fullDay, setFullDay] = useState(false)
  const [note, setNote] = useState(false)
  const { entries, pending, failed, retry, stamp } = useScheduleTimetable(lines, day)

  const routes = useMemo(() => lines.map((l) => l.route), [lines])
  useTimetableOnScreen(routes)
  // Colour only when the lines differ by base number (22 and 22A are one line: plain, the letter alone says the variant)
  const multi = timetableMixed(routes)
  const variants = useMemo(() => timetableVariants(routes), [routes])
  const tint = (shortName: string | null | undefined) => {
    const v = multi ? variantOf(variants, shortName) : undefined
    // Past the palette the colours repeat: bold minutes tell those lines apart
    return v ? { color: variantCss(v), fontWeight: v.cycle > 0 ? 700 : undefined } : undefined
  }
  // Fixed cells so minutes line up in columns from hour to hour: room for the minute and a variant letter
  const cell = timetableCell(lines)

  const sections = useMemo(
    () => timetableSections(entries, { now, day, earlier, fullDay }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stamp, lines, now, day, earlier, fullDay],
  )
  const empty = sections.every((s) => s.hours.length === 0)

  const dayLabel = (d: number) =>
    d === today
      ? t('day.today')
      : d === today + 1
        ? t('day.tomorrow')
        : dayNoon(d).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: TIME_ZONE })
  const pick = (d: number) => {
    if (d === day) return
    setEarlier(false)
    setFullDay(false)
    setPicked(d <= today ? null : d)
  }

  const chip = (e: TimetableChip, hour: string) => {
    const minute = localParts(e.departure).minute
    const mod = lineModifier(e.route.shortName)
    return (
      <button
        key={`${e.route.routeId}-${e.stopId}-${e.tripId}-${+e.departure}`}
        type="button"
        onClick={() => navigate(`/trips/${encodeURIComponent(e.tripId)}?date=${e.serviceDate}&from=${encodeURIComponent(e.stopId)}`)}
        // One line: plain. Several lines: each departure takes its line's colour. Wheelchair accessible: underlined (see the legend)
        className={`rounded-md px-0.5 py-0.5 text-left text-[17px] font-medium whitespace-nowrap tabular-nums active:bg-fill ${e.departure < now ? 'opacity-50' : ''} ${
          e.accessible && shows('lowFloor') ? 'underline underline-offset-2' : ''
        }`}
        style={{ width: cell, ...tint(e.route.shortName) }}
        aria-label={`${e.route.shortName ?? ''} ${hour}:${minute}`}
      >
        {minute}
        {mod && (
          // The snowflake is drawn as small as a modifier letter's capital ("A")
          <span className="ml-px text-[13px] font-semibold">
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
      <div className="rounded-2xl bg-surface">
        {/* Like the departures' time controls: the day on the left, "Earlier" on the right */}
        <div className="flex items-center gap-1.5 border-b border-separator py-0.5 pr-gutter pl-2 text-[13px]">
          <Menu
            label={t('after.day')}
            value={String(day)}
            options={Array.from({ length: DAYS }, (_, i) => ({ value: String(today + i), title: dayLabel(today + i) }))}
            onChange={(v) => pick(Number(v))}
            align="left"
            icon={
              <span className={`flex items-center gap-1 text-[13px] font-medium ${day === today ? '' : 'text-accent'}`}>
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
            <button type="button" aria-pressed={earlier} onClick={() => setEarlier((e) => !e)} className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium ${earlier ? 'bg-accent text-white' : 'bg-fill'}`}>
              {t('after.earlier')}
            </button>
          )}
        </div>
        {note && <p className="border-b border-separator px-gutter py-2.5 text-[13px] text-secondary">{t('timetable.scheduledNote')}</p>}

        <div className="overflow-hidden rounded-b-2xl">
        {pending ? (
          <div className="space-y-3 p-gutter">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="h-9 animate-pulse rounded-lg bg-fill" />
            ))}
          </div>
        ) : failed && entries.length === 0 ? (
          <p className="p-6 text-center text-secondary">
            {t('timetable.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={retry}>
              {t('common.retry')}
            </button>
          </p>
        ) : empty ? (
          <p className="p-6 text-center text-secondary">{t('timetable.noneDay')}</p>
        ) : (
          <ul className="divide-y divide-separator">
            {/* Every day is its own section; the shown day's empty one says so (never a bare "Tomorrow" under "Today") */}
            {sections[0].hours.length === 0 && <li className="px-gutter py-2.5 text-[15px] text-secondary">{day === today ? t('timetable.noneToday') : t('timetable.noneDay')}</li>}
            {sections
              .filter((s) => s.hours.length > 0)
              .flatMap((s) => [
                // The shown day is named by the header; a following one by its own row
                ...(s.day !== day
                  ? [
                      <li key={`day${s.day}`} className="px-gutter py-2.5 text-[15px] font-semibold text-secondary">
                        {dayLabel(s.day)}
                      </li>,
                    ]
                  : []),
                ...s.hours.map(({ hour, chips }) => (
                  <li key={`${s.day}-${hour}`} className="flex">
                    <span className="flex w-10 shrink-0 items-start justify-center bg-fill py-1.5 text-[17px] font-bold tabular-nums">{hour}</span>
                    <div className="grid min-w-0 flex-1 gap-px px-1.5 py-1" style={{ gridTemplateColumns: `repeat(auto-fill, ${cell}px)` }}>
                      {chips.map((e) => chip(e, hour))}
                    </div>
                  </li>
                )),
              ])}
          </ul>
        )}
        {/* A picked day shows whole */}
        {!pending && day === today && (fullDay || sections.some((s) => s.hidden > 0)) && (
          <button type="button" onClick={() => setFullDay((f) => !f)} className="w-full border-t border-separator py-2.5 text-[14px] font-semibold text-accent active:bg-fill">
            {fullDay ? t('timetable.showLess') : t('timetable.fullDay')}
          </button>
        )}
        </div>
      </div>
      {/* What the underline means: only needed when the accessibility mark is shown */}
      {shows('lowFloor') && entries.some((e) => e.accessible) && (
        <p className="flex items-center gap-2 px-1 text-[13px] text-secondary">
          <span className="text-[15px] font-semibold text-label tabular-nums underline underline-offset-2">00</span>
          {t('common.wheelchair')}
        </p>
      )}
    </section>
  )
}
