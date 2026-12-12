import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { RouteRef } from './api'
import { intlLocale, useT } from './i18n'
import { timetableVariants, variantOf, type LineVariant } from './lineVariants'
import { useActive } from './platform'
import { dayNoon, localDay, timetableSections, useScheduleTimetable, type TimetableChip, type TimetableSource } from './schedule/timetable'
import { useShownMarks } from './shownMarks'
import { TIME_ZONE } from './time'
import { timetableCell, timetableMixed } from './timetableGrid'
import { useNow } from './useTimetable'

/**
 * The stop timetable's state and colours (hours down the side, minutes as chips), for the web's and Android's views; the
 * markup is each app's. iOS: StopTimetable.swift.
 */

/** Days offered in the day menu: today and the six after it */
const DAYS = 7

// ---- Which timetables are on screen, so line badges elsewhere (a stop's header card, on its page or on the map's card) take
// the colours their minutes have there. The timetable says so itself while it is shown and the header card asks: no page
// passes its view down to its header.
const onScreen = new Set<RouteRef[]>()
const listeners = new Set<() => void>()
let version = 0
const changed = () => {
  version++
  listeners.forEach((l) => l())
}

/** Called by the timetable with the lines it shows; counts only while its page is in front (Android keeps pages under the top one) */
function useTimetableOnScreen(routes: RouteRef[]) {
  const active = useActive()
  const key = routes.map((r) => r.routeId).join()
  useEffect(() => {
    if (!active) return
    onScreen.add(routes)
    changed()
    return () => {
      onScreen.delete(routes)
      changed()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active])
}

/**
 * The colour a timetable gives each of these lines, while a timetable of (some of) them is on screen and colours its minutes
 * by line; undefined for a line otherwise (its own colour).
 */
export function useTimetableColours(routes: RouteRef[]): (r: RouteRef) => LineVariant | undefined {
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
  )
  const ids = new Set(routes.map((r) => r.routeId))
  // The timetable of these lines: every line of it is among them
  const shown = [...onScreen].find((t) => t.length > 0 && t.every((r) => ids.has(r.routeId)))
  if (!shown || !timetableMixed(shown)) return () => undefined
  const variants = timetableVariants(shown)
  return (r) => (shown.some((x) => x.routeId === r.routeId) ? variantOf(variants, r.shortName) : undefined)
}

/** A chip's React key: one departure of one line from one stop */
export const timetableChipKey = (e: TimetableChip) => `${e.route.routeId}-${e.stopId}-${e.tripId}-${+e.departure}`

/**
 * One or more lines' timetable at a stop: scheduled times only, from the offline schedule (the API for stops it doesn't
 * have). The day label picks one of the next 7 days; today starts at the current hour unless "Earlier" is on, and shows
 * whole with "Full day". With several lines, minutes are coloured per line (`variant`).
 */
export function useTimetableView(lines: TimetableSource[]) {
  const t = useT()
  // Moves once a minute at most matters here: departed times dim
  const now = useNow(30_000)
  const { shows } = useShownMarks()
  const today = localDay(now)
  /** A later day picked from the day label; null = today */
  const [picked, setPicked] = useState<number | null>(null)
  // A picked day that has arrived (or passed) is today
  const day = picked != null && picked > today ? picked : today
  const [earlier, setEarlier] = useState(false)
  const [fullDay, setFullDay] = useState(false)
  const { entries, pending, failed, retry, stamp } = useScheduleTimetable(lines, day)

  const routes = useMemo(() => lines.map((l) => l.route), [lines])
  useTimetableOnScreen(routes)
  // Colour only when the lines differ by base number (22 and 22A are one line: plain, the letter alone says the variant)
  const multi = timetableMixed(routes)
  const variants = useMemo(() => timetableVariants(routes), [routes])

  const sections = useMemo(
    () => timetableSections(entries, { now, day, earlier, fullDay }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stamp, lines, now, day, earlier, fullDay],
  )

  const dayLabel = (d: number) =>
    d === today
      ? t('day.today')
      : d === today + 1
        ? t('day.tomorrow')
        : dayNoon(d).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: TIME_ZONE })
  const underline = shows('lowFloor')
  return {
    now,
    today,
    day,
    dayLabel,
    /** The day menu's choices */
    days: Array.from({ length: DAYS }, (_, i) => ({ value: String(today + i), title: dayLabel(today + i) })),
    pick(d: number) {
      if (d === day) return
      setEarlier(false)
      setFullDay(false)
      setPicked(d <= today ? null : d)
    },
    earlier,
    toggleEarlier: () => setEarlier((e) => !e),
    fullDay,
    toggleFullDay: () => setFullDay((f) => !f),
    /** "Full day" / "Show less" is offered: only today is ever cut (a picked day shows whole) */
    canShowFullDay: !pending && day === today && (fullDay || sections.some((s) => s.hidden > 0)),
    entries,
    pending,
    failed,
    retry,
    /** Every day is its own section; the first is the shown day (it may be empty while a later one isn't) */
    sections,
    empty: sections.every((s) => s.hours.length === 0),
    /** Fixed cells so minutes line up in columns from hour to hour: room for the minute and a variant letter */
    cell: timetableCell(lines),
    /** A line's colour among several (past the palette the colours repeat: `cycle` > 0 is drawn bold); undefined: plain */
    variant: (shortName: string | null | undefined) => (multi ? variantOf(variants, shortName) : undefined),
    /** Wheelchair-accessible departures are underlined, while that mark is shown */
    underline,
    /** The line under the timetable that says what the underline means is needed */
    legend: underline && entries.some((e) => e.accessible),
  }
}
