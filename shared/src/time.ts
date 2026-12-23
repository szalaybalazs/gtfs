import { getLocale, intlLocale, translate } from './i18n'

// Timetables are shown in the feed's local time regardless of where the
// viewer is.
export const TIME_ZONE = 'Europe/Budapest'

const partsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** The parts by minute: every row of every list asks for the same few minutes again at each tick, and Intl is slow on a phone */
const partsByMinute = new Map<number, { date: string; hour: string; minute: string }>()

export function localParts(date: Date) {
  const key = Math.floor(date.getTime() / 60_000)
  const known = partsByMinute.get(key)
  if (known) return known
  const parts = Object.fromEntries(
    partsFormatter.formatToParts(date).map((p) => [p.type, p.value]),
  )
  const out = {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: parts.hour,
    minute: parts.minute,
  }
  if (partsByMinute.size > 2_000) partsByMinute.clear()
  partsByMinute.set(key, out)
  return out
}

/** ISO times (all UTC, one format) in order. Not `localeCompare`: slow on Android, where Home sorts its rows at every tick. */
export const byDeparture = (a: { departure: string }, b: { departure: string }) => (a.departure < b.departure ? -1 : a.departure > b.departure ? 1 : 0)

/** Key identifying the local calendar hour a date falls into. */
export function hourKey(date: Date) {
  const { date: day, hour } = localParts(date)
  return `${day}T${hour}`
}

export function formatTime(date: Date) {
  const { hour, minute } = localParts(date)
  return `${hour}:${minute}`
}

export function formatDelay(seconds: number) {
  const minutes = Math.round(seconds / 60)
  const locale = getLocale()
  if (minutes === 0) return translate(locale, 'delay.onTime')
  return minutes > 0 ? translate(locale, 'delay.late', { n: minutes }) : translate(locale, 'delay.early', { n: -minutes })
}

/** Short day in the UI language and Budapest time: "18 Nov" / "nov. 18." */
export function formatShortDate(date: Date) {
  return date.toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric', timeZone: TIME_ZONE })
}

const secondsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** HH:MM and :SS separately, so the seconds can be set smaller. */
export function formatTimeParts(date: Date) {
  const parts = Object.fromEntries(secondsFormatter.formatToParts(date).map((p) => [p.type, p.value]))
  return { hm: `${parts.hour}:${parts.minute}`, s: parts.second }
}
