import type { Departure } from '@gone/shared/api'
import { countdown, justLeftValue } from '@gone/shared/countdown'
import { useT } from '@gone/shared/i18n'
import { realtimeStatus, type RealtimeStatus } from '@gone/shared/realtimeStatus'
import { formatTime } from '@gone/shared/time'
import { useNow } from '@gone/shared/useTimetable'
import { ActivityIndicator, Text, View } from 'react-native'
import { SPACE, useColors, type Colors } from '../theme'
import RouteBadge from './RouteBadge'

/** How long a departed row stays (seconds), counting -1, -2…, before it goes */
const LINGER_S = 10
const rowKey = (d: Departure) => `${d.tripId}-${d.serviceDate}-${d.stopId}`

export const toneOf = (c: Colors, s: RealtimeStatus) => (s === 'onTime' ? c.live : s === 'late' ? c.late : s === 'early' ? c.early : c.label)

/** Departures as rows: line badge, destination, countdown with the exact time under it (as web's Departures) */
export default function Departures({ departures, isPending, error, show, empty }: { departures: Departure[]; isPending?: boolean; error?: boolean; show?: number; empty?: string }) {
  const t = useT()
  const c = useColors()
  const now = useNow(1_000)
  const kept = departures.filter((d) => new Date(d.departure).getTime() >= now.getTime() - LINGER_S * 1000)
  const leaving = kept.filter((d) => new Date(d.departure).getTime() < now.getTime()).length
  const rows = show ? kept.slice(0, show + leaving) : kept
  if (isPending) return <ActivityIndicator style={{ padding: 24 }} color={c.secondary} />
  if (rows.length === 0)
    return <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>{error ? t('departures.loadError') : (empty ?? t('departures.empty'))}</Text>
  return (
    <View>
      {rows.map((d, i) => (
        <DepartureRow key={rowKey(d)} departure={d} now={now} last={i === rows.length - 1} />
      ))}
    </View>
  )
}

export function DepartureRow({ departure: d, now, last }: { departure: Departure; now: Date; last?: boolean }) {
  const t = useT()
  const c = useColors()
  const time = new Date(d.terminates ? d.arrival : d.departure)
  const delay = d.departureDelay ?? d.arrivalDelay
  const status = realtimeStatus(d.realtime, delay)
  const seconds = (time.getTime() - now.getTime()) / 1000
  const gone = seconds < 0
  const { value, unit } = gone ? { value: justLeftValue(seconds), unit: 'unit.sec' as const } : countdown(seconds)
  const tone = toneOf(c, status)
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: SPACE.gutter,
        paddingVertical: SPACE.row,
        opacity: gone ? 0.45 : 1,
        borderBottomWidth: last ? 0 : 0.5,
        borderBottomColor: c.separator,
      }}
    >
      {d.route && <RouteBadge route={d.route} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={{ color: c.label, fontSize: 17, fontWeight: '500' }}>
          {d.headsign ?? '—'}
        </Text>
        <Text style={{ color: d.realtime ? tone : c.secondary, fontSize: 15, marginTop: 2, fontVariant: ['tabular-nums'] }}>
          {d.terminates ? `${t('departures.arrives')} · ` : ''}
          {formatTime(time)}
          {d.realtime ? '  ●' : ''}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', minWidth: 48 }}>
        <Text style={{ color: d.realtime ? tone : c.label, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{value}</Text>
        <Text style={{ color: c.secondary, fontSize: 12 }}>{t(unit)}</Text>
      </View>
    </View>
  )
}
