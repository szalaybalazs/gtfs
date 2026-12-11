import { fetchDepartures } from './schedule/departures'
import { intlLocale, type TFunction } from './i18n'
import { formatTime, localParts } from './time'

/**
 * The departures window, kept in the URL / route params so it survives back and forward:
 * - after=HH:MM  a chosen time (earlier than now = tomorrow)
 * - after=YYYY-MM-DDTHH:MM  a chosen day and time (the picker's second step)
 * - at=ISO       arrived from a trip: start at that trip's time here
 * - earlier=ISO  "⋯ Earlier": start at the departure just before the list (one more row per tap)
 * Each app keeps the params its own way (web: query string, mobile: route params) and reads them with `parseAfter`.
 */
export type AfterParams = { after?: string | null; at?: string | null; earlier?: string | null }

export function parseAfter({ after: raw, at, earlier: earlierRaw }: AfterParams) {
  const earlierDate = earlierRaw ? new Date(earlierRaw) : null
  const earlier = earlierDate && !Number.isNaN(earlierDate.getTime()) ? earlierDate : null
  const atDate = at ? new Date(at) : null
  const picked =
    raw && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)
      ? budapestTime(raw.slice(11), raw.slice(0, 10))
      : raw && /^\d{2}:\d{2}$/.test(raw)
        ? budapestTime(raw)
        : atDate && !Number.isNaN(atDate.getTime())
          ? atDate
          : null
  // Rounded down to the minute so the value (and the query key built from it)
  // stays stable across renders; otherwise "⋯ Earlier" refetches on every render
  const base = earlier ?? picked
  const start = base ? new Date(Math.floor(base.getTime() / 60_000) * 60_000) : null
  return {
    /** Window start for the API; null = now */
    after: start,
    /** The chosen time (or the trip's time), not counting "earlier" */
    picked,
    earlier,
  }
}

/** Budapest's offset from UTC right now, in minutes (from the time zone's wall clock, which Hermes formats too). */
function budapestOffsetMin(now: Date) {
  const p = localParts(now)
  const wall = Date.UTC(+p.date.slice(0, 4), +p.date.slice(5, 7) - 1, +p.date.slice(8, 10), +p.hour, +p.minute)
  return Math.round((wall - Math.floor(now.getTime() / 60_000) * 60_000) / 60_000)
}

/** HH:MM in Budapest time on `day` (YYYY-MM-DD), or today/tomorrow when no day is given, as an absolute Date. */
export function budapestTime(hhmm: string, day?: string) {
  const now = new Date()
  const today = day ?? localParts(now).date
  const [h, m] = hhmm.split(':').map(Number)
  const wall = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10), h, m)
  // The offset of that day and time, not today's (summer time starts and ends in between)
  const utc = wall - budapestOffsetMin(new Date(wall - budapestOffsetMin(now) * 60_000)) * 60_000
  return new Date(!day && utc < now.getTime() - 60_000 ? utc + 86_400_000 : utc)
}

export const pad2 = (n: number) => String(n).padStart(2, '0')

/** The next `n` days, as YYYY-MM-DD in Budapest time. */
export function nextDays(n: number) {
  // Counted from today's noon: a 23 or 25 hour day neither skips nor repeats a date
  const noon = new Date(`${localParts(new Date()).date}T12:00:00Z`).getTime()
  return Array.from({ length: n }, (_, i) => localParts(new Date(noon + i * 86_400_000)).date)
}

/** "Today", "Tomorrow" or "Mon 1" (a day pill) for one of `days` (from nextDays). */
export function dayLabel(d: string, days: string[], t: TFunction) {
  return d === days[0]
    ? t('day.today')
    : d === days[1]
      ? t('day.tomorrow')
      : new Date(`${d}T12:00:00`).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric' })
}

/**
 * The time control's label, short because it shares a row with Arrivals and Earlier: "Now", "14:30", "Tomorrow 14:30"
 * or "Sat 6 Dec 14:30" (the weekday helps when planning ahead; `short` drops the month).
 */
export function afterLabel(shownAt: Date | null, t: TFunction, short = false) {
  if (!shownAt) return t('after.now')
  const days = nextDays(2)
  const day = localParts(shownAt).date
  const time = formatTime(shownAt)
  if (day === days[0]) return time
  if (day === days[1]) return `${t('day.tomorrow')} ${time}`
  const date = new Date(`${day}T12:00:00`).toLocaleDateString(intlLocale(), short ? { weekday: 'short', day: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' })
  return `${date} ${time}`
}

/** The picker's value for "Show": always with the day, since a bare HH:MM that's already past would roll over to tomorrow */
export const afterValue = (day: string, h: number, m: number) => `${day}T${pad2(h)}:${pad2(m)}`

/** Key that changes when the stops or the start change ("Earlier" may have something to show again) */
export const earlierKey = (stopIds: string[], routeIds: string[] | null | undefined, after: Date | null) =>
  `${stopIds.join(',')}|${(routeIds ?? []).join(',')}|${after?.getTime() ?? ''}`

/**
 * The last departure before what's on screen (the list starting at `after`, or now), or null when there is none in
 * the last 3 hours. The list already shows from 60 s before its start, so look before that; try short windows first so
 * a busy stop group can't hit the row limit and skip the real predecessor.
 */
export async function findEarlier(stopIds: string[], routeIds: string[] | null, after: Date | null, arrivals = false): Promise<Date | null> {
  const start = after ?? new Date(Math.floor(Date.now() / 60_000) * 60_000)
  const edge = start.getTime() - 60_000
  for (const minutes of [15, 60, 180]) {
    const from = new Date(edge - minutes * 60_000)
    const data = await fetchDepartures({ stopIds, routeIds, limit: 200, hours: Math.ceil(minutes / 60), after: from.toISOString(), arrivals })
    const before = data.departures.map((d) => new Date(d.departure).getTime()).filter((ts) => ts < edge)
    if (before.length) return new Date(Math.max(...before))
  }
  return null
}
