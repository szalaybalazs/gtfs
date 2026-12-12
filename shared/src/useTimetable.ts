import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useActive } from './platform'
import { gql, TIMETABLE_QUERY, type Timetable } from './api'

/** Departure lists work their rows out again this often (from the device's schedule and `/realtime`; as iOS) */
export const REFRESH_MS = 10_000
/** A trip's page asks the API (a Lambda) for its times this often */
export const TRIP_REFRESH_MS = 15_000

/** Timetable for one stop on one route. Shared cache, so several components can use it. */
export function useTimetable(routeId: string, stopId: string) {
  const active = useActive()
  return useQuery({
    subscribed: active,
    queryKey: ['timetable', routeId, stopId],
    queryFn: () => gql<Timetable>(TIMETABLE_QUERY, { routeId, stopId }),
    refetchInterval: REFRESH_MS,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === routeId ? prev : undefined),
  })
}

export function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => new Date())
  const active = useActive()
  useEffect(() => {
    if (!active) return
    // At once too: back on a page that was covered, its clock is current
    setNow(new Date())
    const id = setInterval(() => setNow(new Date()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs, active])
  return now
}
