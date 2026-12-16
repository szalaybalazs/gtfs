import RollingNumber from './RollingNumber'
import { useT } from '@gone/shared/i18n'
import { useNow } from '@gone/shared/useTimetable'

/** Older than this (seconds) it is red: the times may no longer be right (as iOS) */
const OLD_S = 120

/** A small clock icon, for "last refreshed". */
export function ClockIcon({ className = 'shrink-0' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}

/**
 * How old a live position is: a stopwatch and the age ("40s", "3'"), right aligned, nothing else.
 * Shared by the map's vehicle card, the top cards of trips and stops, and a journey's page.
 */
export function RefreshedAge({ seconds, className = '' }: { seconds: number; className?: string }) {
  const t = useT()
  const s = Math.max(0, Math.floor(seconds))
  return (
    // The icon and the number share one centre line; the number has no fixed-width box, so there is no gap before the unit
    <span className={`ml-auto flex items-center gap-1 leading-none ${s >= OLD_S ? 'text-late' : 'text-secondary'} ${className}`}>
      <ClockIcon className="shrink-0" />
      <span className="flex items-center tabular-nums">
        <RollingNumber value={s < 60 ? t('short.seconds', { n: s }) : t('short.minutes', { n: Math.floor(s / 60) })} fixedWidth={false} />
      </span>
    </span>
  )
}

/** The same, counting by itself from when the times were sent (ms) */
export function AgeSince({ at, className }: { at: number; className?: string }) {
  const now = useNow(1_000)
  return <RefreshedAge seconds={(now.getTime() - at) / 1000} className={className} />
}
