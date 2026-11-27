// Runs headless (no screen): the widget's data comes from the same shared engine and stored schedule as the app.
import '../platform'
import type { RouteRef } from '@gone/shared/api'
import { favoritesNow, type Favorite } from '@gone/shared/favorites'
import { initLocale, translate, getLocale } from '@gone/shared/i18n'
import { fetchDepartures } from '@gone/shared/schedule/departures'
import { startSchedule, storedScheduleLoaded } from '@gone/shared/schedule/store'
import { snapshotStation } from '@gone/shared/stopsSnapshot'
import { Appearance } from 'react-native'
import { requestWidgetUpdate, type WidgetTaskHandlerProps } from 'react-native-android-widget'
import { DeparturesWidget, type WidgetRow } from './DeparturesWidget'

export const WIDGET_NAME = 'Departures'

type Fav = Exclude<Favorite, { kind: 'line' }>

/** What a favourite asks for (the same as the Home cards) and where its row leads */
function request(fav: Fav) {
  const station = fav.kind === 'station' ? snapshotStation(fav.stationId) : null
  const stopIds =
    fav.kind === 'lineStop' || fav.kind === 'stop'
      ? [fav.stopId]
      : fav.kind === 'lines'
        ? fav.stopIds
        : (station?.stops?.filter((s) => (s.routes ?? []).some(Boolean)).map((s) => s.stopId) ?? fav.stopIds)
  const routes: RouteRef[] = fav.kind === 'lineStop' ? [fav.route] : fav.kind === 'station' && station ? station.routes.filter((r): r is RouteRef => !!r) : fav.routes
  const routeIds = fav.kind === 'lineStop' || fav.kind === 'lines' ? routes.map((r) => r.routeId) : null
  const query = new URLSearchParams()
  if (fav.kind === 'lineStop' || fav.kind === 'stop') query.set('from', fav.stopId)
  if (fav.kind === 'lines') {
    query.set('lines', fav.routes.map((r) => r.routeId).join(','))
    if (fav.from) query.set('from', fav.from)
  }
  const title = fav.kind === 'lineStop' ? fav.stopName : fav.kind === 'station' ? (station?.name ?? fav.name) : fav.name
  const towards = fav.kind === 'lineStop' ? fav.headsign : fav.kind === 'station' ? null : fav.headsigns.join(' / ') || null
  return { stopIds, routes, routeIds, title, towards, uri: `budapestgone://station/${encodeURIComponent(fav.stationId)}${query.size ? `?${query}` : ''}` }
}

async function rows(): Promise<WidgetRow[]> {
  startSchedule()
  await storedScheduleLoaded()
  const favs = favoritesNow().filter((f): f is Fav => f.kind !== 'line').slice(0, 2)
  const locale = getLocale()
  return Promise.all(
    favs.map(async (fav) => {
      const r = request(fav)
      let departures: WidgetRow['departures'] = []
      try {
        departures = (await fetchDepartures({ stopIds: r.stopIds, routeIds: r.routeIds, limit: 16, hours: 3 })).departures
      } catch {
        // No schedule and no connection: the row shows its lines only
      }
      return { title: r.title, subtitle: r.towards ? translate(locale, 'common.towards', { to: r.towards }) : null, uri: r.uri, departures, routes: r.routes }
    }),
  )
}

async function render() {
  initLocale()
  return (
    <DeparturesWidget
      rows={await rows()}
      updated={new Date()}
      dark={Appearance.getColorScheme() === 'dark'}
      empty={translate(getLocale(), 'home.empty')}
    />
  )
}

export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
      props.renderWidget(await render())
      break
    case 'WIDGET_CLICK':
      if (props.clickAction === 'REFRESH') props.renderWidget(await render())
      break
    default:
      break
  }
}

/** Redraw the widgets now (the app calls this when it goes to the background, so they show the latest favourites) */
export function refreshWidgets() {
  void requestWidgetUpdate({ widgetName: WIDGET_NAME, renderWidget: () => render() }).catch(() => {})
}
