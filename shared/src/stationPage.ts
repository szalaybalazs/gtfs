import type { Departure, RouteRef, Station, StopSummary } from './api'
import { comparePlatforms, isTerminusPlatform } from './categories'
import { towardsOf, type FavoriteDraft } from './favorites'

type Platform = NonNullable<Station['stops']>[number]
const isRoute = <R>(r: R | null | undefined): r is R => r != null

/**
 * What a stop group page shows, from the group and its params:
 * - `from`: the platform you arrived at (narrows the departures), may be any of its stop ids
 * - `lineIds`: several lines picked together (Routes → long-press → Shared stops)
 */
export function stationModel(station: Station | null | undefined, stationId: string, from: string | null, lineIds: string[]) {
  const lineSet = new Set(lineIds)
  const multi = lineIds.length > 0
  const servesLines = (s: { routes?: ({ routeId: string } | null)[] | null }) => !multi || (s.routes ?? []).some((r) => r && lineSet.has(r.routeId))
  const platforms = (station?.stops ?? []).filter((s) => (s.routes ?? []).some(Boolean) && servesLines(s))
  const selectedLines = multi ? (station?.routes ?? []).filter((r): r is NonNullable<typeof r> => !!r && lineSet.has(r.routeId)) : []
  const fromPlatform = platforms.find((s) => s.stopId === from) ?? station?.stops?.find((s) => s.stopId === from)

  // As on iOS: one platform, or picked lines, can also be read as a timetable (view=timetable)
  const timetableLines = (fromPlatform ? [fromPlatform] : multi ? platforms : []).flatMap((s) =>
    (s.routes ?? []).filter((r): r is NonNullable<typeof r> => !!r && (!multi || lineSet.has(r.routeId))).map((route) => ({ route, stopId: s.stopId })),
  )

  const favStop = fromPlatform ?? (platforms.length === 1 ? platforms[0] : undefined)
  // (a platform the stop no longer has: nothing to save, rather than the whole stop in its place)
  const favoriteOptions: FavoriteDraft[] = from && !fromPlatform ? [] : multi
    ? station && selectedLines.length > 0
      ? [
          {
            kind: 'lines' as const,
            routes: selectedLines,
            stationId: station.stationId,
            stopIds: fromPlatform ? [fromPlatform.stopId] : platforms.map((p) => p.stopId),
            from: fromPlatform?.stopId ?? null,
            name: fromPlatform?.name ?? station.name,
            headsigns: fromPlatform?.headsigns ?? [],
          },
        ]
      : []
    : favStop
      ? stopFavoriteOptions(favStop, station?.stationId ?? stationId)
      : // A whole stop group: saved as itself (opens this page as it is, no line filter); its card follows the group's current lines
        station && station.routes.some(Boolean)
        ? [
            {
              kind: 'station' as const,
              stationId: station.stationId,
              name: station.name,
              stopIds: platforms.map((p) => p.stopId),
              routes: station.routes.filter((r): r is NonNullable<typeof r> => !!r),
            },
          ]
        : []

  // A stop group served by a single line gains nothing from the per-line board (it would cap that line at 4 times)
  const singleLine = (station?.routes ?? []).filter(Boolean).length <= 1
  return {
    multi,
    lineSet,
    servesLines,
    platforms,
    selectedLines,
    fromPlatform,
    timetableLines,
    canTimetable: timetableLines.length > 0,
    favoriteOptions,
    /** The per-line board is offered: a whole group (no platform, no picked lines) with more than one line */
    canBoard: !from && !multi && !singleLine,
    /** A terminus platform: nothing departs, so it always shows arrivals */
    terminus: !!fromPlatform && (fromPlatform.headsigns ?? []).length === 0 && (fromPlatform.routes ?? []).some(Boolean),
    /** Departures are asked from these stops: the selected one, or every platform of the group */
    ids: from ? [from] : platforms.map((s) => s.stopId),
    /** Lines for the alerts banner */
    alertRouteIds: multi ? lineIds : ((fromPlatform?.routes ?? station?.routes ?? []) as (RouteRef | null)[]).filter(isRoute).map((r) => r.routeId),
    alertStopIds: fromPlatform ? [fromPlatform.stopId] : platforms.map((p) => p.stopId),
  }
}

/** One platform's favourite options: the stop with all its lines, then each line from it */
export function stopFavoriteOptions(stop: Platform | (StopSummary & { routes?: (RouteRef | null)[] | null }), stationId: string): FavoriteDraft[] {
  const routes = (stop.routes ?? []).filter(isRoute) as RouteRef[]
  return [
    {
      kind: 'stop' as const,
      stopId: stop.stopId,
      stationId,
      name: stop.name ?? stop.stopId,
      headsigns: stop.headsigns ?? [],
      routes,
    },
    ...routes.map((route) => ({
      kind: 'lineStop' as const,
      route,
      stopId: stop.stopId,
      stationId,
      stopName: stop.name ?? stop.stopId,
      // Where it goes from this platform
      headsign: towardsOf(stop.headsigns),
    })),
  ]
}

/** Rows that end here go unless arrivals are wanted; a trip calling at two platforms of the group shows once (its first stop here) */
export const shownStationDepartures = (departures: Departure[], arrivals: boolean) =>
  departures.filter((d, i, all) => (arrivals || !d.terminates) && all.findIndex((x) => x.tripId === d.tripId && x.serviceDate === d.serviceDate) === i)

/**
 * The "Stops here" list of a group: platforms served (by any of `lines` when given), in line order; arrival-only ones
 * only when `showTerminus` (you got here on a trip) or selected.
 */
export function stationStopsList(station: Station | null | undefined, current: string | null | undefined, lines: string[] | undefined, showTerminus: boolean) {
  return (station?.stops ?? [])
    .filter(
      (s) =>
        (s.routes ?? []).some((r) => r && (!lines?.length || lines.includes(r.routeId))) && (showTerminus || s.stopId === current || !isTerminusPlatform(s)),
    )
    .sort(comparePlatforms)
}
