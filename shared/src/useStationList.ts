import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { gql, STATIONS_QUERY, type Station, type StationsPage } from './api'
import { platform } from './platform'
import { score } from './search'
import { nearestStations, searchStations, stationCount, useStopsSnapshot } from './stopsSnapshot'
import { rank } from './usage'

const PAGE_SIZE = 30

/**
 * Every stop group for the Stops tab: nearest first (as stored when there's no position), searchable by name, a page at a
 * time. From the stops snapshot when it is loaded, else from the API. `search` is debounced here.
 */
export function useStationList(search: string) {
  const [debounced, setDebounced] = useState(search.trim())
  useEffect(() => {
    const id = setTimeout(() => setDebounced(search.trim()), 250)
    return () => clearTimeout(id)
  }, [search])
  const snapshot = useStopsSnapshot()
  const local = snapshot.ready
  const location = platform().useGeolocation(true)
  const here = location.coords
  const [shown, setShown] = useState(PAGE_SIZE)
  useEffect(() => setShown(PAGE_SIZE), [debounced])
  const localList = useMemo((): { station: Station; distance?: number }[] => {
    if (!local) return []
    if (!debounced && here) return nearestStations(here.lat, here.lon, shown)
    return searchStations(debounced).map((station) => ({ station }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local, debounced, here, debounced || !here ? 0 : shown, snapshot.stations])
  // Not listed alphabetically first only to jump to nearest once you're found
  const locating = local && !debounced && !here && location.loading

  const query = useInfiniteQuery({
    queryKey: ['stations', debounced],
    queryFn: ({ pageParam }) => gql<StationsPage>(STATIONS_QUERY, { limit: PAGE_SIZE, page: pageParam, search: debounced || null }),
    initialPageParam: 0,
    getNextPageParam: ({ stations }) => (stations.page + 1 < stations.pages ? stations.page + 1 : undefined),
    staleTime: 60 * 60_000,
    placeholderData: (prev) => prev,
    enabled: !local && !snapshot.pending,
  })
  const apiStations = useMemo(() => {
    const list = (query.data?.pages.flatMap((p) => p.stations.data) ?? []).filter((s) => s.routes.length > 0)
    // The server ranks by text match; stops you open often move up
    return debounced ? rank(list, debounced, (s) => [s.name], (s) => `station:${s.stationId}`, score) : list
  }, [query.data, debounced])

  // The snapshot holds every stop group: hand it out a screenful at a time
  const stations: { station: Station; distance?: number }[] = locating ? [] : local ? localList.slice(0, shown) : apiStations.map((station) => ({ station }))
  const hasNextPage = local ? shown < (!debounced && here ? stationCount() : localList.length) : !!query.hasNextPage
  const isFetchingNextPage = !local && query.isFetchingNextPage
  const fetchNextPage = () => (local ? setShown((n) => n + PAGE_SIZE) : void query.fetchNextPage())
  return {
    stations,
    debounced,
    local,
    locating,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    /** Only meaningful without the snapshot (API pages) */
    isPending: !local && query.isPending,
    isError: !local && query.isError,
    refetch: () => void query.refetch(),
    location,
  }
}
