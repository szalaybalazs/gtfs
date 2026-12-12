import { useMemo } from 'react'
import type { RouteRef, RouteSummary } from './api'
import { CATEGORIES, categoryOf, replacesCategory, type Category } from './categories'
import { hex } from './geo'
import type { TFunction } from './i18n'
import { score } from './search'
import { rank } from './usage'
import { useAllRoutes } from './useAllRoutes'

/**
 * The Routes page's model (web and Android): every line by BKK's categories, the search, and the filter chips' colours.
 * The markup is each app's.
 */

export type CategoryKey = Category['key']

/** The category a line is listed and filtered under: replacement buses count as part of the tram / metro they replace */
const groupOf = (r: RouteRef) => replacesCategory(r) ?? categoryOf(r).key

export type RouteGroup = { category: Category; routes: RouteSummary[]; replacements: RouteSummary[] }

/**
 * Every line (the offline schedule's at once, merged with the API's when they come), cut to a category and a search.
 * - `routes`: the lines left; with a search, best first (accents ignored, fuzzy, lines opened often first).
 * - `groups`: those in BKK's order (metro, tram, trolleybus, bus, night, boat, HÉV, train, Volán), each with the replacement
 *   buses that stand in for its lines listed apart; empty categories left out.
 */
export function useRoutesList(search: string, category: CategoryKey | null) {
  const { routes: all, query, pending, error } = useAllRoutes()
  const routes = useMemo(() => {
    const inCategory = all.filter((r) => !category || groupOf(r) === category)
    if (!search.trim()) return inCategory
    return rank(inCategory, search, (r) => [r.shortName ?? '', r.desc ?? '', r.longName ?? ''], (r) => `route:${r.routeId}`, score)
  }, [all, search, category])
  const groups = useMemo<RouteGroup[]>(
    () =>
      CATEGORIES.map((c) => ({
        category: c,
        routes: routes.filter((r) => categoryOf(r).key === c.key && !replacesCategory(r)),
        replacements: routes.filter((r) => replacesCategory(r) === c.key),
      })).filter((g) => g.routes.length + g.replacements.length > 0),
    [routes],
  )
  return { all, query, pending, error, routes, groups, searching: !!search.trim() }
}

/** Search results shown: the best ones only */
export const BEST_MATCHES = 40

export type CategoryChip = {
  category: Category
  /** The chip's colour when it is the chosen one */
  color: string
  /** Metro lines each have their own colour: chosen, the chip runs through all of them (BKK's yellow, red, blue, green) */
  stripes: string[] | null
}

/**
 * The "Metro · Tram · …" filter chips for these lines: the types among them (and `keep`, e.g. the chosen one even when it
 * has no lines left). A type takes its lines' own badge colour (the bright BKK yellow for trams) when most of its lines
 * share one; otherwise its pictogram colour.
 */
export function categoryChips(routes: RouteRef[], keep?: CategoryKey | null): CategoryChip[] {
  const counts = new Map<string, Map<string, number>>()
  for (const r of routes) {
    if (!r.color || replacesCategory(r)) continue
    const key = categoryOf(r).key
    const m = counts.get(key) ?? new Map<string, number>()
    m.set(r.color, (m.get(r.color) ?? 0) + 1)
    counts.set(key, m)
  }
  const shared = new Map<string, string>()
  for (const [k, m] of counts) {
    const [color, n] = [...m].sort((a, b) => b[1] - a[1])[0]
    const total = [...m.values()].reduce((a, b) => a + b, 0)
    if (n / total > 0.6) shared.set(k, hex(color, '#000000'))
  }
  const metro = [
    ...new Set(
      routes
        .filter((r) => r.type === 'SUBWAY' && !replacesCategory(r) && r.color)
        .sort((a, b) => (a.shortName ?? '').localeCompare(b.shortName ?? ''))
        .map((r) => hex(r.color, '#000000')),
    ),
  ]
  return CATEGORIES.filter((c) => c.key === keep || routes.some((r) => groupOf(r) === c.key)).map((category) => {
    const stripes = category.key === 'metro' && metro.length > 1 ? metro : null
    return { category, color: stripes ? '#000000' : (shared.get(category.key) ?? category.color), stripes }
  })
}

/** Black or white text, whichever reads better on this background colour (#rrggbb) */
export function onColor(bg: string) {
  const h = bg.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.6 ? '#000000' : '#ffffff'
}

// ---- Several lines picked on the Routes page: the stop groups they share (the Lines page)

/** The Lines page for these lines (the same path in both apps) */
export const linesUrl = (routeIds: string[]) => `/lines?ids=${routeIds.map(encodeURIComponent).join(',')}`

/** Departures of several lines at one stop group; `root` is the app's stop group page (`/stations` on the web, `/station` on Android) */
export const stationLinesUrl = (root: string, stationId: string, routeIds: string[]) => `${root}/${encodeURIComponent(stationId)}?lines=${routeIds.map(encodeURIComponent).join(',')}`

/** "Same platform" when one platform serves every line, else how many stops they're spread over */
export function platformNote(stops: { routes?: ({ routeId: string } | null)[] | null }[], routes: RouteRef[], t: TFunction) {
  const ids = new Set(routes.map((r) => r.routeId))
  const used = stops.filter((s) => (s.routes ?? []).some((r) => r && ids.has(r.routeId)))
  const together = used.some((s) => routes.every((r) => (s.routes ?? []).some((x) => x?.routeId === r.routeId)))
  if (together) return t('lines.samePlatform')
  return t('lines.differentPlatforms', { n: used.length })
}
