import { comparePlatforms, isTerminusPlatform } from '@gone/shared/categories'
import { useQuery } from '@tanstack/react-query'
import { fetchStation } from '@gone/shared/prefetch'
import { useT } from '@gone/shared/i18n'
import MiniMap from './MiniMap'
import StopDetails from './StopDetails'
import StopRow from './StopRow'
import TransitMap from './TransitMap'

/**
 * "Stops here" + map for a stop group. Shared by the stop-group page and the
 * route page, so both read the same. `id` may be the group id or any of its
 * stop ids; `current` is highlighted.
 */
export default function StationStops({
  id,
  current,
  onSelect,
  lines,
  showTerminus = false,
}: {
  /** Also list arrival-only (terminus) platforms: when you got here on a trip, you may be standing on one */
  showTerminus?: boolean
  id: string
  current?: string | null
  /** When set, tapping a stop selects it (tap again to clear) instead of opening it. */
  onSelect?: (stopId: string | null) => void
  /** Only stops served by any of these lines */
  lines?: string[]
}) {
  const t = useT()
  const query = useQuery({
    queryKey: ['station', id],
    queryFn: () => fetchStation(id),
    staleTime: 60 * 60_000,
  })
  const stops = (query.data?.station?.stops ?? []).filter((s) =>
    (s.routes ?? []).some((r) => r && (!lines?.length || lines.includes(r.routeId))) &&
    (showTerminus || s.stopId === current || !isTerminusPlatform(s)),
  ).sort(comparePlatforms)
  if (stops.length === 0) return null
  const selected = stops.find((s) => s.stopId === current)
  const placed = stops.filter((s) => s.lat != null && s.lon != null)
  const lats = placed.map((s) => s.lat!)
  const lons = placed.map((s) => s.lon!)
  // Some room around them, so a single stop isn't zoomed in to the pavement
  const bounds: [[number, number], [number, number]] | null = placed.length
    ? [[Math.min(...lons) - 0.001, Math.min(...lats) - 0.001], [Math.max(...lons) + 0.001, Math.max(...lats) + 0.001]]
    : null
  return (
    // Beside the departures (a wide screen) the map comes first: the list can be long
    <div className="flex flex-col gap-section">
      <section>
        <div className="flex items-baseline justify-between px-1 pb-2">
          <h2 className="text-section font-bold">{t('stations.stopsHere')}</h2>
          {onSelect && current && (
            <button type="button" onClick={() => onSelect(null)} className="text-body font-medium text-accent">
              {t('stations.showAll')}
            </button>
          )}
        </div>
        <ul className="overflow-hidden rounded-card bg-surface">
          {stops.map((stop) => (
            <StopRow
              key={stop.stopId}
              stop={stop}
              highlighted={stop.stopId === current}
              onSelect={onSelect ? () => onSelect(stop.stopId) : undefined}
            />
          ))}
        </ul>
      </section>
      {selected && <StopDetails stop={selected} />}
      <section className="xl:order-first">
        <h2 className="px-1 pb-heading text-section font-bold">{t('common.map')}</h2>
        {/* The transit map itself, with only these stops: tapping opens it in full */}
        {bounds && (
          <MiniMap
            key={`${current}|${placed.map((s) => s.stopId).join()}`}
            height="h-52 xl:h-96"
            preview={<TransitMap compact bounds={bounds} only={{ stops: placed, current }} />}
            expand={(close) => <TransitMap onClose={close} bounds={bounds} />}
          />
        )}
      </section>
    </div>
  )
}
