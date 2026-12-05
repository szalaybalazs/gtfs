import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { gql, ROUTES_QUERY, type RouteSummary, type RoutesPage } from './api'
import { compareLines } from './categories'
import { useScheduleRoutes } from './schedule/store'

/**
 * Every line for the Lines page: the offline schedule's at once (offline too), the API's (with descriptions and flags) when
 * they come. The API lists BKK's, MÁV's suburban and Volán lines; lines only the offline schedule has (HÉV) stay.
 */
export function useAllRoutes() {
  // Every line in one request (a few hundred small rows), so the page renders once instead of growing page by page
  const query = useQuery({
    queryKey: ['routes', 'all'],
    queryFn: () => gql<RoutesPage>(ROUTES_QUERY, { limit: 1000, page: 0 }),
    staleTime: 60 * 60_000,
  })
  const local = useScheduleRoutes()
  const routes = useMemo<RouteSummary[]>(() => {
    const api = query.data?.routes.data ?? []
    const ids = new Set(api.map((r) => r.routeId))
    const extra = local
      .filter((r) => !ids.has(r.routeId))
      .map((r): RouteSummary => ({ routeId: r.routeId, shortName: r.shortName, color: r.color, textColor: r.textColor, type: r.type ?? null, longName: null, desc: null }))
    return [...api, ...extra].sort(compareLines)
  }, [query.data, local])
  // Pending/error only matter while there is nothing to show
  return { routes, query, pending: query.isPending && routes.length === 0, error: query.isError && routes.length === 0 }
}
