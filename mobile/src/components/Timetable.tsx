import { intlLocale, useT } from '@gone/shared/i18n'
import { timetableVariants, variantOf } from '@gone/shared/lineVariants'
import { dayNoon, localDay, timetableSections, useScheduleTimetable, type TimetableChip, type TimetableSource } from '@gone/shared/schedule/timetable'
import { useShownMarks } from '@gone/shared/shownMarks'
import { hasSnow } from '@gone/shared/snow'
import { TIME_ZONE, localParts } from '@gone/shared/time'
import { timetableCell, timetableMixed } from '@gone/shared/timetableGrid'
import { lineModifier } from '@gone/shared/timetableModifier'
import { useNow } from '@gone/shared/useTimetable'
import { useMemo, useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { useDark } from '../lib/basemap'
import { useTimetableOnScreen } from '../lib/timetableColours'
import { SPACE, useColors } from '../theme'
import { ToolbarChip } from './AfterFilter'
import { openTrip } from './DeparturesCard'
import { ClockIcon } from './Icons'
import PickerSheet from './PickerSheet'
import SnowIcon from './SnowIcon'

/** Days offered in the day menu: today and the six after it */
const DAYS = 7
/** A variant letter after a minute; the snowflake is drawn as tall as its capital */
const MOD_SIZE = 13
const SNOW_SIZE = MOD_SIZE * 0.72

/**
 * Classic hour / minute timetable for one or more lines at a stop, as on iOS (StopTimetable.swift) and web: hours down the
 * side, minutes as chips, past ones dimmed. Scheduled times only, from the offline schedule (the API for stops it doesn't
 * have): no delays, no live marks. The day label picks one of the next 7 days; today starts at the current hour unless
 * "Earlier" is on. With several lines, minutes are coloured per line (the stop header's badges follow: timetableColours).
 * Tapping a minute opens the trip.
 */
export default function Timetable({ lines }: { lines: TimetableSource[] }) {
  const t = useT()
  const c = useColors()
  const dark = useDark()
  // Only matters once a minute: departed times dim
  const now = useNow(30_000)
  const { shows } = useShownMarks()
  const today = localDay(now)
  /** A later day picked from the day label; null = today */
  const [picked, setPicked] = useState<number | null>(null)
  // A picked day that has arrived (or passed) is today
  const day = picked != null && picked > today ? picked : today
  const [earlier, setEarlier] = useState(false)
  const [fullDay, setFullDay] = useState(false)
  const [menu, setMenu] = useState(false)
  const { entries, pending, failed, retry, stamp } = useScheduleTimetable(lines, day)

  const routes = useMemo(() => lines.map((l) => l.route), [lines])
  useTimetableOnScreen(routes)
  // Colour only when the lines differ by base number (22 and 22A are one line: plain, the letter alone says the variant)
  const multi = timetableMixed(routes)
  const variants = useMemo(() => timetableVariants(routes), [routes])
  const tint = (shortName: string | null | undefined) => {
    const v = multi ? variantOf(variants, shortName) : undefined
    // Past the palette the colours repeat: bold minutes tell those lines apart
    return v ? { color: dark ? v.dark : v.light, fontWeight: v.cycle > 0 ? ('700' as const) : undefined } : undefined
  }
  // Fixed cells so minutes line up in columns from hour to hour: room for the minute and a variant letter
  const cell = timetableCell(lines)

  const sections = useMemo(
    () => timetableSections(entries, { now, day, earlier, fullDay }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stamp, lines, now, day, earlier, fullDay],
  )
  const empty = sections.every((s) => s.hours.length === 0)
  const underline = shows('lowFloor')

  const dayLabel = (d: number) =>
    d === today
      ? t('day.today')
      : d === today + 1
        ? t('day.tomorrow')
        : dayNoon(d).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: TIME_ZONE })
  const pick = (d: number) => {
    if (d === day) return
    setEarlier(false)
    setFullDay(false)
    setPicked(d <= today ? null : d)
  }

  const chip = (e: TimetableChip, hour: string) => {
    const minute = localParts(e.departure).minute
    const mod = lineModifier(e.route.shortName)
    const style = tint(e.route.shortName)
    return (
      <Pressable
        key={`${e.route.routeId}-${e.stopId}-${e.tripId}-${+e.departure}`}
        onPress={() => openTrip({ tripId: e.tripId, serviceDate: e.serviceDate, stopId: e.stopId })}
        accessibilityLabel={`${e.route.shortName ?? ''} ${hour}:${minute}`}
        style={({ pressed }) => ({ width: cell, padding: 2, borderRadius: 6, backgroundColor: pressed ? c.fill : 'transparent', opacity: e.departure < now ? 0.5 : 1 })}
      >
        {/* On one baseline: the snowflake (a drawing, not a letter) stands on it, as tall as the letter beside other minutes */}
        <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
          <Underlined on={e.accessible && underline} color={style?.color ?? c.label}>
            <Text numberOfLines={1} style={{ color: c.label, fontSize: 17, lineHeight: 22, fontWeight: '500', fontVariant: ['tabular-nums'], ...style }}>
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

  const note = (text: string, bold = false) => <Text style={{ paddingHorizontal: SPACE.gutter, paddingVertical: 10, color: c.secondary, fontSize: 15, fontWeight: bold ? '600' : '400' }}>{text}</Text>
  const centred = (children: ReactNode) => <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>{children}</Text>

  return (
    <View style={{ gap: 8 }}>
      <View style={{ backgroundColor: c.surface, borderRadius: 16, overflow: 'hidden' }}>
        {/* Like the departures' time controls: the day on the left, "Earlier" on the right */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: SPACE.gutter, paddingVertical: 10, borderBottomWidth: 0.5, borderBottomColor: c.separator }}>
          <Pressable onPress={() => setMenu(true)} accessibilityRole="button" accessibilityLabel={t('after.day')} hitSlop={6} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: pressed ? 0.5 : 1 })}>
            <ClockIcon size={16} color={day === today ? c.label : c.accent} />
            <Text style={{ color: day === today ? c.label : c.accent, fontSize: 13, fontWeight: '500' }}>{dayLabel(day)}</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          {/* A toggle (earlier hours of today stay shown), so it looks like the departures' Arrivals */}
          {day === today && <ToolbarChip label={t('after.earlier')} on={earlier} onPress={() => setEarlier((e) => !e)} />}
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
                  {s.hours.map(({ hour, chips }, i) => (
                    <View key={hour} style={{ flexDirection: 'row', borderTopWidth: i || s.day !== day ? 0.5 : 0, borderTopColor: c.separator }}>
                      <View style={{ width: 40, backgroundColor: c.fill, alignItems: 'center', paddingVertical: 6 }}>
                        <Text style={{ color: c.label, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{hour}</Text>
                      </View>
                      <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 6, paddingVertical: 4 }}>{chips.map((e) => chip(e, hour))}</View>
                    </View>
                  ))}
                </View>
              ))}
          </View>
        )}
        {/* A picked day shows whole */}
        {!pending && day === today && (fullDay || sections.some((s) => s.hidden > 0)) && (
          <Pressable onPress={() => setFullDay((f) => !f)} android_ripple={{ color: c.fill }} style={{ borderTopWidth: 0.5, borderTopColor: c.separator, paddingVertical: 12, alignItems: 'center' }}>
            <Text style={{ color: c.accent, fontSize: 15, fontWeight: '500' }}>{fullDay ? t('timetable.showLess') : t('timetable.fullDay')}</Text>
          </Pressable>
        )}
      </View>
      <Text style={{ paddingHorizontal: 4, color: c.secondary, fontSize: 13 }}>{t('timetable.scheduledNote')}</Text>
      {/* What the underline means: only needed when the accessibility mark is shown */}
      {underline && entries.some((e) => e.accessible) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 }}>
          <Underlined on color={c.label}>
            <Text style={{ color: c.label, fontSize: 15, lineHeight: 20, fontWeight: '600' }}>00</Text>
          </Underlined>
          <Text style={{ color: c.secondary, fontSize: 13 }}>{t('common.wheelchair')}</Text>
        </View>
      )}
      <PickerSheet
        visible={menu}
        onClose={() => setMenu(false)}
        groups={[{ label: t('after.day'), value: String(day), options: Array.from({ length: DAYS }, (_, i) => ({ value: String(today + i), title: dayLabel(today + i) })), onChange: (v) => pick(Number(v)) }]}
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
