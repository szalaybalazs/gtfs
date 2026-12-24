import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Departure, Departures } from './api'
import { departuresViaApi, mergeDepartures, offlinePartNow, splitStops } from './schedule/departures'
import { useActive } from './platform'
import { KEEP_MS } from './schedule/realtime'
import { storedScheduleLoaded, useSchedule } from './schedule/store'
import { myTurn } from './slices'
import { REFRESH_MS } from './useTimetable'

/** What the pages read of the query: a refresh going out or coming back with the same rows draws nothing */
const SHOWN: (keyof UseQueryResult)[] = ['data', 'isPending', 'isError']
const rowsOnly = (d: Departures): Departures => ({ departures: d.departures })

/**
 * Next departures from any of the stops, across all routes.
 * Stops the offline schedule has are answered on the device at once (realtime deltas applied when they come, never
 * waited for, never replaced by the API when /realtime fails); stops of other operators (Volán/MÁV, in mixed stop
 * groups) come from the API in a second query and are merged in when they arrive. If that one fails, the offline part
 * keeps showing (with the last good API rows).
 * `atLeast`: with fewer departures than this in the next hours, the next ones after that (sparse trains, the next morning).
 * `hours`: how far ahead to look (1 to 6; 3 when not given).
 * `aged` false: without `updated` (how old the live times are), so an answer with the same rows draws nothing (Home's cards).
 */
export function useDepartures(
  stopIds: string[],
  { limit = 20, enabled = true, after = null as Date | null, routeIds = null as string[] | null, arrivals = false, perLine = null as number | null, atLeast = 0, hours = null as number | null, aged = true } = {},
) {
  const ids = [...stopIds].sort()
  const afterIso = after?.toISOString() ?? null
  const vars = { stopIds: ids, routeIds, limit, after: afterIso, arrivals, perLine, atLeast, ...(hours ? { hours } : {}) }
  const qc = useQueryClient()
  const queryKey = ['departures', ids, routeIds, limit, afterIso, arrivals, perLine, atLeast, hours]
  const active = useActive()
  const query = useQuery({
    // A page that isn't in front neither polls nor redraws; back in front it asks again at once (staleTime)
    subscribed: active,
    staleTime: 5_000,
    queryKey,
    notifyOnChangeProps: SHOWN,
    select: aged ? undefined : rowsOnly,
    // From the offline schedule when it is loaded (its stops only), else the API (all stops). The schedule answers at once
    // with the deltas at hand (the last ones while a new answer is out, so a refresh never drops back to schedule only);
    // when newer deltas arrive the rows are worked out again and replace these (rows move, leave or join, animated).
    queryFn: async () => {
      await storedScheduleLoaded()
      // (the first answers are drawn together; later ones have rows on the screen already and need not hold up a tap)
      if (qc.getQueryData(queryKey)) await myTurn()
      const part = offlinePartNow(vars)
      if (!part) return departuresViaApi(vars)
      void part.pending?.then(myTurn).then(() => {
        const again = offlinePartNow(vars, false)
        if (again) qc.setQueryData(queryKey, again.data)
      })
      return part.data
    },
    enabled: enabled && ids.length > 0,
    refetchInterval: REFRESH_MS,
    placeholderData: (prev) => prev,
  })
  // Switch to the offline schedule as soon as it is loaded (or a new version is), not at the next refresh
  const { ready, version } = useSchedule()
  const { refetch } = query
  // Only on a change: at mount the query's own fetch already answers (asking again then cancelled it and worked the rows
  // out a second time, for every card on Home)
  const loaded = useRef({ ready, version })
  useEffect(() => {
    if (loaded.current.ready === ready && loaded.current.version === version) return
    loaded.current = { ready, version }
    if (ready && enabled && ids.length > 0) void refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, version])

  // The other operators' stops of a mixed group (none while the schedule isn't loaded: the main query asks the API for all)
  const split = ready ? splitStops(ids, afterIso) : null
  const rest = split && split.covered.length > 0 && split.rest.length > 0 ? split.rest : null
  // What the rows were asked with, the limit aside: rows kept while a request is out must come from the same settings
  const settings = JSON.stringify([routeIds, afterIso, arrivals, perLine])
  const restQuery = useQuery({
    subscribed: active,
    staleTime: 5_000,
    // (a list left and opened again shows its last rows at once, for as long as live times are kept)
    gcTime: KEEP_MS,
    queryKey: ['departures-api', rest, routeIds, limit, afterIso, arrivals, perLine, atLeast, hours],
    queryFn: () => departuresViaApi({ ...vars, stopIds: rest! }),
    enabled: enabled && !!rest,
    refetchInterval: REFRESH_MS,
    placeholderData: (prev, q) => {
      const k = q?.queryKey
      return k && JSON.stringify([k[2], k[4], k[5], k[6]]) === settings ? prev : undefined
    },
  })

  // Until the API part has answered, keep the rows for those stops shown last (no gap while switching to the offline part)
  const shown = useRef<{ settings: string; rows: Departure[] } | null>(null)
  const data = useMemo((): Departures | undefined => {
    if (!rest || !query.data) return query.data
    const restSet = new Set(rest)
    const kept = shown.current?.settings === settings ? shown.current.rows.filter((d) => restSet.has(d.stopId)) : []
    const restRows = restQuery.data?.departures ?? kept
    return { departures: mergeDepartures([query.data.departures, restRows], vars), updated: query.data.updated }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data, restQuery.data, rest?.join(','), settings, limit])
  useEffect(() => {
    shown.current = data ? { settings, rows: data.departures } : null
  }, [data, settings])
  return { ...query, data }
}

/**
 * How many departures to fetch so a list of `show` rows never runs short:
 * two spare, plus one for each departure about to drop out (leaving within a
 * minute, or gone less than 35 s ago and still counting down), at most 5.
 * With a chosen time (`fixed`) nothing drops out, so it's just show + 2.
 * Re-checked every few seconds against the data on screen.
 */
export function useSteadyLimit(show: number, departures: { departure: string }[] | undefined, fixed = false) {
  const [soon, setSoon] = useState(0)
  useEffect(() => {
    if (fixed) return
    const count = () => {
      const now = Date.now()
      const n = (departures ?? []).filter((d) => {
        const dt = new Date(d.departure).getTime() - now
        return dt > -35_000 && dt < 60_000
      }).length
      setSoon(Math.min(n, 5))
    }
    count()
    const id = setInterval(count, 5_000)
    return () => clearInterval(id)
  }, [departures, fixed])
  // Safety net against refetch loops: the limit only moves in steps of 5 and never past twice `show`,
  // so however the counts move, the query key can only take a few values
  const wanted = show + 2 + (fixed ? 0 : soon)
  return Math.min(Math.ceil(wanted / 5) * 5, show * 2)
}
