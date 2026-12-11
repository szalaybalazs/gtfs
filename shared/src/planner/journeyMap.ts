import type { StopSelection } from '../mapData'
import type { RealtimeStatus } from '../realtimeStatus'
import type { SnapshotStation } from '../stopsSnapshot'
import type { RideLeg } from './plan'
import { rideRoute, rideStatus } from './usePlanner'
import type { LiveJourney } from './useLiveJourney'

/** What a journey's map shows besides its lines (web and Android): the stops you board and get off at, with their times. */
export type JourneyStop = { key: string; stopId: string; name: string; lat: number; lon: number; ride: RideLeg; /** ms */ time: number; status: RealtimeStatus; boarding: boolean }

export const journeyStops = ({ journey, baseMs }: Pick<LiveJourney, 'journey' | 'baseMs'>): JourneyStop[] =>
  journey.legs.flatMap((r, i) =>
    r.kind !== 'ride'
      ? []
      : [
          { key: `${i}:dep`, ...r.from, ride: r, time: baseMs + r.dep * 1000, status: rideStatus(r, 'dep'), boarding: true },
          { key: `${i}:arr`, ...r.to, ride: r, time: baseMs + r.arr * 1000, status: rideStatus(r, 'arr'), boarding: false },
        ],
  )

/** The card of a tapped stop (by its key above) */
export function journeyStopSelection(stops: JourneyStop[], key: string | null, stations: SnapshotStation[]): StopSelection | null {
  const s = stops.find((x) => x.key === key)
  if (!s) return null
  return {
    name: s.name,
    headsigns: s.boarding && s.ride.headsign ? [s.ride.headsign] : undefined,
    routes: [{ ...rideRoute(s.ride), type: rideRoute(s.ride).type as never }],
    platforms: null,
    time: { time: new Date(s.time), status: s.status },
    link: { stationId: stations.find((st) => st.stops?.some((x) => x.stopId === s.stopId))?.stationId ?? s.stopId, from: s.stopId },
  }
}
