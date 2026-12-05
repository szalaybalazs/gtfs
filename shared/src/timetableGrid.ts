import type { RouteRef, Timetable, TimetableEntry } from './api'
import { localParts } from './time'
import { lineBase, lineModifier } from './timetableModifier'

/** Show tomorrow as well when fewer than this many departures are left today. */
export const FEW_LEFT_TODAY = 8

export type TimetableLine = { route: RouteRef; stopId: string }
export type TimetableGridEntry = TimetableEntry & { route: RouteRef; stopId: string }
export type TimetableDay = { day: string; isToday: boolean; hours: [string, TimetableGridEntry[]][] }

/** Every line's entries in one list, by departure time (`data[i]` belongs to `lines[i]`). */
export function mergeTimetables(lines: TimetableLine[], data: (Timetable | undefined)[]): TimetableGridEntry[] {
  const all: TimetableGridEntry[] = []
  data.forEach((d, i) => {
    for (const e of d?.timetable ?? []) all.push({ ...e, route: lines[i].route, stopId: lines[i].stopId })
  })
  return all.sort((a, b) => a.departure.localeCompare(b.departure))
}

/**
 * What's still to come (from a minute ago), by Budapest day and hour: today only when enough is left, otherwise today
 * and tomorrow (or just the next day with service).
 */
export function timetableDays(entries: TimetableGridEntry[], now: Date): TimetableDay[] {
  const today = localParts(now).date
  const upcoming = entries.filter((e) => new Date(e.departure).getTime() >= now.getTime() - 60_000)
  const byDay = new Map<string, TimetableGridEntry[]>()
  for (const e of upcoming) {
    const day = localParts(new Date(e.departure)).date
    byDay.set(day, [...(byDay.get(day) ?? []), e])
  }
  const keys = [...byDay.keys()].sort()
  const todayCount = byDay.get(today)?.length ?? 0
  const shown = todayCount >= FEW_LEFT_TODAY ? keys.filter((k) => k === today) : keys.slice(0, todayCount ? 2 : 1)
  // Every day is its own section: when nothing is left today but a later day shows, today still gets its (empty) section
  const sections = shown.length && !shown.includes(today) ? [today, ...shown] : shown
  return sections.map((day) => {
    const hours = new Map<string, TimetableGridEntry[]>()
    for (const e of byDay.get(day) ?? []) {
      const h = localParts(new Date(e.departure)).hour
      hours.set(h, [...(hours.get(h) ?? []), e])
    }
    return { day, isToday: day === today, hours: [...hours.entries()] }
  })
}

/** Colour minutes per line only when the lines differ by base number (22 and 22A are one line: the letter says the variant) */
export const timetableMixed = (routes: { shortName?: string | null }[]) => new Set(routes.map((r) => lineBase(r.shortName))).size > 1

/** Fixed cell width (px) so minutes line up in columns from hour to hour: room for the minute, a variant letter and the live mark */
export const timetableCell = (lines: TimetableLine[]) => (lines.some((l) => lineModifier(l.route.shortName)) ? 42 : 34)

/** Has realtime data */
export const timetableLive = (e: TimetableEntry) => e.departureDelay != null || e.arrivalDelay != null

/** Live mark tone by timeliness: late, early, on time */
export function timeliness(e: TimetableEntry): 'late' | 'early' | 'live' {
  const d = e.departureDelay ?? e.arrivalDelay ?? 0
  return d >= 60 ? 'late' : d <= -60 ? 'early' : 'live'
}
