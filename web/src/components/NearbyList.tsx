import { useT } from '@gone/shared/i18n'
import { LocationIcon } from './Icons'
import { useNearbyStations } from '@gone/shared/useNearbyStops'
import { useNearbyRadius } from '@gone/shared/nearbyRadius'
import StationRow from './StationRow'

/** Nearby stops, or a clear message about why there are none. */
export default function NearbyList({ limit, title, trailing }: { limit?: number; title?: React.ReactNode; trailing?: React.ReactNode }) {
  const [radius] = useNearbyRadius()
  const t = useT()
  const { location, query, stations } = useNearbyStations(radius)
  const shown = limit ? stations.slice(0, limit) : stations

  let message: React.ReactNode = null
  if (location.error)
    message = (
      <>
        {location.error}.
        {location.denied ? (
          <span className="mt-1 block text-note">{t('nearby.iphoneHint')}</span>
        ) : (
          <span className="mt-1 block text-note">{t('nearby.tryAgain')}</span>
        )}
      </>
    )
  else if (location.loading || !location.coords) message = t('nearby.finding')
  else if (query.isPending) message = t('nearby.loadingStops')
  else if (query.isError)
    message = (
      <>
        {t('nearby.loadError')}{' '}
        <button type="button" className="font-medium text-accent" onClick={() => query.refetch()}>
          {t('common.retry')}
        </button>
      </>
    )
  else if (shown.length === 0) message = t('nearby.none', { n: radius })

  // A small pin by the heading refreshes the position (filled = using it, pulsing = finding you);
  // only when there's no position yet does a full "Use my location" row show
  const pin = (
    <button
      type="button"
      onClick={location.request}
      aria-label={location.coords ? t('nearby.update') : t('nearby.useMyLocation')}
      title={location.coords ? t('nearby.update') : t('nearby.useMyLocation')}
      className="-m-1.5 rounded-full p-1.5 text-accent hover:bg-fill/60 active:bg-fill"
    >
      <LocationIcon filled={!!location.coords} className={`h-5 w-5 ${location.loading ? 'animate-pulse' : ''}`} />
    </button>
  )
  return (
    <>
    <div className="flex items-center gap-2 px-1 pb-2">
      {title && <h2 className="text-section font-bold">{title}</h2>}
      {pin}
      <span className="ml-auto">{trailing}</span>
    </div>
    <div className="overflow-hidden rounded-card bg-surface">
      {!location.coords && !location.loading && (
        <button
          type="button"
          onClick={location.request}
          className="flex w-full items-center gap-2 border-b border-separator px-gutter list-row text-left text-row hover:bg-fill/60 active:bg-fill"
        >
          <span className="flex-1 text-secondary">{t('nearby.off')}</span>
          <span className="font-medium text-accent">{t('nearby.useMyLocation')}</span>
        </button>
      )}
      {message ? (
        <p className="p-5 text-center text-secondary">{message}</p>
      ) : (
        <ul>
          {/* Same rows as All stops: the group (opens its lines: pick a line, then a direction) with its platforms under it */}
          {shown.map(({ station, distance }) => (
            <StationRow key={station.stationId} station={station} distance={distance} />
          ))}
        </ul>
      )}
    </div>
    </>
  )
}
