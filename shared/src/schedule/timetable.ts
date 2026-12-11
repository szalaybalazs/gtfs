import { useQueries } from '@tanstack/react-query'
import { gql, TIMETABLE_QUERY, type RouteRef, type Timetable } from '../api'
import { localParts } from '../time'
import { routeString, routeTripIds, routeTrips, runsOn } from './decode'
import { cleanHeadsign, covers, dayNumber, localDate, serviceBase, type RouteBook, type ScheduleData } from './engine'
import { scheduleEngine, storedScheduleLoaded, useSchedule } from './store'

/**
 * The timetable view's data: scheduled times only (no realtime), from the offline schedule; the API answers for stops the
 * schedule lacks. Mirrors iOS (`ScheduleEngine.timetable`, `ScheduleStore.timetable`, the grouping in StopTimetable.swift).
 */
export type ScheduleTimetableEntry = {
  tripId: string
  serviceDate: string
  departure: Date
  headsign: string | null
  accessible: boolean
}

const dateOfDay = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)
/** Budapest calendar day of an instant, in days since 1970-01-01 */
export const localDay = (at: Date | number) => dayNumber(localDate(+at))
/** Noon of a day (for naming it) */
export const dayNoon = (day: number) => new Date(serviceBase(dateOfDay(day)) + 12 * 3_600_000)

/**
 * Scheduled calls of a line (all its variants) at a stop on these service days (days since 1970-01-01), by time,
 * without realtime.
 */
export function scheduleTimetable(data: ScheduleData, book: RouteBook, q: { stopId: string; routeId: string; days: number[] }): ScheduleTimetableEntry[] {
  const n = data.stopNumber.get(q.stopId)
  if (n === undefined) return []
  const ids = new Set(book.routeVariants(q.routeId))
  const out: ScheduleTimetableEntry[] = []
  const calls = (data.atStop.get(n) ?? []).filter((c) => ids.has(c.route.routeId))
  // Trips that end here don't depart: left out, unless nothing else comes
  const leaving = calls.filter((c) => c.pos < c.route.patterns[c.pattern].stops.length - 1)
  for (const { route, pattern, pos } of leaving.length ? leaving : calls) {
    const p = route.patterns[pattern]
    const { profiles, trips } = routeTrips(route)
    const tripIds = routeTripIds(route)
    const headsign = cleanHeadsign(routeString(route, p.stopHeadsigns[pos]) ?? routeString(route, p.headsign))
    for (const t of trips.byPattern[pattern] ?? []) {
      const seconds = trips.start[t] + profiles.dep[trips.profile[t]][pos]
      for (const day of q.days) {
        if (!runsOn(data.calendar, trips.service[t], day)) continue
        const serviceDate = dateOfDay(day)
        out.push({ tripId: tripIds[t], serviceDate, departure: new Date(serviceBase(serviceDate) + seconds * 1000), headsign, accessible: p.wheelchair === 1 })
      }
    }
  }
  return out.sort((a, b) => +a.departure - +b.departure || (a.tripId < b.tripId ? -1 : a.tripId > b.tripId ? 1 : 0))
}

/** One line's scheduled calls at a stop from the stored schedule; null when it can't answer (the API then). */
export function scheduleTimetableNow(stopId: string, routeId: string, days: number[]): ScheduleTimetableEntry[] | null {
  const engine = scheduleEngine()
  // The calendar must reach the day asked for (the middle one: its neighbours are for trips around midnight)
  if (!engine || !days.length) return null
  if (!covers(engine.data, [stopId], serviceBase(dateOfDay(days[days.length >> 1])) + 12 * 3_600_000).length) return null
  return scheduleTimetable(engine.data, engine.book, { stopId, routeId, days })
}

/** One line at one stop: what a timetable is asked for */
export type TimetableSource = { route: RouteRef; stopId: string }
export type TimetableChip = ScheduleTimetableEntry & TimetableSource

async function loadTimetable(s: TimetableSource, days: number[]): Promise<ScheduleTimetableEntry[]> {
  await storedScheduleLoaded()
  const local = scheduleTimetableNow(s.stopId, s.route.routeId, days)
  if (local) return local
  const range = { start: dateOfDay(days[0]), end: dateOfDay(days[days.length - 1]) }
  const data = await gql<Timetable>(TIMETABLE_QUERY, { stopId: s.stopId, routeId: s.route.routeId, range })
  // The API's times carry the delay: taken off again
  return data.timetable.map((e) => ({
    tripId: e.tripId,
    serviceDate: e.serviceDate ?? localDate(Date.parse(e.departure)),
    departure: new Date(Date.parse(e.departure) - (e.departureDelay ?? 0) * 1000),
    headsign: e.headsign,
    accessible: e.wheelchairAccessible === 'AVAILABLE',
  }))
}

/**
 * The scheduled times of these lines around `day` (the service day before too: its trips after midnight belong to this
 * date; and the next, shown when little is left of today), in time order. Partial results are kept: `failed` only when
 * nothing loaded.
 */
export function useScheduleTimetable(sources: TimetableSource[], day: number) {
  const { version } = useSchedule()
  const queries = useQueries({
    queries: sources.map((s) => ({
      // Scheduled times only change with the day and the schedule's version
      queryKey: ['schedule-timetable', s.route.routeId, s.stopId, day, version],
      queryFn: () => loadTimetable(s, [day - 1, day, day + 1]),
      staleTime: 3_600_000,
    })),
  })
  const entries: TimetableChip[] = []
  queries.forEach((q, i) => {
    for (const e of q.data ?? []) entries.push({ ...e, ...sources[i] })
  })
  entries.sort((a, b) => +a.departure - +b.departure)
  return {
    entries,
    pending: queries.some((q) => q.isPending),
    failed: queries.length > 0 && queries.every((q) => q.isError),
    retry: () => queries.forEach((q) => void q.refetch()),
    /** Changes when any line's data does (for memoising what is built from `entries`) */
    stamp: queries.map((q) => q.dataUpdatedAt).join(),
  }
}

// ---- grouping, as StopTimetable.swift

/** Show tomorrow as well when fewer than this many departures are left today */
const FEW_LEFT_TODAY = 8

export type TimetableHour = { hour: string; chips: TimetableChip[] }
export type TimetableSection = { day: number; hours: TimetableHour[]; hidden: number }

/** How many hour rows to show by default: at least 4, and more while they hold fewer than 12 departures */
function hourWindow(hours: TimetableHour[]): number {
  let shown = 0
  let chips = 0
  for (const h of hours) {
    if (shown >= 4 && chips >= 12) break
    shown++
    chips += h.chips.length
  }
  return shown
}

/**
 * The day sections to draw. A picked later day shows whole. Today starts at the current hour (`earlier`: the hours before
 * it too) and shows a window of hours (`fullDay`: all of them; `hidden` says how many more there are), with tomorrow
 * under it when little is left of today.
 */
export function timetableSections(entries: TimetableChip[], o: { now: Date; day: number; earlier: boolean; fullDay: boolean }): TimetableSection[] {
  const today = localDay(o.now)
  // Budapest's offset is whole hours, so every time within one clock hour has the same day and hour: one Intl call per
  // hour instead of several per departure (thousands at a busy stop, on every tick)
  const seen = new Map<number, { day: number; hour: string }>()
  const at = (d: Date) => {
    const k = Math.floor(d.getTime() / 3_600_000)
    let v = seen.get(k)
    if (!v) seen.set(k, (v = { day: localDay(d), hour: localParts(d).hour }))
    return v
  }
  const hoursOf = (day: number): TimetableHour[] => {
    const hours = new Map<string, TimetableChip[]>()
    for (const e of entries) {
      const { day: d, hour: h } = at(e.departure)
      if (d !== day) continue
      const list = hours.get(h)
      if (list) list.push(e)
      else hours.set(h, [e])
    }
    return [...hours.keys()].sort().map((hour) => ({ hour, chips: hours.get(hour)! }))
  }
  if (o.day !== today) return [{ day: o.day, hours: hoursOf(o.day), hidden: 0 }]
  const currentHour = localParts(o.now).hour
  const leftToday = entries.filter((e) => e.departure >= o.now && at(e.departure).day === today).length
  // Tomorrow too when little is left of today: few departures, or fewer than 4 hours of the day (times after midnight)
  const enough = leftToday >= FEW_LEFT_TODAY && +currentHour <= 20
  return (enough ? [today] : [today, today + 1]).map((day) => {
    const all = hoursOf(day)
    const ahead = day === today ? all.filter((h) => h.hour >= currentHour) : all
    const window = o.fullDay ? ahead.length : hourWindow(ahead)
    const before = day === today && o.earlier ? all.filter((h) => h.hour < currentHour) : []
    return { day, hours: [...before, ...ahead.slice(0, window)], hidden: ahead.length - window }
  })
}
