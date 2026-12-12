import { Calendar } from '@mynaui/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { memo, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { Departure } from '@gone/shared/api'
import { hoursAndMinutes, isSparse } from '@gone/shared/countdown'
import { departureReading, departureTime, sameReading, useDepartureRows, type RowSide } from '@gone/shared/departureRows'
import { intlLocale, useT } from '@gone/shared/i18n'
import { dayBreaks, dayBreakTitle, type DayBreak } from '@gone/shared/dayBreaks'
import { formatTime } from '@gone/shared/time'
import { prefetchTrip, type TripPreview } from '@gone/shared/prefetch'
import { realtimeStatus, statusColor, statusLabel } from '@gone/shared/realtimeStatus'
import { useNow } from '@gone/shared/useTimetable'
import { ChevronIcon, LiveIcon } from './Icons'
import RouteBadge from './RouteBadge'

import { LINGER_S } from '@gone/shared/lookAhead'
import { MarkIcon } from './LineMarks'
import { useShownMarks } from '@gone/shared/shownMarks'
import RollingNumber from './RollingNumber'

/**
 * Departures as tappable rows: line badge, destination, countdown with the
 * exact time under it. Tapping opens that trip.
 */
export default function Departures({
  departures,
  isPending,
  error,
  onRetry,
  title,
  empty,
  toolbar,
  footer,
  show,
  includePast = false,
  highlightTrip,
  board,
  reference,
  last,
  hours = false,
  linger = LINGER_S,
}: {
  /** How long a departed row stays (seconds) before it collapses away */
  linger?: number
  /** A stop's list in time order: rare departures (trains) and the next day's read in hours. Elsewhere always minutes. */
  hours?: boolean
  /** The day's last departure from here, when it leaves soon (useLastDeparture): one small line under the list */
  last?: Date | null
  /** Count from this time instead of now (a chosen time, or when you arrive on a trip): planning a transfer */
  reference?: Date | null
  /** Replaces the row list (e.g. the per-line board), keeping the toolbar, loading and error states */
  board?: ReactNode
  // includePast also means "not live": departed rows stay (faded) instead of collapsing away
  /** Keep departures that already left (after "⋯ Earlier"); shown greyed */
  includePast?: boolean
  /** The trip you arrived on, marked "Your trip" */
  highlightTrip?: string | null
  /** Shown at the top of the card, e.g. the time filter. */
  toolbar?: ReactNode
  /** Under the list, inside the card (e.g. "Show more") */
  footer?: ReactNode
  /** Keep this many upcoming rows on screen; fetch a few extra so the next one slides in when one leaves */
  show?: number
  departures: Departure[]
  isPending?: boolean
  error?: boolean
  onRetry?: () => void
  title?: ReactNode
  empty?: string
}) {
  const t = useT()
  const live = useNow(1_000)
  // With a chosen time, every countdown runs from it, and nothing lingers or collapses (nothing is "leaving")
  const now = reference ?? live
  // Departed rows linger (counting -1, -2…), close after `linger` seconds, and are taken away once closed (shared
  // departureRows.ts: which rows stay, which are new and from which side they come)
  const { rows: upcoming, keys, enter } = useDepartureRows(departures, now, { includePast, show, linger, grace: CLOSE_S })

  // "Tomorrow" before the first row of the next day (sparse lines, or the last one today has gone)
  const breaks = dayBreaks(upcoming.map((d) => new Date(departureTime(d))), now, live)

  const sparse = hours && isSparse(upcoming.map(departureTime), now.getTime())
  const nextDay = hours ? breaks.findIndex(Boolean) : -1

  return (
    <section>
      {title === undefined && <h2 className="flex items-center gap-2 px-1 pb-heading text-xl font-bold">{t('departures.title')}</h2>}
      {title && <h2 className="flex items-center gap-2 px-1 pb-heading text-xl font-bold">{title}</h2>}
      <div className="overflow-hidden rounded-2xl bg-surface">
        {toolbar}
        {isPending ? (
          <div className="space-y-3 p-gutter">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-fill" />
            ))}
          </div>
        ) : error && upcoming.length === 0 ? (
          <p className="p-6 text-center text-secondary">
            {t('departures.loadError')}{' '}
            {onRetry && (
              <button type="button" className="font-medium text-accent" onClick={onRetry}>
                {t('common.retry')}
              </button>
            )}
          </p>
        ) : board ? (
          board
        ) : upcoming.length === 0 ? (
          <p className="p-6 text-center text-secondary">{empty ?? t('departures.empty')}</p>
        ) : (
          <ul className="divide-y divide-separator">
            {upcoming.flatMap((d, i) => {
              const key = keys[i]
              // Rows that weren't there before slide in: from the top when earlier ones load, from below otherwise
              const row = <DepartureRow key={key} departure={d} now={now} fixed={!!reference} mine={d.tripId === highlightTrip} autoHide={!includePast} linger={linger} enter={enter[i]} hours={sparse || (nextDay >= 0 && i >= nextDay)} />
              return breaks[i] ? [<DayBanner key={`day-${key}`} day={breaks[i]} />, row] : [row]
            })}
          </ul>
        )}
        {!isPending && upcoming.length > 0 && footer}
        {!isPending && last && <p className="border-t border-separator px-gutter py-2 text-[13px] text-secondary tabular-nums">{t('dep.last', { time: formatTime(last) })}</p>}
      </div>
    </section>
  )
}

/**
 * A row between departures where the next day starts: "Tomorrow", or the weekday and date further ahead. As wide as the
 * rows and in their type size, tinted with the accent: the day changing must not be missed, and must look part of the list.
 */
export function DayBanner({ day }: { day: DayBreak }) {
  const t = useT()
  return (
    <li className="flex items-center gap-2 bg-accent/10 px-gutter py-[11px] text-[17px] leading-snug font-semibold text-accent">
      <Calendar className="size-[18px] shrink-0" aria-hidden />
      {dayBreakTitle(day, t, intlLocale())}
    </li>
  )
}

/** A row that has left takes this long to close (the transition below), and is only then taken out of the list */
const CLOSE_S = 5

type RowProps = {
  /** Seconds a departed row stays before it collapses (with `autoHide`) */
  linger?: number
  /** From an hour: "2h" with "40 min" under it, instead of minutes */
  hours?: boolean
  departure: Departure
  now: Date
  mine?: boolean
  autoHide?: boolean
  /** Just added to the list: slide in from this side (transform + opacity only, so it runs on the GPU) */
  enter?: RowSide
  /** `now` is a chosen time, not the clock: earlier rows read "N min before" */
  fixed?: boolean
}

// The clock ticks every second; a row is drawn again only when what it shows changes (as Android's list)
const sameRow = (a: RowProps, b: RowProps) =>
  a.departure === b.departure &&
  a.mine === b.mine &&
  a.autoHide === b.autoHide &&
  a.enter === b.enter &&
  a.fixed === b.fixed &&
  a.hours === b.hours &&
  a.linger === b.linger &&
  sameReading(departureReading(a.departure, a.now, a), departureReading(b.departure, b.now, b))

export const DepartureRow = memo(function DepartureRow({ departure: d, now, mine, autoHide = true, enter, fixed = false, hours = false, linger = LINGER_S }: RowProps) {
  const qc = useQueryClient()
  const t = useT()
  const { shows } = useShownMarks()
  // An arrival (trip ends here) counts down to when it arrives
  const time = new Date(d.terminates ? d.arrival : d.departure)
  const delay = d.departureDelay ?? d.arrivalDelay
  const status = realtimeStatus(d.realtime, delay)
  // Just departed: count -1, -2… in plain text, faded; then collapse away
  const reading = departureReading(d, now, { fixed, linger })
  const { justLeft, left, unit } = reading
  // Only when showing "Now": with a chosen time or your trip, nothing vanishes
  const collapsing = autoHide && reading.over
  const far = hours ? hoursAndMinutes((time.getTime() - now.getTime()) / 1000, t) : null
  const value = far ? far.value : reading.value
  return (
    // grid-rows 1fr → 0fr animates the row's height down so the list slides up
    <li
      className={`grid transition-[grid-template-rows,opacity] duration-500 ease-out ${collapsing ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]'} ${
        enter === 'top' ? 'row-in-top' : enter === 'bottom' ? 'row-in-bottom' : ''
      }`}
    >
      {/* A departure that is leaving slides up out of the list while the row closes; coming back, it slides down again */}
      <div className={`min-h-0 overflow-hidden transition-transform duration-500 ${collapsing ? 'ease-in -translate-y-4' : 'ease-out translate-y-0'}`}>
      <Link
        to={`/trips/${encodeURIComponent(d.tripId)}?date=${d.serviceDate}&from=${encodeURIComponent(d.stopId)}`}
        state={{ route: d.route, headsign: d.headsign } satisfies TripPreview}
        // Start loading the trip as the finger goes down; the click lands ~150 ms later
        onPointerDown={() => void prefetchTrip(qc, d.tripId, d.serviceDate)}
        className={`flex items-center gap-3 px-gutter py-row active:bg-fill ${left || justLeft ? 'opacity-45' : ''} ${mine ? 'bg-accent/10' : ''}`}
      >
        {d.route && <RouteBadge route={d.route} />}
        <div className="min-w-0 flex-1">
          {/* Accessibility/bike icons trail the destination inline, so row heights stay even */}
          {mine && <p className="text-[12px] font-semibold text-accent uppercase">{t('departures.yourTrip')}</p>}
          <p className="line-clamp-2 text-[17px] leading-snug font-medium">{d.headsign ?? '—'}</p>
          {/* Second line: the trip's marks, then the time: scheduled struck through when it differs, the real one coloured + live */}
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[15px] tabular-nums">
            {d.terminates && <span className="rounded-md bg-fill px-1.5 text-[12px] leading-[18px] font-semibold text-secondary uppercase">{t('departures.arrives')}</span>}
            {d.frontDoor && shows('frontDoor') && <MarkIcon mark="frontDoor" className="h-4 w-4 text-secondary" />}
            {d.onRequest && shows('demand') && <MarkIcon mark="demand" className="h-4 w-4 text-secondary" />}
            {d.wheelchairAccessible === 'AVAILABLE' && shows('lowFloor') && <MarkIcon mark="lowFloor" label={t('common.wheelchair')} className="h-3.5 w-3.5 text-secondary" />}
            {d.bikesAllowed === 'ALLOWED' && shows('bikes') && <MarkIcon mark="bikes" className="h-4 w-4 text-secondary" />}
            {(status === 'late' || status === 'early') && (
              <span className="text-secondary line-through">{formatTime(new Date(time.getTime() - delay! * 1000))}</span>
            )}
            <span className={`flex items-center gap-0.5 leading-none ${statusColor[status]}`} title={t(statusLabel[status])}>
              {formatTime(time)}
              {status !== 'scheduled' && <LiveIcon className="h-3.5 w-3.5" aria-label={t(statusLabel[status])} />}
            </span>
          </p>
        </div>
        {/* Countdown stays plain (black, grey once gone); colour lives on the time line. Live mark in its own gutter. */}
        <div className={`relative min-w-14 pr-3.5 text-right ${left ? 'text-secondary' : 'text-label'}`}>
          {status !== 'scheduled' && <LiveIcon className="absolute top-0 right-0 h-3 w-3 text-secondary" aria-hidden />}
          <p className="text-2xl leading-none font-bold tabular-nums"><RollingNumber value={value} still={collapsing} /></p>
          <p className="text-[11px] font-medium text-secondary">{far ? far.under || '\u00a0' : t(unit)}</p>
        </div>
        <ChevronIcon className="h-4 w-4 shrink-0 text-secondary/60" />
      </Link>
      </div>
    </li>
  )
}, sameRow)

/** "Show more" row for the bottom of a departures card */
export function MoreButton({ onClick }: { onClick: () => void }) {
  const t = useT()
  return (
    <button type="button" onClick={onClick} className="w-full border-t border-separator py-3 text-[15px] font-medium text-accent active:bg-fill">
      {t('departures.more')}
    </button>
  )
}
