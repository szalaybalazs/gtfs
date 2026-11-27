import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useNavigate } from 'react-router'
import { gql, TIMETABLE_QUERY, type RouteRef, type Timetable as TimetableData, type TimetableEntry } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { localParts } from '@gone/shared/time'
import { REFRESH_MS, useNow } from '@gone/shared/useTimetable'
import { hasSnow, SNOW_PATH } from '@gone/shared/snow'
import { lineBase, lineModifier } from '@gone/shared/timetableModifier'
import { timetableVariants, variantCss, variantOf } from '@gone/shared/lineVariants'
import { LiveIcon } from './Icons'

/** Live mark colour by timeliness: late red, early purple, on time green (the app's status colours). */
function timeliness(e: TimetableEntry): string {
  const d = e.departureDelay ?? e.arrivalDelay ?? 0
  return d >= 60 ? 'text-late' : d <= -60 ? 'text-early' : 'text-live'
}

/** Show tomorrow as well when fewer than this many departures are left today. */
const FEW_LEFT_TODAY = 8

type Line = { route: RouteRef; stopId: string }
type Entry = TimetableEntry & { route: RouteRef; stopId: string }

/**
 * Classic hour/minute timetable for one or more lines at a stop, grouped by
 * day. With several lines, minutes are coloured per line (stable colours).
 */
export default function Timetable({ lines }: { lines: Line[] }) {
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

  const entries = useMemo(() => {
    const all: Entry[] = []
    queries.forEach((q, i) => {
      for (const e of q.data?.timetable ?? []) all.push({ ...e, route: lines[i].route, stopId: lines[i].stopId })
    })
    return all.sort((a, b) => a.departure.localeCompare(b.departure))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queries.map((q) => q.dataUpdatedAt).join(), lines])

  // Colour only when the lines differ by base number (22 and 22A are one line: plain, the letter alone says the variant)
  const multi = new Set(lines.map((l) => lineBase(l.route.shortName))).size > 1
  // Each line a shade of its own colour (lines of one colour told apart by lightness); same values as iOS
  const variants = useMemo(() => timetableVariants(lines.map((l) => l.route)), [lines])
  const tint = (shortName: string | null | undefined) => {
    const v = multi ? variantOf(variants, shortName) : undefined
    // Past the variants of one colour they repeat: bold minutes tell those lines apart
    return v ? { color: variantCss(v), fontWeight: v.cycle > 0 ? 700 : undefined } : undefined
  }
  // Fixed cells so minutes line up in columns from hour to hour: room for the minute, a variant letter and the live mark
  const hasLetter = lines.some((l) => lineModifier(l.route.shortName))
  const cell = hasLetter ? 42 : 34

  const days = useMemo(() => {
    const today = localParts(now).date
    const upcoming = entries.filter((e) => new Date(e.departure).getTime() >= now.getTime() - 60_000)
    const byDay = new Map<string, Entry[]>()
    for (const e of upcoming) {
      const day = localParts(new Date(e.departure)).date
      byDay.set(day, [...(byDay.get(day) ?? []), e])
    }
    const keys = [...byDay.keys()].sort()
    const todayCount = byDay.get(today)?.length ?? 0
    const shown = todayCount >= FEW_LEFT_TODAY ? keys.filter((k) => k === today) : keys.slice(0, todayCount ? 2 : 1)
    return shown.map((day) => {
      const hours = new Map<string, Entry[]>()
      for (const e of byDay.get(day)!) {
        const h = localParts(new Date(e.departure)).hour
        hours.set(h, [...(hours.get(h) ?? []), e])
      }
      return { day, label: day === today ? t('day.today') : t('day.tomorrow'), hours: [...hours.entries()] }
    })
  }, [entries, now, t])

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
                          className={`rounded-md px-0.5 py-0.5 text-left text-[17px] whitespace-nowrap tabular-nums active:bg-fill ${e.isPast ? 'opacity-50' : ''}`}
                          // One line: plain. Several lines: each departure takes its line's colour. The live icon marks realtime.
                          style={{ width: cell, ...tint(e.route.shortName) }}
                          aria-label={`${e.route.shortName ?? ''} ${hour}:${minute}`}
                        >
                          {minute}
                          {(() => {
                            const mod = lineModifier(e.route.shortName)
                            const live = e.departureDelay != null || e.arrivalDelay != null
                            if (mod)
                              return (
                                <span
                                  className="relative ml-px text-[13px] font-semibold"
                                  style={tint(e.route.shortName)}
                                >
                                  {hasSnow(mod) ? <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="inline h-3 w-3"><path d={SNOW_PATH} /></svg> : mod}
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
