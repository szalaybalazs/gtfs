import { Snow } from '@mynaui/icons-react'
import { lazy, Suspense } from 'react'
import Departures from '../components/Departures'
import { CompassIcon, LocationIcon, RangeIcon } from '../components/Icons'
import NavBar from '../components/NavBar'
import NearbyList from '../components/NearbyList'
import SideColumn from '../components/SideColumn'
import { RANGES, WIDTHS, type Range, type Width } from '@gone/shared/aimRange'
import Menu from '../components/Menu'
import { formatDistance } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { hasCompass, useCompass } from '../lib/useCompass'
import { NEARBY_LINGER_S, NEARBY_ROWS } from '@gone/shared/lookAhead'
import { useNearbyDepartures } from '@gone/shared/nearbyDepartures'

const AimMap = lazy(() => import('../components/AimMap'))

/**
 * Nearby tab: by GPS alone, the platforms right around you and what leaves from them next, soonest first
 * (line badge, destination, time to go). No choosing a stop first.
 * With the compass on, the platforms are those you point the phone at, nearest first.
 */
export default function NearbyDeparturesPage() {
  const t = useT()
  const compass = useCompass()
  // Which platforms, their departures and the cone: shared nearbyDepartures.ts
  const { range, setRange, width, setWidth, angle, location, here, spots, aiming, toggleAim, pointing, heading, frozen, toggleFreeze, departures, listed, pending, message } = useNearbyDepartures(compass)

  const pin = (
    <button type="button" onClick={location.request} aria-label={t('nearby.update')} className="-m-1.5 rounded-full p-1.5 text-accent hover:bg-fill/60 active:bg-fill">
      <LocationIcon filled={!!here} className={`h-5 w-5 ${location.loading ? 'animate-pulse' : ''}`} />
    </button>
  )
  return (
    <div className="min-h-dvh">
      <NavBar
        title={t('tab.nearby')}
        menu
        trailing={
          <span className="flex items-center">
          {/* The cone's settings, only while there is a cone */}
          {pointing && (
            <Menu
              label={t('nearbyDep.range')}
              value={String(range)}
              options={RANGES.map((r) => ({ value: String(r), title: formatDistance(r) }))}
              onChange={(v) => setRange(Number(v) as Range)}
              more={{
                label: t('nearbyDep.width'),
                value: width,
                options: WIDTHS.map((w) => ({ value: w, title: t(`nearbyDep.width.${w}`) })),
                onChange: (v) => setWidth(v as Width),
              }}
              icon={<RangeIcon className="h-6 w-6" />}
            />
          )}
          {hasCompass() && (
            <button
              type="button"
              onClick={toggleAim}
              aria-pressed={aiming}
              aria-label={t(aiming ? 'nearbyDep.stopAim' : 'nearbyDep.aim')}
              className={`rounded-small p-2 active:opacity-50 ${aiming ? 'text-accent' : ''}`}
            >
              <CompassIcon className="h-6 w-6" />
            </button>
          )}
          </span>
        }
      />
      <main className="page two-col pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        <div>
        {aiming && compass.failure && <p className="mb-3 rounded-card bg-surface p-gutter text-secondary">{t(compass.failure === 'denied' ? 'nearbyDep.compassDenied' : 'nearbyDep.noCompass')}</p>}
        {pointing && here && (
          <div className="mb-4 space-y-2.5">
            <Suspense fallback={<div className="h-60 rounded-card bg-surface" />}>
              <AimMap here={here} spots={spots} heading={heading} range={range} angle={angle} />
            </Suspense>
            <button
              type="button"
              onClick={toggleFreeze}
              aria-pressed={frozen}
              className={`flex w-full items-center justify-center gap-2 rounded-full py-3 text-body font-semibold transition-[background-color,color,opacity] duration-300 active:opacity-60 motion-reduce:transition-none ${frozen ? 'bg-accent text-white' : 'bg-fill'}`}
            >
              <Snow aria-hidden className={`h-5 w-5 transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] motion-reduce:transition-none ${frozen ? 'rotate-90 scale-110' : ''}`} />
              {t(frozen ? 'nearbyDep.unfreeze' : 'nearbyDep.freeze')}
            </button>
          </div>
        )}
        <div className="flex items-center gap-2 px-1 pb-2">
          <h2 className="text-section font-bold">{t('nearbyDep.title')}</h2>
          {pin}
        </div>
        {message ? (
          <p className="rounded-card bg-surface p-gutter text-secondary">{message}</p>
        ) : (
          <Departures departures={listed} isPending={pending} error={departures.isError} onRetry={() => departures.refetch()} title={null} show={NEARBY_ROWS} linger={NEARBY_LINGER_S} />
        )}
        </div>
        {/* What a phone has a tab for fits beside it here */}
        <SideColumn className="max-xl:hidden">
          <NearbyList limit={5} title={t('home.nearbyStops')} />
        </SideColumn>
      </main>
    </div>
  )
}
