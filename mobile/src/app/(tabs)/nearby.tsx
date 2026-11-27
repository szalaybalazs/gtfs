import { useAimRange } from '@gone/shared/aimRange'
import { distance } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { useDepartures } from '@gone/shared/useDepartures'
import { useNearbyStations } from '@gone/shared/useNearbyStops'
import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import Departures from '../../components/Departures'
import { Message, Screen, Section } from '../../components/Screen'
import { markFresh } from '../../platform'

/**
 * Nearby tab: the platforms right around you and what leaves from them next, soonest first (web's NearbyDeparturesPage,
 * without the compass aim yet: T-14). Stops come from the stored stops snapshot, departures from the offline schedule.
 */
export default function Nearby() {
  const t = useT()
  const qc = useQueryClient()
  const [range] = useAimRange()
  const { location, stations } = useNearbyStations(range + 100)
  const here = location.coords
  const stopIds = useMemo(
    () =>
      here
        ? stations
            .flatMap(({ station }) => station.stops ?? [])
            .filter((p) => p.lat != null && p.lon != null && (p.routes ?? []).some(Boolean) && distance(here, { lat: p.lat!, lon: p.lon! }) <= range)
            .map((p) => p.stopId)
        : [],
    [stations, here, range],
  )
  const departures = useDepartures(stopIds, { limit: 30, enabled: stopIds.length > 0 })
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    markFresh()
    location.request()
    await qc.refetchQueries({ type: 'active' })
    setRefreshing(false)
  }
  return (
    <Screen title={t('nav.nearby')} refreshing={refreshing} onRefresh={refresh}>
      <Section>
        {location.error ? (
          <Message>{location.error}</Message>
        ) : !here ? (
          <Message>{t('nearby.finding')}</Message>
        ) : stopIds.length === 0 ? (
          <Message>{t('nearby.none', { n: range })}</Message>
        ) : (
          <Departures departures={departures.data?.departures ?? []} isPending={departures.isPending} error={departures.isError} show={20} />
        )}
      </Section>
    </Screen>
  )
}
