import type { ReactNode } from 'react'
import type { RouteRef } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { formatPlate } from '@gone/shared/plate'
import { useShownMarks } from '@gone/shared/shownMarks'
import { vehicleName } from '@gone/shared/vehicle'
import { realtimeStatus } from '@gone/shared/realtimeStatus'
import { MarkIcon } from './LineMarks'
import { RefreshedAge } from './RefreshedAge'
import RouteBadge from './RouteBadge'

/**
 * Header card for a vehicle's run: line, destination, which vehicle, then how it is now: delay, accessibility and the age
 * of its position.
 * The top of the trip page, and (`bare`) the map's bottom card.
 */
export default function VehicleInfoCard({
  route,
  headsign,
  model,
  plate,
  wheelchair,
  via,
  status,
  age,
  bare,
  children,
}: {
  route?: RouteRef | null
  headsign?: string | null
  model?: string | null
  plate?: string | null
  wheelchair?: boolean | null
  /** BKK's via, right under the destination; undefined while not known yet (its line is kept free), null when there is none */
  via?: string | null
  status?: ReactNode
  /** Seconds since the last position report */
  age?: number | null
  bare?: boolean
  children?: ReactNode
}) {
  const t = useT()
  // The accessibility marker is a setting, here as on departures
  const { shows } = useShownMarks()
  const accessible = !!wheelchair && shows('lowFloor')
  const name = vehicleName(model ?? null)
  // No destination: the vehicle's type is the title
  const title = headsign ? t('trip.headsign', { to: headsign }) : (name ?? t('map.unknownDestination'))
  const type = headsign ? name : null
  const number = formatPlate(plate ?? null)
  return (
    <section className={bare ? '' : 'rounded-2xl bg-surface p-gutter'}>
      <div className={`flex items-center gap-2 ${bare ? 'pr-10' : ''}`}>
        {route && <RouteBadge route={route} />}
        <h1 className="min-w-0 flex-1 text-xl leading-tight font-bold">{title}</h1>
      </div>
      {via !== null && (
        <p className="mt-1 min-h-[1lh] text-[15px] text-secondary">
          {via && t.rich('trip.via', { stops: <span className="text-label">{via}</span> })}
        </p>
      )}
      {/* A long type gives way, the plate never does */}
      {(type || number) && (
        <p className="mt-1 flex text-[15px] text-secondary">
          {type && <span className="truncate">{type}</span>}
          {number && <span className="shrink-0 whitespace-pre">{type ? ` · ${number}` : number}</span>}
        </p>
      )}
      {(status || accessible || age != null) && (
        <div className="mt-1.5 flex min-h-[20px] items-center gap-2 text-[15px]">
          {status}
          {accessible && (
            <span className="flex text-secondary">
              <MarkIcon mark="lowFloor" label={t('common.wheelchair')} />
            </span>
          )}
          {age != null && <RefreshedAge seconds={age} />}
        </div>
      )}
      {children}
    </section>
  )
}

/** Coloured delay: "3 min late" red, "2 min early" purple, ✓ on time; "scheduled" without realtime. */
export function DelayStatus({ delay }: { delay: number | null }) {
  const t = useT()
  if (delay == null) return <span className="rounded-full bg-fill px-2.5 py-0.5 text-[13px] font-medium text-secondary">{t('trip.scheduled')}</span>
  const minutes = Math.round(Math.abs(delay) / 60)
  if (realtimeStatus(true, delay) === 'onTime')
    return <span className="font-semibold text-live">{t('trip.onTime')}</span>
  const late = delay > 0
  return <span className={`font-semibold tabular-nums ${late ? 'text-late' : 'text-early'}`}>{t(late ? 'trip.late' : 'trip.early', { n: minutes })}</span>
}
