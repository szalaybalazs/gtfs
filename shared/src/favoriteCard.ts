import type { RouteRef } from './api'
import type { FavoriteDraft } from './favorites'
import { useT } from './i18n'
import { FAVORITE_HOURS } from './lookAhead'
import { snapshotStation, useStopsSnapshot } from './stopsSnapshot'
import { useDepartures } from './useDepartures'
import { useLastDeparture } from './useLastDeparture'

/**
 * A favourite as its card: which stops and lines it asks for, its title and where it leads. One place for the web's and
 * Android's Home cards and the Android widget (iOS: `Favorite.makeRequest`, FavoriteRequests.swift).
 */

/** A favourite with departures: every kind but the Lines card (a saved one, or one about to be saved) */
export type DepartureFavorite = Exclude<FavoriteDraft, { kind: 'line' }>

/** With nothing in the next hours, a card still shows the next few departures (sparse trains, the next morning) */
export const FAVORITE_AT_LEAST = 3

/** Where a card leads: a line's page at a stop, or a stop group (one platform of it, or some lines there) */
export type FavoriteLink = { page: 'route'; routeId: string; stopId: string } | { page: 'station'; stationId: string; from?: string; lines?: string[] }

/**
 * What a favourite asks for and says. A stop group takes its platforms and lines from the stops snapshot as they are now
 * (the saved ones until it is loaded): call again when the snapshot arrives (`useStopsSnapshot`, `storedStopsLoaded`).
 * `towards`: the saved direction(s); null when there is none to say.
 */
export function favoriteRequest(fav: DepartureFavorite) {
  const station = fav.kind === 'station' ? snapshotStation(fav.stationId) : null
  const stopIds =
    fav.kind === 'lineStop' || fav.kind === 'stop'
      ? [fav.stopId]
      : fav.kind === 'lines'
        ? fav.stopIds
        : (station?.stops?.filter((s) => (s.routes ?? []).some(Boolean)).map((s) => s.stopId) ?? fav.stopIds)
  const routes: RouteRef[] = fav.kind === 'lineStop' ? [fav.route] : fav.kind === 'station' && station ? station.routes.filter((r): r is RouteRef => !!r) : fav.routes
  // Only these lines' departures; null: whatever leaves from the stops
  const routeIds = fav.kind === 'lineStop' || fav.kind === 'lines' ? routes.map((r) => r.routeId) : null
  const link: FavoriteLink =
    fav.kind === 'lineStop'
      ? { page: 'route', routeId: fav.route.routeId, stopId: fav.stopId }
      : fav.kind === 'stop'
        ? { page: 'station', stationId: fav.stationId, from: fav.stopId }
        : fav.kind === 'lines'
          ? { page: 'station', stationId: fav.stationId, lines: fav.routes.map((r) => r.routeId), ...(fav.from ? { from: fav.from } : {}) }
          : { page: 'station', stationId: fav.stationId }
  return {
    stopIds,
    routes,
    routeIds,
    /** Rows asked for: one line needs few, a stop with many lines more */
    limit: fav.kind === 'lineStop' ? 8 : fav.kind === 'lines' ? 30 : 40,
    title: fav.kind === 'lineStop' ? fav.stopName : fav.kind === 'station' ? (station?.name ?? fav.name) : fav.name,
    towards: fav.kind === 'lineStop' ? fav.headsign : fav.kind === 'station' ? null : fav.headsigns.join(' / ') || null,
    link,
  }
}

/**
 * A link as a path under each app's own page names (`/routes` and `/stations` on the web, `/route` and `/station` on
 * Android, `budapestgone://route` and `…station` for the widget): the query is the same everywhere.
 */
export function favoritePath(link: FavoriteLink, roots: { route: string; station: string }): string {
  const id = encodeURIComponent
  if (link.page === 'route') return `${roots.route}/${id(link.routeId)}?stop=${id(link.stopId)}`
  const query = [...(link.lines ? [`lines=${id(link.lines.join(','))}`] : []), ...(link.from ? [`from=${id(link.from)}`] : [])]
  return `${roots.station}/${id(link.stationId)}${query.length ? `?${query.join('&')}` : ''}`
}

/**
 * Everything a Home card shows but its markup: the next departures (6 hours ahead, the next few of a sparse line beyond
 * that), the day's last departure when it leaves soon, title and subtitle, and what to check for service alerts.
 */
export function useFavoriteCard(fav: DepartureFavorite) {
  const t = useT()
  // A stop group's card follows the snapshot
  useStopsSnapshot()
  const { stopIds, routes, routeIds, limit, title, towards: saved, link } = favoriteRequest(fav)
  const query = useDepartures(stopIds, { limit, routeIds, atLeast: FAVORITE_AT_LEAST, hours: FAVORITE_HOURS, aged: false })
  const last = useLastDeparture(stopIds, routeIds)
  const departures = query.data?.departures ?? []
  // One line saved without a direction (older favourites): where its next departures go
  const towards = saved ?? (fav.kind === 'lineStop' ? [...new Set(departures.map((d) => d.headsign).filter(Boolean))].join(' / ') : '')
  const subtitle = towards ? t('common.towards', { to: towards }) : fav.kind === 'lines' ? t('fav.lineCount', { n: fav.routes.length }) : null
  return { title, subtitle, link, routes, departures, pending: query.isPending, last, alertsFor: { routeIds: routes.map((r) => r.routeId), stopIds } }
}
