import RollingNumber from './RollingNumber'
import { useLayoutEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { Departure } from '@gone/shared/api'
import { boardCountdown, lineBoardRows } from '@gone/shared/lineBoard'
import { useT } from '@gone/shared/i18n'
import { dayBreak } from '@gone/shared/dayBreaks'
import { DayBanner } from './Departures'
import { useNow } from '@gone/shared/useTimetable'
import { ChevronIcon, LiveIcon } from './Icons'
import RouteBadge from './RouteBadge'

/**
 * A stop group's departures as a board: one row per line + direction, metro
 * first, then tram, trolleybus, bus, … and by line number within each. Each
 * row looks like a departure row (next departure big, the following ones
 * smaller beside it); tapping it opens that line's departures from its platform.
 */
export default function LineBoard({
  departures,
  stationPath,
  reference,
}: {
  departures: Departure[]
  stationPath: string
  /** Count from this time instead of now (a chosen time): everything shows, earlier ones as "N min before" */
  reference?: Date | null
}) {
  const live = useNow(1_000)
  const now = reference ?? live
  // Only times shown while still to come may count on after leaving; one already gone when it loaded never shows
  const shownUpcoming = useRef(new Set<string>())
  const rows = lineBoardRows(departures, now, reference, shownUpcoming.current)

  // Lines whose next departure is only the next day (the last one today has gone) go together at the bottom, under "Tomorrow"
  const breakOf = (list: Departure[]) => dayBreak(now, new Date(list[0].terminates ? list[0].arrival : list[0].departure), live)
  const today = rows.filter(([, list]) => !breakOf(list))
  const later = rows.filter(([, list]) => breakOf(list))
  // One banner: the day of the earliest of them
  const banner = later.map(([, list]) => breakOf(list)!).sort((a, b) => a.date.getTime() - b.date.getTime())[0]
  const row = ([key, list]: (typeof rows)[number]) => <BoardRow key={key} list={list} fixed={!!reference} now={now} stationPath={stationPath} />

  return (
    <ul className="divide-y divide-separator">
      {today.map(row)}
      {banner && <DayBanner day={banner} />}
      {later.map(row)}
    </ul>
  )
}

function BoardRow({ list, now, stationPath, fixed }: { list: Departure[]; now: Date; stationPath: string; fixed: boolean }) {
  const t = useT()
  const d = list[0]
  const shown = list.slice(0, 4)
  const boxes = useRef(new Map<string, HTMLDivElement>())
  // When the first one leaves, the others slide over to their new places and the next one grows into
  // the big slot (FLIP: measure, jump back with a transform, then let the transform go; GPU only)
  const last = useRef(new Map<string, { right: number; height: number }>())
  const order = shown.map((n) => n.tripId).join()
  useLayoutEffect(() => {
    const next = new Map<string, { right: number; height: number }>()
    for (const [id, el] of boxes.current) next.set(id, { right: el.offsetLeft + el.offsetWidth, height: el.offsetHeight })
    for (const [id, el] of boxes.current) {
      const was = last.current.get(id)
      const is = next.get(id)!
      if (!was || !is.height || (Math.abs(was.right - is.right) < 1 && was.height === is.height)) continue
      el.style.transition = 'none'
      el.style.transformOrigin = 'right center'
      el.style.transform = `translateX(${was.right - is.right}px) scale(${was.height / is.height})`
      void el.offsetWidth
      el.style.transition = 'transform 450ms cubic-bezier(0.2, 0.8, 0.2, 1)'
      el.style.transform = ''
    }
    last.current = next
  }, [order])
  // The chosen time (?after / ?at / ?earlier) carries over, so the line's own list counts from it too
  const [params] = useSearchParams()
  const carry = ['after', 'at', 'earlier'].map((k) => (params.get(k) ? `&${k}=${encodeURIComponent(params.get(k)!)}` : '')).join('')
  const to = `${stationPath}?from=${encodeURIComponent(d.stopId)}${d.route ? `&lines=${encodeURIComponent(d.route.routeId)}` : ''}${carry}`
  return (
    <li>
      <Link to={to} className="flex items-center gap-2.5 px-gutter list-row hover:bg-fill/60 active:bg-fill">
        {d.route && <RouteBadge route={d.route} />}
        <div className="min-w-0 flex-1">
          <p lang="hu" className="line-clamp-2 text-row font-medium hyphens-auto">{d.headsign ?? '—'}</p>
          {/* No exact time or marks here: tapping the row shows them */}
          {d.terminates && (
            <span className="mt-0.5 inline-block rounded-small bg-fill px-1.5 text-tag leading-[18px] font-semibold text-secondary uppercase">{t('departures.arrives')}</span>
          )}
        </div>
        {/* The next departure big, then the following ones smaller to its right. How many depends only on
            the screen (two more on a phone, three from 640 px), and the columns have fixed widths so they line up.
            One list keyed by trip, so a time keeps its element as it moves from small to big */}
        <div className="flex shrink-0 items-center gap-3">
          {shown.map((n, i) => (
            <div key={n.tripId} ref={(el) => void (el ? boxes.current.set(n.tripId, el) : boxes.current.delete(n.tripId))} className={i === 3 ? 'hidden sm:block' : ''}>
              <Countdown d={n} now={now} small={i > 0} fixed={fixed} />
            </div>
          ))}
          {/* Empty columns when a line has fewer coming, so the big times stay lined up */}
          {Array.from({ length: 4 - shown.length }, (_, i) => (
            <div key={`pad${i}`} aria-hidden className={`w-9 ${shown.length + i === 3 ? 'hidden sm:block' : ''}`} />
          ))}
        </div>
        <ChevronIcon className="h-4 w-4 shrink-0 text-secondary/60" />
      </Link>
    </li>
  )
}

/** Minutes / seconds until a departure, negative seconds just after it leaves; the live mark in its own corner */
/**
 * One countdown column. Fixed width, so every row lines up; nothing may overflow it:
 * - under an hour: minutes / ½ minutes / seconds at full size ("59", "2½", "-10")
 * - an hour or more either way (sparse lines, far "Earlier" rows): "1h" with the minutes under it (clock times don't fit)
 * - the live mark sits just after the number, in the gap between columns
 */
function Countdown({
  d,
  now,
  small = false,
  fixed = false,
}: {
  d: Departure
  now: Date
  small?: boolean
  fixed?: boolean
}) {
  const t = useT()
  const { value, under, left, live, long } = boardCountdown(d, now, fixed, t)
  const size = small ? (long ? 'text-note' : 'text-row') : long ? 'text-section' : 'text-title'
  return (
    <div className={`text-right whitespace-nowrap ${small ? 'w-9 text-secondary' : 'w-11 text-label'} ${left ? 'opacity-45' : ''}`}>
      {/* Fixed line height, so the unit lines stay level */}
      <p className={`relative flex items-end justify-end font-bold tabular-nums ${small ? 'h-4' : 'h-6'} leading-none ${size}`}>
        <span data-value><RollingNumber value={value} fixedWidth={!long} /></span>
        {/* Live mark right after the number, hanging into the gap between columns so it never shifts the digits */}
        {live && <LiveIcon className={`absolute top-0 -right-2.5 text-secondary ${small ? 'h-2 w-2' : 'h-2.5 w-2.5'}`} aria-hidden />}
      </p>
      <p className={`flex items-center justify-end gap-0.5 font-medium text-secondary ${small ? 'text-tag' : 'text-tag'}`}>
        {under || '\u00a0'}
      </p>
    </div>
  )
}
