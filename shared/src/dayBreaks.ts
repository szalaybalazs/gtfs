import { dayNumber, localDate } from './schedule/engine'

/**
 * "Tomorrow" banners in departure lists: the next departure can be the next morning's (the last train has gone, a bus that
 * runs twice a day), and a bare "05:12" doesn't say so. Mirrored by iOS (Models/DayBreaks.swift).
 */
export type DayBreak = { kind: 'today' | 'tomorrow' | 'date'; date: Date }

/** Trips after midnight still belong to the evening before */
const DAY_STARTS_MS = 3 * 3_600_000
/** A line running through the night (night buses) has no break */
const MIN_GAP_MS = 90 * 60_000

const serviceDay = (t: number) => dayNumber(localDate(t - DAY_STARTS_MS))

/** The banner before a departure at `at`, when the one before it (or now, for the first) was at `before`; null: none */
export function dayBreak(before: Date, at: Date, now: Date): DayBreak | null {
  if (at.getTime() - before.getTime() < MIN_GAP_MS || serviceDay(at.getTime()) <= serviceDay(before.getTime())) return null
  const days = dayNumber(localDate(at.getTime())) - dayNumber(localDate(now.getTime()))
  return { kind: days <= 0 ? 'today' : days === 1 ? 'tomorrow' : 'date', date: at }
}

/** The banner to put before each row of a list in time order (`from`: now, or the chosen time) */
export const dayBreaks = (times: Date[], from: Date, now: Date) => times.map((t, i) => dayBreak(i ? times[i - 1] : from, t, now))

/** What a banner says: "Tomorrow", "Today" (asked after midnight), or the weekday and date */
export const dayBreakTitle = (b: DayBreak, t: (key: 'day.today' | 'day.tomorrow') => string, locale: string) =>
  b.kind === 'date' ? b.date.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'Europe/Budapest' }) : t(b.kind === 'today' ? 'day.today' : 'day.tomorrow')
