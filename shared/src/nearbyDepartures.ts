import { useMemo, useState } from 'react'
import { inCone } from './aim'
import { ANGLES, NEAR, useAimRange, useAimWidth } from './aimRange'
import { distance } from './geo'
import { useT } from './i18n'
import { NEARBY_HOURS } from './lookAhead'
import { byDeparture } from './time'
import { useDepartures } from './useDepartures'
import { useNearbyStations } from './useNearbyStops'

/** The device's compass, as each app's `useCompass` gives it: degrees clockwise from north while started */
export type Compass = { heading: number | null; failure: 'denied' | 'none' | null; start: () => unknown; stop: () => void }

/**
 * The Nearby page's model (web and Android; iOS: NearbyDeparturesView.swift): by position alone, the platforms right around
 * you (NEAR metres) and what leaves from them next, soonest first. With the compass on ("aiming"), the platforms are those
 * the phone points at, within the chosen range and width, nearest first. Stops come from the stored stops snapshot (no
 * request, works offline); the API only until there is one.
 */
export function useNearbyDepartures(compass: Compass) {
  const t = useT()
  const [range, setRange] = useAimRange()
  const [width, setWidth] = useAimWidth()
  const angle = ANGLES[width]
  const { location, query: stationsQuery, stations } = useNearbyStations(Math.max(range, NEAR) + 100)
  const here = location.coords
  const [aiming, setAiming] = useState(false)
  // Frozen: the cone stays where it is, so you can lower the phone and read the list
  const [frozen, setFrozen] = useState<number | null>(null)
  const heading = frozen ?? compass.heading ?? 0
  const pointing = aiming && !compass.failure
  const spots = useMemo(
    () =>
      stations
        .flatMap(({ station }) => station.stops ?? [])
        .flatMap((p) => (p.lat != null && p.lon != null && (p.routes ?? []).some(Boolean) ? [{ stopId: p.stopId, lat: p.lat, lon: p.lon }] : [])),
    [stations],
  )
  const stopIds = useMemo(
    () => (here ? spots.filter((p) => (pointing ? inCone(here, p, heading, range, angle) : distance(here, p) <= NEAR)).map((p) => p.stopId) : []),
    [spots, here, pointing, heading, range, angle],
  )
  const departures = useDepartures(stopIds, { limit: 40, hours: NEARBY_HOURS })

  // While pointing, the nearest platform first
  const listed = useMemo(() => {
    // Rows kept from the last answer while the next is out may be from stops no longer in range or in the cone
    const wanted = new Set(stopIds)
    const rows = (departures.data?.departures ?? []).filter((d) => wanted.has(d.stopId))
    if (!pointing || !here) return rows
    const far = new Map(spots.map((p) => [p.stopId, distance(here, p)]))
    return [...rows].sort((a, b) => (far.get(a.stopId) ?? Infinity) - (far.get(b.stopId) ?? Infinity) || byDeparture(a, b))
  }, [departures.data, pointing, here, spots, stopIds])

  return {
    range,
    setRange,
    width,
    setWidth,
    angle,
    location,
    here,
    /** The platforms around, for the aiming map */
    spots,
    /** The compass is on (it may still have failed: see `compass.failure`) */
    aiming,
    toggleAim() {
      setFrozen(null)
      setAiming(!aiming)
      if (aiming) compass.stop()
      else void compass.start()
    },
    /** Aiming with a working compass: there is a cone */
    pointing,
    heading,
    frozen: frozen != null,
    toggleFreeze: () => setFrozen(frozen == null ? heading : null),
    departures,
    listed,
    /** The list is still waiting for its first answer (the stops', or the departures') */
    pending: departures.isPending || stationsQuery.isPending,
    /** Said in place of the list: no position (yet), or no platform in reach; never while the stops are still being asked for */
    message: location.error
      ? location.error
      : !here
        ? t('nearby.finding')
        : !stationsQuery.isPending && !stationsQuery.isError && stopIds.length === 0
          ? pointing
            ? t('nearbyDep.noneAim')
            : t('nearbyDep.none', { n: NEAR })
          : null,
  }
}
