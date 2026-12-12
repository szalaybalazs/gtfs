import { useQuery } from '@tanstack/react-query'
import { ALERTS_QUERY, gql, type Alert } from './api'
import { useT } from './i18n'

/**
 * Every service change BKK has out, for the alerts page opened from Settings (no line or stop to ask for).
 * `useAlerts` asks nothing without a line or a stop (a card with none has no alerts); the server answers with all of them.
 */
export function useAllAlerts(enabled = true) {
  const { locale: lang } = useT()
  return useQuery({
    queryKey: ['alerts', 'all', lang],
    queryFn: () => gql<{ alerts: Alert[] }>(ALERTS_QUERY, { routeIds: [], stopIds: [], lang }),
    enabled,
    staleTime: 5 * 60_000,
  })
}
