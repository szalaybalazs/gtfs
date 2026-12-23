import { dayNumber, localDate } from './schedule/engine'
import type { TFunction } from './i18n'

/**
 * How long until a departure, for the big number on the right.
 * Whole minutes from 3 minutes out, half minutes below that (2½, 2, 1½, 1),
 * then seconds in the last minute. `unit` is an i18n key. Rounded up, so "0" belongs only to [justLeftValue]
 * (rounded to nearest, the tick before leaving and the one after could both read 0).
 * Minutes however far; only a list of rare departures shows hours: [hoursAndMinutes].
 */
export function countdown(seconds: number): { value: string; unit: 'unit.sec' | 'unit.min' } {
  const s = Math.max(0, Math.ceil(seconds))
  if (s < 60) return { value: String(s), unit: 'unit.sec' }
  if (s < 180) {
    const halves = Math.floor(s / 30) // 2..5
    const whole = Math.floor(halves / 2)
    return { value: halves % 2 ? `${whole}½` : String(whole), unit: 'unit.min' }
  }
  return { value: String(Math.floor(s / 60)), unit: 'unit.min' }
}

/**
 * Departures so far apart that hours read better than minutes: half an hour or more between most of them (trains, country
 * buses), or only one left. `times`: ms, in order. Only for a stop's list in time order: boards, line pages and favourites
 * always count in minutes, which compare at a glance.
 */
export function isSparse(times: number[], now: number): boolean {
  const ahead = times.filter((x) => x >= now)
  const gaps = ahead.slice(1).map((x, i) => x - ahead[i]).sort((a, b) => a - b)
  return gaps.length === 0 || gaps[gaps.length >> 1] >= 30 * 60_000
}

/** An hour or more away: "9h" with "12 min" under it; null when sooner */
export function hoursAndMinutes(seconds: number, t: TFunction, now = Date.now()): { value: string; under: string } | null {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return null
  // From the day after tomorrow on, in days: "5 days", not "100h 8 min"
  const days = minutes < 24 * 60 ? 0 : dayNumber(localDate(now + seconds * 1000)) - dayNumber(localDate(now))
  if (days >= 2) return { value: String(days), under: t('unit.days') }
  return { value: `${Math.floor(minutes / 60)}${t('unit.hour')}`, under: minutes % 60 ? `${minutes % 60} ${t('unit.min')}` : '' }
}

/**
 * The number for a departure that has just gone: "0" for the first second, then "-1", "-2"…
 * (the same zero as the countdown itself, so the sequence never jumps from 1 to a minus sign).
 */
export function justLeftValue(seconds: number): string {
  const n = Math.floor(-seconds)
  return n <= 0 ? '0' : `-${n}`
}
