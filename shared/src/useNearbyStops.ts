import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { stationsNear, useStopsSnapshot } from './stopsSnapshot'
import { gql, NEARBY_STATIONS_QUERY, type NearbyStations } from './api'
import { distance } from './geo'
import { platform } from './platform'

/** Stop groups within `radius` metres of the user that something stops at, closest first. */
export function useNearbyStations(radius: number) {
  const location = platform().useGeolocation(true)
  const { ready: local, pending } = useStopsSnapshot()
  const query = useQuery({
    queryKey: ['nearbyStations', location.coords, radius],
    queryFn: () => gql<NearbyStations>(NEARBY_STATIONS_QUERY, { ...location.coords!, radius }),
    enabled: !!location.coords && !local && !pending,
    staleTime: 5 * 60_000,
  })
  const stations = useMemo(() => {
    const here = location.coords
    if (!here) return []
    if (local) return stationsNear(here.lat, here.lon, radius)
    return (query.data?.stationsByRadius ?? [])
      .filter((s) => s.routes.length > 0)
      .map((station) => ({ station, distance: distance(here, { lat: station.lat, lon: station.lon }) }))
      .sort((a, b) => a.distance - b.distance)
  }, [query.data, location.coords, local, radius])
  // Served locally there is nothing to load or retry
  return { location, query: local ? { isPending: false, isError: false, refetch: () => {} } : query, stations }
}
