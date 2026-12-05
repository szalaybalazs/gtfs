import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useNavigate } from 'react-router'
import { gql, TIMETABLE_QUERY, type Timetable as TimetableData } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { localParts } from '@gone/shared/time'
import { REFRESH_MS, useNow } from '@gone/shared/useTimetable'
import { hasSnow, SNOW_PATH } from '@gone/shared/snow'
import { lineModifier } from '@gone/shared/timetableModifier'
import { mergeTimetables, timeliness as tone, timetableCell, timetableDays, timetableLive, timetableMixed, type TimetableLine } from '@gone/shared/timetableGrid'
import type { TimetableEntry } from '@gone/shared/api'
import { timetableVariants, variantCss, variantOf } from '@gone/shared/lineVariants'
import { LiveIcon } from './Icons'

/** Live mark colour by timeliness: late red, early purple, on time green (the app's status colours). */
const TONE_CLASS = { late: 'text-late', early: 'text-early', live: 'text-live' } as const
const timeliness = (e: TimetableEntry) => TONE_CLASS[tone(e)]

/**
 * Classic hour/minute timetable for one or more lines at a stop, grouped by
 * day. With several lines, minutes are coloured per line (stable colours).
 */
export default function Timetable({ lines }: { lines: TimetableLine[] }) {
  const t = useT()
  const now = useNow(REFRESH_MS)
  const navigate = useNavigate()
  const queries = useQueries({
    queries: lines.map((line) => ({
      queryKey: ['timetable', line.route.routeId, line.stopId],
      queryFn: () => gql<TimetableData>(TIMETABLE_QUERY, { routeId: line.route.routeId, stopId: line.stopId }),
      refetchInterval: REFRESH_MS,
    })),
  })
  const pending = queries.some((q) => q.isPending)
  const failed = queries.length > 0 && queries.every((q) => q.isError)

  const entries = useMemo(
    () => mergeTimetables(lines, queries.map((q) => q.data)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queries.map((q) => q.dataUpdatedAt).join(), lines],
  )

  // Colour only when the lines differ by base number (22 and 22A are one line: plain, the letter alone says the variant)
  const multi = timetableMixed(lines.map((l) => l.route))
  // Each line a shade of its own colour (lines of one colour told apart by lightness); same values as iOS
  const variants = useMemo(() => timetableVariants(lines.map((l) => l.route)), [lines])
  const tint = (shortName: string | null | undefined) => {
    const v = multi ? variantOf(variants, shortName) : undefined
    // Past the variants of one colour they repeat: bold minutes tell those lines apart
    return v ? { color: variantCss(v), fontWeight: v.cycle > 0 ? 700 : undefined } : undefined
  }
  // Fixed cells so minutes line up in columns from hour to hour: room for the minute, a variant letter and the live mark
  const cell = timetableCell(lines)

  const days = useMemo(
    () => timetableDays(entries, now).map((d) => ({ ...d, label: d.isToday ? t('day.today') : t('day.tomorrow') })),
    [entries, now, t],
  )

  return (
    <section className="space-y-4">
      {pending ? (
        <div className="h-40 animate-pulse rounded-2xl bg-surface" />
      ) : failed ? (
        <p className="rounded-2xl bg-surface p-6 text-center text-secondary">
          {t('timetable.loadError')}{' '}
          <button type="button" className="font-medium text-accent" onClick={() => queries.forEach((q) => q.refetch())}>
            {t('common.retry')}
          </button>
        </p>
      ) : days.length === 0 ? (
        <p className="rounded-2xl bg-surface p-6 text-center text-secondary">{t('timetable.none')}</p>
      ) : (
        days.map(({ day, label, hours }) => (
          <div key={day}>
            <h3 className="px-1 pb-heading text-xl font-bold">{label}</h3>
            <ul className="divide-y divide-separator overflow-hidden rounded-2xl bg-surface">
              {hours.length === 0 && <li className="px-4 py-3 text-secondary">{t('timetable.noneToday')}</li>}
              {hours.map(([hour, list]) => (
                <li key={hour} className="flex">
                  <span className="flex w-10 shrink-0 items-start justify-center bg-fill py-1.5 text-[17px] font-bold tabular-nums">
                    {hour}
                  </span>
                  <div className="grid min-w-0 flex-1 gap-px px-1.5 py-1" style={{ gridTemplateColumns: `repeat(auto-fill, ${cell}px)` }}>
                    {list.map((e) => {
                      const minute = localParts(new Date(e.departure)).minute
                      return (
                        <button
                          key={`${e.tripId}-${e.departure}`}
                          type="button"
                          onClick={() =>
                            navigate(
                              `/trips/${encodeURIComponent(e.tripId)}?date=${e.serviceDate ?? ''}&from=${encodeURIComponent(e.stopId)}`,
                            )
                          }
                          // Realtime blue, scheduled plain; with several lines, the line's colour underlines it
                          className={`rounded-md px-0.5 py-0.5 text-left text-[17px] font-medium whitespace-nowrap tabular-nums active:bg-fill ${e.isPast ? 'opacity-50' : ''}`}
                          // One line: plain. Several lines: each departure takes its line's colour. The live icon marks realtime.
                          style={{ width: cell, ...tint(e.route.shortName) }}
                          aria-label={`${e.route.shortName ?? ''} ${hour}:${minute}`}
                        >
                          {minute}
                          {(() => {
                            const mod = lineModifier(e.route.shortName)
                            const live = timetableLive(e)
                            if (mod)
                              return (
                                <span
                                  className="relative ml-px text-[13px] font-semibold"
                                  style={tint(e.route.shortName)}
                                >
                                  {hasSnow(mod) ? <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="inline h-[0.72em] w-[0.72em] align-baseline"><path d={SNOW_PATH} /></svg> : mod}
                                  {live && (
                                    <LiveIcon
                                      aria-label="live"
                                      className={`absolute -right-1.5 -top-2 h-2 w-2 ${timeliness(e)}`}
                                    />
                                  )}
                                </span>
                              )
                            return live ? (
                              <sup className={`ml-px inline-flex ${timeliness(e)}`} aria-label="live">
                                <LiveIcon className="h-2 w-2" />
                              </sup>
                            ) : null
                          })()}
                        </button>
                      )
                    })}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  )
}
