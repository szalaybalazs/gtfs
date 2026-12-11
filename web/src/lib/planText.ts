import type { TFunction } from '@gone/shared/i18n'
import { formatTime } from '@gone/shared/time'

/** A journey's clock time from its seconds */
export const clock = (baseMs: number, seconds: number) => formatTime(new Date(baseMs + seconds * 1000))
/** A journey's whole duration: the only place hours appear ("1 h 12 min") */
export function durationText(t: TFunction, seconds: number) {
  const m = Math.max(1, Math.round(seconds / 60))
  return m < 60 ? t('plan.min', { n: m }) : t('plan.hourMin', { h: Math.floor(m / 60), m: m % 60 })
}
/** Colour of a time that runs late or early */
export const delayColor = (delayS: number) => (delayS > 0 ? 'text-late' : delayS < 0 ? 'text-early' : '')
