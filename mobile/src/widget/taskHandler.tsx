// Runs headless (no screen): the widget's data comes from the same shared engine and stored schedule as the app.
import '../platform'
import { favoritePath, favoriteRequest } from '@gone/shared/favoriteCard'
import { favoritesNow, type Favorite } from '@gone/shared/favorites'
import { initLocale, translate, getLocale } from '@gone/shared/i18n'
import { fetchDepartures } from '@gone/shared/schedule/departures'
import { startSchedule, storedStopsLoaded } from '@gone/shared/schedule/store'
import { storage } from '@gone/shared/platform'
import { requestWidgetUpdate, type WidgetInfo, type WidgetTaskHandlerProps } from 'react-native-android-widget'
import { DeparturesWidget, type WidgetRow } from './DeparturesWidget'

// The widget can run with no app open
initLocale()

export const WIDGET_NAME = 'Departures'

/** What a widget can show: every favourite with departures (not the Lines card) */
export type WidgetFavorite = Exclude<Favorite, { kind: 'badges' }>
type Fav = WidgetFavorite
export const widgetFavorites = () => favoritesNow().filter((f): f is Fav => f.kind !== 'badges')

/** Most favourites a widget shows (when it is tall enough) */
export const WIDGET_MAX = 4
/** How many fit: two in the smallest widget, one more for every 46 dp */
const fitting = (height: number) => Math.max(2, Math.min(WIDGET_MAX, Math.floor((height - 40) / 46)))

// ---- Which favourites a widget shows, chosen on its configuration screen: their ids, per widget (none: the first ones)
const chosenKey = (widgetId: number) => `widget-favorites:${widgetId}`
export function chosenFor(widgetId: number): string[] {
  try {
    const ids = JSON.parse(storage.getItem(chosenKey(widgetId)) ?? '[]') as unknown
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
export const saveChosen = (widgetId: number, ids: string[]) => storage.setItem(chosenKey(widgetId), JSON.stringify(ids))

/** Where a row leads: the app's own links (as the Home cards: one line from a stop opens that line there) */
const LINKS = { route: 'budapestgone://route', station: 'budapestgone://station' }

async function rows(info: WidgetInfo): Promise<WidgetRow[]> {
  startSchedule()
  // The stops too: a stop group's row takes its platforms from them
  await storedStopsLoaded()
  const all = widgetFavorites()
  const chosen = new Set(chosenFor(info.widgetId))
  // The chosen ones that still exist, in Home's order; else the first ones
  const picked = all.filter((f) => chosen.has(f.id))
  const favs = (picked.length ? picked : all).slice(0, fitting(info.height))
  const locale = getLocale()
  return Promise.all(
    favs.map(async (fav) => {
      // What it asks for and says: the same as the Home cards
      const r = favoriteRequest(fav)
      let departures: WidgetRow['departures'] = []
      try {
        departures = (await fetchDepartures({ stopIds: r.stopIds, routeIds: r.routeIds, limit: 16, hours: 3 })).departures
      } catch {
        // No schedule and no connection: the row shows its lines only
      }
      return { title: r.title, subtitle: r.towards ? translate(locale, 'common.towards', { to: r.towards }) : null, uri: favoritePath(r.link, LINKS), departures, routes: r.routes }
    }),
  )
}

/** Both themes: the headless task can't tell the home screen's theme reliably, so Android picks the variant */
export async function renderWidget(info: WidgetInfo) {
  const data = { rows: await rows(info), updated: new Date(), empty: translate(getLocale(), 'home.empty'), none: translate(getLocale(), 'timetable.noneDay') }
  return { light: <DeparturesWidget {...data} dark={false} />, dark: <DeparturesWidget {...data} dark /> }
}

export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
      props.renderWidget(await renderWidget(props.widgetInfo))
      break
    case 'WIDGET_CLICK':
      if (props.clickAction === 'REFRESH') props.renderWidget(await renderWidget(props.widgetInfo))
      break
    case 'WIDGET_DELETED':
      storage.removeItem(chosenKey(props.widgetInfo.widgetId))
      break
    default:
      break
  }
}

/** Redraw the widgets now (the app calls this when it goes to the background, so they show the latest favourites) */
export function refreshWidgets() {
  void requestWidgetUpdate({ widgetName: WIDGET_NAME, renderWidget }).catch(() => {})
}
