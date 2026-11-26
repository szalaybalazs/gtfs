import { Snow } from '@mynaui/icons-react'
import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useMemo, useState } from 'react'
import Departures from '../components/Departures'
import { CompassIcon, LocationIcon } from '../components/Icons'
import NavBar from '../components/NavBar'
import { gql, NEARBY_STATIONS_QUERY, type NearbyStations } from '../lib/api'
import { CONE_RANGE_M, inCone } from '../lib/aim'
import { distance } from '../lib/geo'
import { useT } from '../lib/i18n'
import { hasCompass, useCompass } from '../lib/useCompass'
import { useDepartures } from '../lib/useDepartures'
import { useGeolocation } from '../lib/useGeolocation'

const AimMap = lazy(() => import('../components/AimMap'))

/** Platforms this close count as "here". */
const HERE_M = 500

/**
 * Nearby tab: by GPS alone, the platforms right around you and what leaves from them next, soonest first
 * (line badge, destination, time to go). No choosing a stop first.
 * With the compass on, the platforms are those you point the phone at, nearest first.
 */
export default function NearbyDeparturesPage() {
  const t = useT()
  const location = useGeolocation(true)
  const here = location.coords
  const stations = useQuery({
    queryKey: ['hereStations', here && [Math.round(here.lat * 2000), Math.round(here.lon * 2000)]],
    queryFn: () => gql<NearbyStations>(NEARBY_STATIONS_QUERY, { ...here!, radius: Math.max(HERE_M, CONE_RANGE_M) + 100 }),
    enabled: !!here,
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
  })
  const compass = useCompass()
  const [aiming, setAiming] = useState(false)
  // Frozen: the cone stays where it is, so you can lower the phone and read the list
  const [frozen, setFrozen] = useState<number | null>(null)
  const heading = frozen ?? compass.heading ?? 0
  const pointing = aiming && !compass.failure
  const spots = useMemo(
    () =>
      (stations.data?.stationsByRadius ?? [])
        .flatMap((s) => s.stops ?? [])
        .flatMap((p) => (p.lat != null && p.lon != null && (p.routes ?? []).some(Boolean) ? [{ stopId: p.stopId, lat: p.lat, lon: p.lon }] : [])),
    [stations.data],
  )
  const stopIds = useMemo(
    () => (here ? spots.filter((p) => (pointing ? inCone(here, p, heading) : distance(here, p) <= HERE_M)).map((p) => p.stopId) : []),
    [spots, here, pointing, heading],
  )
  const toggleAim = () => {
    setFrozen(null)
    setAiming(!aiming)
    if (aiming) compass.stop()
    else void compass.start()
  }
  const departures = useDepartures(stopIds, { limit: 40 })

  // While pointing, the nearest platform first
  const listed = useMemo(() => {
    const rows = departures.data?.departures ?? []
    if (!pointing || !here) return rows
    const far = new Map(spots.map((p) => [p.stopId, distance(here, p)]))
    return [...rows].sort((a, b) => (far.get(a.stopId) ?? Infinity) - (far.get(b.stopId) ?? Infinity) || a.departure.localeCompare(b.departure))
  }, [departures.data, pointing, here, spots])

  const pin = (
    <button type="button" onClick={location.request} aria-label={t('nearby.update')} className="-m-1.5 rounded-full p-1.5 text-accent active:bg-fill">
      <LocationIcon filled={!!here} className={`h-5 w-5 ${location.loading ? 'animate-pulse' : ''}`} />
    </button>
  )
  const message = location.error ? location.error : !here ? t('nearby.finding') : stations.isSuccess && stopIds.length === 0 ? pointing ? t('nearbyDep.noneAim') : t('nearbyDep.none', { n: HERE_M }) : null

  return (
    <div className="min-h-dvh">
      <NavBar
        title={t('tab.nearby')}
        menu
        trailing={
          hasCompass() && (
            <button
              type="button"
              onClick={toggleAim}
              aria-pressed={aiming}
              aria-label={t(aiming ? 'nearbyDep.stopAim' : 'nearbyDep.aim')}
              className={`rounded-md p-2 active:opacity-50 ${aiming ? 'text-accent' : ''}`}
            >
              <CompassIcon className="h-6 w-6" />
            </button>
          )
        }
      />
      <main className="mx-auto max-w-2xl px-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        {aiming && compass.failure && <p className="mb-3 rounded-2xl bg-surface p-gutter text-secondary">{t(compass.failure === 'denied' ? 'nearbyDep.compassDenied' : 'nearbyDep.noCompass')}</p>}
        {pointing && here && (
          <div className="mb-4 space-y-2.5">
            <Suspense fallback={<div className="h-60 rounded-2xl bg-surface" />}>
              <AimMap here={here} spots={spots} heading={heading} />
            </Suspense>
            <button
              type="button"
              onClick={() => setFrozen(frozen == null ? heading : null)}
              aria-pressed={frozen != null}
              className={`flex w-full items-center justify-center gap-2 rounded-full py-3 text-[15px] font-semibold transition-[background-color,color,opacity] duration-300 active:opacity-60 motion-reduce:transition-none ${frozen != null ? 'bg-accent text-white' : 'bg-fill'}`}
            >
              <Snow aria-hidden className={`h-5 w-5 transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] motion-reduce:transition-none ${frozen != null ? 'rotate-90 scale-110' : ''}`} />
              {t(frozen != null ? 'nearbyDep.unfreeze' : 'nearbyDep.freeze')}
            </button>
          </div>
        )}
        <div className="flex items-center gap-2 px-1 pb-2">
          <h2 className="text-xl font-bold">{t('nearbyDep.title')}</h2>
          {pin}
        </div>
        {message ? (
          <p className="rounded-2xl bg-surface p-gutter text-secondary">{message}</p>
        ) : (
          <Departures departures={listed} isPending={departures.isPending || stations.isPending} error={departures.isError} onRetry={() => departures.refetch()} show={20} />
        )}
      </main>
    </div>
  )
}
