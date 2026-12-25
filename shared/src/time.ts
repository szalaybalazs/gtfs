import { getLocale, intlLocale, translate } from './i18n'
import { budapest } from './localHour'

// Timetables are shown in the feed's local time regardless of where the
// viewer is.
export const TIME_ZONE = 'Europe/Budapest'

export function localParts(date: Date) {
  const p = budapest(date.getTime())
  return { date: `${p.year}-${p.month}-${p.day}`, hour: p.hour, minute: p.minute }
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

/** HH:MM and :SS separately, so the seconds can be set smaller. */
export function formatTimeParts(date: Date) {
  const p = budapest(date.getTime())
  return { hm: `${p.hour}:${p.minute}`, s: p.second }
}
