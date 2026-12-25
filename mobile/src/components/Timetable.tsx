import { useStaged } from '../lib/useStaged'
import { useT } from '@gone/shared/i18n'
import type { TimetableChip, TimetableSource } from '@gone/shared/schedule/timetable'
import { hasSnow } from '@gone/shared/snow'
import { localParts } from '@gone/shared/time'
import { lineModifier } from '@gone/shared/timetableModifier'
import { timetableChipKey, useTimetableView } from '@gone/shared/timetableView'
import { useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import { Text } from './Text'
import { useDark } from '../lib/basemap'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import { ToolbarChip } from './AfterFilter'
import { openTrip } from './DeparturesCard'
import { ClockIcon } from './Icons'
import PickerSheet from './PickerSheet'
import SnowIcon from './SnowIcon'

/** A variant letter after a minute; the snowflake is drawn as tall as its capital */
const MOD_SIZE = 13
const SNOW_SIZE = MOD_SIZE * 0.72

/**
 * Classic hour / minute timetable for one or more lines at a stop, as on iOS (StopTimetable.swift) and web: hours down the
 * side, minutes as chips, past ones dimmed. Scheduled times only, from the offline schedule (the API for stops it doesn't
 * have): no delays, no live marks. The day label picks one of the next 7 days; today starts at the current hour unless
 * "Earlier" is on. With several lines, minutes are coloured per line (the stop header's badges follow: shared timetableView.ts).
 * Tapping a minute opens the trip.
 */
export default function Timetable({ lines }: { lines: TimetableSource[] }) {
  const t = useT()
  const c = useColors()
  const dark = useDark()
  // Which day, "Earlier", "Full day", the entries by day and hour, and each line's colour: shared timetableView.ts
  const { now, today, day, dayLabel, days, pick, earlier, toggleEarlier, fullDay, toggleFullDay, canShowFullDay, entries, pending, failed, retry, sections, empty, cell, variant, underline, legend } = useTimetableView(lines)
  const [menu, setMenu] = useState(false)
  const made = useStaged(sections.reduce((n, x) => n + x.hours.length, 0), 6, 2)
  const tint = (shortName: string | null | undefined) => {
    const v = variant(shortName)
    // Past the palette the colours repeat: bold minutes tell those lines apart
    return v ? { color: dark ? v.dark : v.light, fontWeight: v.cycle > 0 ? ('700' as const) : undefined } : undefined
  }

  const chip = (e: TimetableChip, hour: string) => {
    const minute = localParts(e.departure).minute
    const mod = lineModifier(e.route.shortName)
    const style = tint(e.route.shortName)
    return (
      <Pressable
        key={timetableChipKey(e)}
        onPress={() => openTrip({ tripId: e.tripId, serviceDate: e.serviceDate, stopId: e.stopId, route: e.route })}
        accessibilityLabel={`${e.route.shortName ?? ''} ${hour}:${minute}`}
        style={({ pressed }) => ({ width: cell, padding: 2, borderRadius: RADIUS.small, backgroundColor: pressed ? c.fill : 'transparent', opacity: e.departure < now ? 0.5 : 1 })}
      >
        {/* On one baseline: the snowflake (a drawing, not a letter) stands on it, as tall as the letter beside other minutes */}
        <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
          <Underlined on={e.accessible && underline} color={style?.color ?? c.label}>
            <Text numberOfLines={1} style={{ color: c.label, ...TYPE.row, fontWeight: '500', fontVariant: ['tabular-nums'], ...style }}>
              {minute}
              {mod && !hasSnow(mod) ? <Text style={{ fontSize: MOD_SIZE, fontWeight: '600' }}>{mod}</Text> : null}
            </Text>
          </Underlined>
          {mod && hasSnow(mod) ? (
            <View style={{ marginLeft: 1 }}>
              <SnowIcon size={SNOW_SIZE} color={style?.color ?? c.label} />
            </View>
          ) : null}
        </View>
      </Pressable>
    )
  }

  const note = (text: string, bold = false) => <Text style={{ paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.s, color: c.secondary, ...TYPE.body, fontWeight: bold ? '600' : '400' }}>{text}</Text>
  const centred = (children: ReactNode) => <Text style={{ padding: SPACE.xl, textAlign: 'center', color: c.secondary, ...TYPE.body }}>{children}</Text>

  return (
    <View style={{ gap: SPACE.s }}>
      <View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        {/* Like the departures' time controls: the day on the left, "Earlier" on the right */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.s, borderBottomWidth: 0.5, borderBottomColor: c.separator }}>
          <Pressable onPress={() => setMenu(true)} accessibilityRole="button" accessibilityLabel={t('after.day')} hitSlop={6} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, opacity: pressed ? 0.5 : 1 })}>
            <ClockIcon size={ICON.s} color={day === today ? c.label : c.accent} />
            <Text style={{ color: day === today ? c.label : c.accent, ...TYPE.note, fontWeight: '500' }}>{dayLabel(day)}</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          {/* A toggle (earlier hours of today stay shown), so it looks like the departures' Arrivals */}
          {day === today && <ToolbarChip label={t('after.earlier')} on={earlier} onPress={toggleEarlier} />}
        </View>

        {pending ? (
          <ActivityIndicator style={{ padding: 40 }} color={c.secondary} />
        ) : failed && entries.length === 0 ? (
          centred(
            <>
              {t('timetable.loadError')}{' '}
              <Text onPress={retry} style={{ color: c.accent, fontWeight: '500' }}>
                {t('common.retry')}
              </Text>
            </>,
          )
        ) : empty ? (
          centred(t('timetable.noneDay'))
        ) : (
          <View>
            {/* Every day is its own section; the shown day's empty one says so (never a bare "Tomorrow" under "Today") */}
            {sections[0].hours.length === 0 && note(day === today ? t('timetable.noneToday') : t('timetable.noneDay'))}
            {sections
              .filter((s) => s.hours.length > 0)
              .map((s, si) => (
                <View key={s.day} style={{ borderTopWidth: si || sections[0].hours.length === 0 ? 0.5 : 0, borderTopColor: c.separator }}>
                  {/* The shown day is named by the header; a following one by its own row */}
                  {s.day !== day && note(dayLabel(s.day), true)}
                  {s.hours.slice(0, Math.max(0, si ? made - sections[0].hours.length : made)).map(({ hour, chips }, i) => (
                    <View key={hour} style={{ flexDirection: 'row', borderTopWidth: i || s.day !== day ? 0.5 : 0, borderTopColor: c.separator }}>
                      <View style={{ width: 40, backgroundColor: c.fill, alignItems: 'center', paddingVertical: SPACE.xs }}>
                        <Text style={{ color: c.label, ...TYPE.row, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{hour}</Text>
                      </View>
                      <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: SPACE.xs, paddingVertical: SPACE.xs }}>{chips.map((e) => chip(e, hour))}</View>
                    </View>
                  ))}
                </View>
              ))}
          </View>
        )}
        {/* A picked day shows whole */}
        {canShowFullDay && (
          <Pressable onPress={toggleFullDay} android_ripple={{ color: c.fill }} style={{ borderTopWidth: 0.5, borderTopColor: c.separator, paddingVertical: SPACE.m, alignItems: 'center' }}>
            <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '500' }}>{fullDay ? t('timetable.showLess') : t('timetable.fullDay')}</Text>
          </Pressable>
        )}
      </View>
      <Text style={{ paddingHorizontal: SPACE.xs, color: c.secondary, ...TYPE.note }}>{t('timetable.scheduledNote')}</Text>
      {/* What the underline means: only needed when the accessibility mark is shown */}
      {legend && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s, paddingHorizontal: SPACE.xs }}>
          <Underlined on color={c.label}>
            <Text style={{ color: c.label, ...TYPE.body, fontWeight: '600' }}>00</Text>
          </Underlined>
          <Text style={{ color: c.secondary, ...TYPE.note }}>{t('common.wheelchair')}</Text>
        </View>
      )}
      <PickerSheet
        visible={menu}
        onClose={() => setMenu(false)}
        groups={[{ label: t('after.day'), value: String(day), options: days, onChange: (v) => pick(Number(v)) }]}
      />
    </View>
  )
}

/** A line 2 px under the digits: Android draws its own underline touching them. The text needs a lineHeight with ~5 px under the baseline. */
function Underlined({ on, color, children }: { on: boolean; color: string; children: ReactNode }) {
  return (
    <View>
      {children}
      {on && <View style={{ position: 'absolute', left: 0, right: 0, bottom: 1.5, height: 1, backgroundColor: color }} />}
    </View>
  )
}
