import type { RouteRef } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { formatPlate } from '@gone/shared/plate'
import { useShownMarks } from '@gone/shared/shownMarks'
import { vehicleName } from '@gone/shared/vehicle'
import { useNow } from '@gone/shared/useTimetable'
import { realtimeStatus } from '@gone/shared/realtimeStatus'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import { Text } from './Text'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import { Drawing, MarkIcon } from './Icons'
import RollingNumber from './RollingNumber'
import RouteBadge from './RouteBadge'

/**
 * Header card for a vehicle's run (web's VehicleInfoCard): line, destination, via, which vehicle, then how it is now:
 * delay, accessibility and the age of its position. The top of the trip page, and (`bare`) the map's bottom card.
 */
export default function VehicleInfoCard({
  route,
  headsign,
  model,
  plate,
  wheelchair,
  via,
  status,
  reportedAt,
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
  /** When its position was reported (ms): the age counts by itself */
  reportedAt?: number | null
  bare?: boolean
  children?: ReactNode
}) {
  const t = useT()
  const c = useColors()
  const { shows } = useShownMarks()
  const accessible = !!wheelchair && shows('lowFloor')
  const name = vehicleName(model ?? null)
  // No destination: the vehicle's type is the title
  const title = headsign ? t('trip.headsign', { to: headsign }) : (name ?? t('map.unknownDestination'))
  const type = headsign ? name : null
  const number = formatPlate(plate ?? null)
  return (
    <View style={bare ? undefined : { backgroundColor: c.surface, borderRadius: RADIUS.card, padding: SPACE.gutter }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s }}>
        {route && <RouteBadge route={route} />}
        <Text style={{ flex: 1, color: c.label, ...TYPE.section }}>{title}</Text>
      </View>
      {via !== null && (
        <Text style={{ marginTop: SPACE.xs, minHeight: 20, color: c.secondary, ...TYPE.body }}>
          {via ? t.rich('trip.via', { stops: <Text style={{ color: c.label }}>{via}</Text> }) : ''}
        </Text>
      )}
      {/* A long type gives way, the plate never does */}
      {(type || number) && (
        <View style={{ marginTop: SPACE.xs, flexDirection: 'row' }}>
          {type ? (
            <Text numberOfLines={1} style={{ flexShrink: 1, color: c.secondary, ...TYPE.body }}>
              {type}
            </Text>
          ) : null}
          {number ? <Text style={{ flexShrink: 0, color: c.secondary, ...TYPE.body }}>{type ? ` · ${number}` : number}</Text> : null}
        </View>
      )}
      {(status || accessible || reportedAt != null) && (
        <View style={{ marginTop: SPACE.xs, minHeight: 20, flexDirection: 'row', alignItems: 'center', gap: SPACE.s }}>
          {status}
          {/* web: MarkIcon lowFloor at 1.1em of 15 px, text-secondary */}
          {accessible && <MarkIcon mark="lowFloor" size={ICON.s} color={c.secondary} label={t('common.wheelchair')} />}
          {reportedAt != null && <AgeSince at={reportedAt} />}
        </View>
      )}
      {children}
    </View>
  )
}

// web RefreshedAge's own small clock (not Mynaui's): 14 px, stroke 2
const AGE_CLOCK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'

/** Older than this (seconds) it is red: the times may no longer be right (as iOS) */
const OLD_S = 120

/** How old a live position is: a stopwatch and the age ("40s", "3'"), right aligned */
function RefreshedAge({ seconds }: { seconds: number }) {
  const t = useT()
  const c = useColors()
  const s = Math.max(0, Math.floor(seconds))
  const color = s >= OLD_S ? c.late : c.secondary
  return (
    <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
      <Drawing xml={AGE_CLOCK} width={14} height={14} color={color} />
      <RollingNumber fromLeft value={s < 60 ? t('short.seconds', { n: s }) : t('short.minutes', { n: Math.floor(s / 60) })} style={{ color, ...TYPE.body }} />
    </View>
  )
}

/** The same, counting by itself from when the times were sent (ms) */
export function AgeSince({ at }: { at: number }) {
  const now = useNow(1_000)
  return <RefreshedAge seconds={(now.getTime() - at) / 1000} />
}

/** Coloured delay: "3 min late" red, "2 min early" purple, on time green; "scheduled" without realtime */
export function DelayStatus({ delay }: { delay: number | null }) {
  const t = useT()
  const c = useColors()
  if (delay == null)
    return (
      <View style={{ borderRadius: RADIUS.pill, backgroundColor: c.fill, paddingHorizontal: SPACE.s, paddingVertical: 2 }}>
        <Text style={{ color: c.secondary, ...TYPE.note, fontWeight: '500' }}>{t('trip.scheduled')}</Text>
      </View>
    )
  const minutes = Math.round(Math.abs(delay) / 60)
  if (realtimeStatus(true, delay) === 'onTime') return <Text style={{ color: c.live, ...TYPE.body, fontWeight: '600' }}>{t('trip.onTime')}</Text>
  const late = delay > 0
  return <Text style={{ color: late ? c.late : c.early, ...TYPE.body, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{t(late ? 'trip.late' : 'trip.early', { n: minutes })}</Text>
}
