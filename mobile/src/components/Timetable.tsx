import { useActive } from '@gone/shared/platform'
import { gql, TIMETABLE_QUERY, type Timetable as TimetableData } from '@gone/shared/api'
import { useDark } from '../lib/basemap'
import SnowIcon from './SnowIcon'
import LiveIcon from './LiveIcon'
import { useT } from '@gone/shared/i18n'
import { timetableVariants, variantOf } from '@gone/shared/lineVariants'
import { hasSnow } from '@gone/shared/snow'
import { localParts } from '@gone/shared/time'
import { mergeTimetables, timeliness, timetableCell, timetableDays, timetableLive, timetableMixed, type TimetableLine } from '@gone/shared/timetableGrid'
import { lineModifier } from '@gone/shared/timetableModifier'
import { REFRESH_MS, useNow } from '@gone/shared/useTimetable'
import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { useColors } from '../theme'
import { openTrip } from './DeparturesCard'
import { Section } from './Screen'

/**
 * Classic hour/minute timetable for one or more lines at a stop, grouped by day (web's Timetable). With several
 * lines, minutes take each line's own shade (stable colours, the same as web and iOS). Tapping a minute opens the trip.
 */
export default function Timetable({ lines }: { lines: TimetableLine[] }) {
  const t = useT()
  const c = useColors()
  const dark = useDark()
  const now = useNow(REFRESH_MS)
  const active = useActive()
  const queries = useQueries({
    // Not polling or redrawing while another page is in front
    subscribed: active,
    queries: lines.map((line) => ({
      queryKey: ['timetable', line.route.routeId, line.stopId],
      queryFn: () => gql<TimetableData>(TIMETABLE_QUERY, { routeId: line.route.routeId, stopId: line.stopId }),
      refetchInterval: REFRESH_MS,
    })),
  })
  const pending = queries.some((q) => q.isPending)
  const failed = queries.length > 0 && queries.every((q) => q.isError)
  const stamp = queries.map((q) => q.dataUpdatedAt).join()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const entries = useMemo(() => mergeTimetables(lines, queries.map((q) => q.data)), [stamp, lines])
  const days = useMemo(() => timetableDays(entries, now), [entries, now])

  const multi = timetableMixed(lines.map((l) => l.route))
  const variants = useMemo(() => timetableVariants(lines.map((l) => l.route)), [lines])
  const tint = (shortName: string | null | undefined) => {
    const v = multi ? variantOf(variants, shortName) : undefined
    // Past the variants of one colour they repeat: bold minutes tell those lines apart
    return v ? { color: dark ? v.dark : v.light, fontWeight: v.cycle > 0 ? ('700' as const) : undefined } : undefined
  }
  const cell = timetableCell(lines)
  const toneColor = { late: c.late, early: c.early, live: c.live }

  if (pending) return <Section><ActivityIndicator style={{ padding: 40 }} color={c.secondary} /></Section>
  if (failed)
    return (
      <Section>
        <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>
          {t('timetable.loadError')}{' '}
          <Text onPress={() => queries.forEach((q) => q.refetch())} style={{ color: c.accent, fontWeight: '500' }}>
            {t('common.retry')}
          </Text>
        </Text>
      </Section>
    )
  if (days.length === 0)
    return (
      <Section>
        <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>{t('timetable.none')}</Text>
      </Section>
    )
  return (
    <View style={{ gap: 16 }}>
      {days.map(({ day, isToday, hours }) => (
        <Section key={day} title={isToday ? t('day.today') : t('day.tomorrow')}>
          {hours.length === 0 ? <Text style={{ padding: 16, color: c.secondary, fontSize: 15 }}>{t('timetable.noneToday')}</Text> : null}
          {hours.map(([hour, list], i) => (
            <View key={hour} style={{ flexDirection: 'row', borderTopWidth: i ? 0.5 : 0, borderTopColor: c.separator }}>
              <View style={{ width: 40, backgroundColor: c.fill, alignItems: 'center', paddingVertical: 6 }}>
                <Text style={{ color: c.label, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{hour}</Text>
              </View>
              <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 6, paddingVertical: 4 }}>
                {list.map((e) => {
                  const minute = localParts(new Date(e.departure)).minute
                  const mod = lineModifier(e.route.shortName)
                  const live = timetableLive(e)
                  const style = tint(e.route.shortName)
                  return (
                    <Pressable
                      key={`${e.tripId}-${e.departure}`}
                      onPress={() => openTrip({ tripId: e.tripId, serviceDate: e.serviceDate, stopId: e.stopId })}
                      accessibilityLabel={`${e.route.shortName ?? ''} ${hour}:${minute}`}
                      style={({ pressed }) => ({ width: cell, paddingVertical: 2, paddingHorizontal: 2, borderRadius: 6, backgroundColor: pressed ? c.fill : 'transparent', opacity: e.isPast ? 0.5 : 1 })}
                    >
                      {/* As on web: the live mark sits over the top-right corner, outside the layout, so it never moves the digits */}
                      <View style={{ alignSelf: 'flex-start' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                          <Text numberOfLines={1} style={{ color: c.label, fontSize: 17, fontWeight: '500', fontVariant: ['tabular-nums'], ...style }}>
                            {minute}
                            {mod && !hasSnow(mod) ? <Text style={{ fontSize: 13, fontWeight: '600', ...style }}>{mod}</Text> : null}
                          </Text>
                          {/* Snow lines: the mynaui snowflake, as tall as a capital letter and level with its top (an SVG inside Text sat low on Android) */}
                          {mod && hasSnow(mod) ? (
                            <View style={{ marginTop: 6, marginLeft: 1 }}>
                              <SnowIcon size={9} color={String(style?.color ?? c.label)} />
                            </View>
                          ) : null}
                        </View>
                        {live ? <LiveIcon size={8} color={toneColor[timeliness(e)]} style={{ position: 'absolute', top: -2, right: -6 }} /> : null}
                      </View>
                    </Pressable>
                  )
                })}
              </View>
            </View>
          ))}
        </Section>
      ))}
    </View>
  )
}
