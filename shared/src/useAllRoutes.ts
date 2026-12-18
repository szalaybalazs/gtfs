import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { gql, ROUTES_QUERY, type RouteSummary, type RoutesPage } from './api'
import { compareLines } from './categories'
import { useScheduleRoutes, useScheduleRoutesList } from './schedule/store'

/**
 * Every line for the Lines page, from the stored schedule's own list (schedule/routes: the rows of the API's `routes` query,
 * built by the same code at import), with no request (T-30). A schedule from before that file: the packs' lines at once, the
 * API's (with descriptions and flags) when they come. Lines only the packs have stay either way.
 */
export function useAllRoutes() {
  // Every line in one request (a few hundred small rows), so the page renders once instead of growing page by page
  const stored = useScheduleRoutesList()
  const query = useQuery({
    enabled: !stored,
    queryKey: ['routes', 'all'],
    queryFn: () => gql<RoutesPage>(ROUTES_QUERY, { limit: 1000, page: 0 }),
    staleTime: 60 * 60_000,
  })
  const local = useScheduleRoutes()
  const routes = useMemo<RouteSummary[]>(() => {
    const api = stored ?? query.data?.routes.data ?? []
    const ids = new Set(api.map((r) => r.routeId))
    const extra = local
      .filter((r) => !ids.has(r.routeId))
      .map((r): RouteSummary => ({ routeId: r.routeId, shortName: r.shortName, color: r.color, textColor: r.textColor, type: r.type ?? null, longName: null, desc: null }))
    return [...api, ...extra].sort(compareLines)
  }, [stored, query.data, local])
  // Pending/error only matter while there is nothing to show
  return { routes, query, pending: !stored && query.isPending && routes.length === 0, error: !stored && query.isError && routes.length === 0 }
}
