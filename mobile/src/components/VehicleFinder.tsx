import { useT } from '@gone/shared/i18n'
import type { PlanVehicle } from '@gone/shared/planner/places'
import { formatTime } from '@gone/shared/time'
import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native'
import { breakable } from '../lib/breakable'
import { useVehicleFinder } from '../lib/useVehicleFinder'
import { RADIUS, ROW, SPACE, TYPE, useColors } from '../theme'
import RouteBadge from './RouteBadge'
import { Text } from './Text'

/** "Which one are you on?": the vehicles that move with the phone, the likeliest first; a tap says which (T-82). It never picks one itself. */
export default function VehicleFinder({ onPick }: { onPick: (v: PlanVehicle) => void }) {
  const t = useT()
  const c = useColors()
  const { found, sure, trains, refused, failed, looked } = useVehicleFinder()
  const card = { backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' } as const
  const note = (text: string, before?: ReactNode) => (
    <View style={{ padding: SPACE.xl, gap: SPACE.m }}>
      {before}
      <Text style={{ textAlign: 'center', color: c.secondary, ...TYPE.body }}>{text}</Text>
    </View>
  )
  const row = (key: string, i: number, v: PlanVehicle, detail: string, likely = false, off = false) => (
    <Pressable
      key={key}
      disabled={off}
      onPress={() => onPick(v)}
      android_ripple={{ color: c.fill }}
      accessibilityRole="button"
      accessibilityState={{ disabled: off }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, paddingHorizontal: SPACE.gutter, ...ROW, opacity: off ? 0.45 : 1, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.separator }}
    >
      <RouteBadge route={v.route} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={{ color: c.label, ...TYPE.row, fontWeight: '500' }}>{breakable(v.headsign) ?? ''}</Text>
        <Text style={{ color: c.secondary, ...TYPE.note, fontVariant: ['tabular-nums'] }}>{detail}</Text>
      </View>
      {likely && (
        <View style={{ borderRadius: RADIUS.pill, backgroundColor: `${c.accent}1a`, paddingHorizontal: SPACE.s, paddingVertical: 2 }}>
          <Text style={{ color: c.accent, ...TYPE.note, fontWeight: '600' }}>{t('aboard.likely')}</Text>
        </View>
      )}
    </Pressable>
  )
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: SPACE.s, paddingBottom: SPACE.xl, gap: SPACE.section }}>
      <Text style={{ paddingHorizontal: SPACE.xs, color: c.label, ...TYPE.section }}>{t('aboard.which')}</Text>
      {refused
        ? note(t('geo.denied'))
        : found.length
          ? <View style={card}>{found.map((f, i) => row(f.id, i, f.vehicle, f.known ? t('aboard.metres', { n: f.metres }) : t('aboard.unknown'), sure && i === 0, !f.known))}</View>
          : failed
            ? note(t('aboard.failed'))
            : looked
              ? note(t('aboard.none'))
              : note(t('aboard.looking'), <ActivityIndicator color={c.secondary} />)}
      {trains.length > 0 && (
        <View style={{ gap: SPACE.s }}>
          <Text style={{ paddingHorizontal: SPACE.xs, color: c.label, ...TYPE.section }}>{t('aboard.metro')}</Text>
          <View style={card}>{trains.map((x, i) => row(x.vehicle.tripId, i, x.vehicle, t('aboard.left', { stop: x.stop, time: formatTime(new Date(x.left)) })))}</View>
        </View>
      )}
    </ScrollView>
  )
}
