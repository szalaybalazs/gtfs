import { afterLabel, afterValue, dayLabel, earlierKey, findEarlier, nextDays, pad2, parseAfter } from '@gone/shared/afterTime'
import { intlLocale, useT } from '@gone/shared/i18n'
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { localParts } from '@gone/shared/time'
import * as Haptics from 'expo-haptics'
import { router, useIsFocused, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native'
import { Text } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, useColors } from '../theme'
import BottomSheet from './BottomSheet'
import { ClockIcon } from './Icons'

/**
 * The departures window, kept in the route params so it survives back and forward (web: the query string):
 * after=HH:MM or YYYY-MM-DDTHH:MM (a chosen time), at=ISO (arrived from a trip), earlier=ISO ("⋯ Earlier").
 */
export function useAfter() {
  const p = useLocalSearchParams<{ after?: string; at?: string; earlier?: string }>()
  const parsed = useMemo(() => parseAfter({ after: p.after, at: p.at, earlier: p.earlier }), [p.after, p.at, p.earlier])
  return {
    ...parsed,
    /** The raw params, to carry over to a page opened from here */
    raw: { after: p.after, at: p.at, earlier: p.earlier },
    setTime: (value: string | null) => router.setParams({ after: value ?? undefined, at: undefined, earlier: undefined }),
    /** Start the list at this (earlier) departure */
    loadEarlier: (at: Date) => router.setParams({ earlier: at.toISOString() }),
  }
}

const ITEM = 40
const VISIBLE = 5

/** A snapping column of numbers (the web's wheel): the middle row is the value; tap a row to jump to it */
function NumberColumn({ count, value, onChange, align }: { count: number; value: number; onChange: (v: number) => void; align: 'left' | 'right' }) {
  const c = useColors()
  const ref = useRef<ScrollViewInstance>(null)
  const [centre, setCentre] = useState(value)
  const last = useRef(value)
  const indexOf = (e: NativeSyntheticEvent<NativeScrollEvent>) => Math.max(0, Math.min(count - 1, Math.round(e.nativeEvent.contentOffset.y / ITEM)))
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = indexOf(e)
    if (i !== last.current) {
      last.current = i
      setCentre(i)
      // At once: "Show" pressed while the wheel still turns takes the number on screen
      onChange(i)
      void Haptics.selectionAsync()
    }
  }
  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => onChange(indexOf(e))
  return (
    <ScrollView
      ref={ref}
      style={{ height: ITEM * VISIBLE, flex: 1 }}
      contentContainerStyle={{ paddingVertical: ITEM * Math.floor(VISIBLE / 2) }}
      showsVerticalScrollIndicator={false}
      snapToInterval={ITEM}
      decelerationRate="fast"
      onLayout={() => ref.current?.scrollTo({ y: value * ITEM, animated: false })}
      onScroll={onScroll}
      scrollEventThrottle={16}
      onMomentumScrollEnd={settle}
      onScrollEndDrag={settle}
      nestedScrollEnabled
    >
      {Array.from({ length: count }, (_, i) => (
        <Pressable
          key={i}
          onPress={() => {
            ref.current?.scrollTo({ y: i * ITEM, animated: true })
            onChange(i)
          }}
          style={{ height: ITEM, justifyContent: 'center', paddingHorizontal: 14, alignItems: align === 'right' ? 'flex-end' : 'flex-start' }}
        >
          <Text
            style={{
              fontSize: 23,
              fontVariant: ['tabular-nums'],
              color: c.label,
              fontWeight: i === centre ? '600' : '400',
              opacity: Math.max(0.2, 1 - Math.abs(i - centre) * 0.3),
            }}
          >
            {pad2(i)}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  )
}

/**
 * Bottom sheet: Now / Done on top, hour and minute columns, then today / tomorrow / the day after (the third reads
 * "Other day" for a later one) and a row opening the system date dialog for any day. Changes apply as they're made,
 * so closing the sheet any way keeps them; "Now" goes back to the clock.
 */
export function TimeSheet({ initial, onClose, onApply }: { initial: Date | null; onClose: () => void; onApply: (value: string | null) => void }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const days = useMemo(() => nextDays(3), [])
  const start = localParts(initial ?? new Date())
  const [h, setH] = useState(+start.hour)
  const [m, setM] = useState(+start.minute)
  const [day, setDay] = useState(initial ? start.date : days[0])
  const custom = !days.includes(day)
  // Always with the day: a bare HH:MM that's already past would roll over to tomorrow
  const apply = (d: string, hh: number, mm: number) => {
    if (d === day && hh === h && mm === m) return
    setDay(d)
    setH(hh)
    setM(mm)
    onApply(afterValue(d, hh, mm))
  }
  const pickDate = () =>
    DateTimePickerAndroid.open({
      value: new Date(`${day}T12:00:00`),
      mode: 'date',
      minimumDate: new Date(`${days[0]}T00:00:00`),
      onChange: (e, date) => {
        if (e.type === 'set' && date) apply(`${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`, h, m)
      },
    })
  const dateText = new Date(`${day}T12:00:00`).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <BottomSheet onClose={onClose} style={{ backgroundColor: c.canvas, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: SPACE.gutter, paddingTop: 12, paddingBottom: insets.bottom + 16 }}>
      {(close) => (
        <>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 8 }}>
            <Pressable onPress={() => close(() => (onApply(null), onClose()))} hitSlop={10}>
              <Text style={{ color: c.accent, fontSize: 17 }}>{t('after.now')}</Text>
            </Pressable>
            <Pressable onPress={() => close()} hitSlop={10}>
              <Text style={{ color: c.accent, fontSize: 17 }}>{t('common.done')}</Text>
            </Pressable>
          </View>

          {/* The columns: a grey band marks the selected row. Hours and minutes turn independently. */}
          <View style={{ flexDirection: 'row', alignSelf: 'center', width: 224, alignItems: 'center' }}>
            <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: ITEM * Math.floor(VISIBLE / 2), height: ITEM, borderRadius: 10, backgroundColor: c.fill }} />
            <NumberColumn count={24} value={h} onChange={(v) => apply(day, v, m)} align="right" />
            <Text style={{ color: c.label, fontSize: 23, fontWeight: '500' }}>:</Text>
            <NumberColumn count={60} value={m} onChange={(v) => apply(day, h, v)} align="left" />
          </View>

          <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>
            {days.map((d, i) => {
              // A day picked in the date row takes the third pill's place
              const other = custom && i === 2
              const on = other || d === day
              return (
                <Pressable
                  key={d}
                  onPress={() => apply(d, h, m)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  style={{ flex: 1, alignItems: 'center', borderRadius: 999, paddingVertical: 10, backgroundColor: on ? c.accent : c.fill }}
                >
                  <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: '600', color: on ? '#fff' : c.label }}>
                    {other ? t('after.otherDay') : dayLabel(d, days, t)}
                  </Text>
                </Pressable>
              )
            })}
          </View>
          <Pressable
            onPress={pickDate}
            accessibilityRole="button"
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: c.surface }}
          >
            <Text style={{ color: c.label, fontSize: 17 }}>{t('after.day')}</Text>
            <Text style={{ color: c.accent, fontSize: 17 }}>{dateText}</Text>
          </Pressable>
        </>
      )}
    </BottomSheet>
  )
}

/** Clock + "Now" or the chosen time; opens the time sheet */
export function TimeControl() {
  const t = useT()
  const c = useColors()
  const { picked, after, setTime } = useAfter()
  const [open, setOpen] = useState(false)
  // The chosen time (what the countdowns run from), not where "Earlier" made the list start; the short form only when the long one doesn't fit
  const at = picked ?? after
  const long = afterLabel(at, t)
  const [shortFor, setShortFor] = useState<string | null>(null)
  const label = shortFor === long ? afterLabel(at, t, true) : long
  const tone = after ? c.accent : c.label
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={t('after.dialog')}
        hitSlop={6}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: pressed ? 0.5 : 1, flexShrink: 1 })}
      >
        <ClockIcon size={16} color={tone} />
        <Text
          numberOfLines={1}
          onTextLayout={(e) => {
            if (label === long && e.nativeEvent.lines[0] && e.nativeEvent.lines[0].text.length < long.length) setShortFor(long)
          }}
          style={{ color: tone, fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'], flexShrink: 1 }}
        >
          {label}
        </Text>
      </Pressable>
      {open && <TimeSheet initial={picked} onClose={() => setOpen(false)} onApply={setTime} />}
    </>
  )
}

/** A small toggle chip for the toolbar (e.g. "Arrivals") */
export function ToolbarChip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const c = useColors()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: on ? c.accent : c.fill }}
    >
      <Text style={{ fontSize: 13, fontWeight: '500', color: on ? '#fff' : c.label }}>{label}</Text>
    </Pressable>
  )
}

/** Header row of a departures card: the time control and "Earlier" (one more row per tap) */
export default function AfterFilter({
  stopIds,
  routeIds = null,
  extra,
  hideEarlier = false,
  arrivals = false,
}: {
  stopIds: string[]
  routeIds?: string[] | null
  extra?: ReactNode
  hideEarlier?: boolean
  /** The list shows arrivals too, so "Earlier" looks for those as well (as iOS) */
  arrivals?: boolean
}) {
  const t = useT()
  const c = useColors()
  const { after, loadEarlier } = useAfter()
  const [busy, setBusy] = useState(false)
  // Reset when the stops or the start change (the button may have something to show again)
  const key = earlierKey(stopIds, routeIds, after)
  const [noneFor, setNoneFor] = useState<string | null>(null)
  // The answer can come after another page was opened (or this one closed): setParams would then write onto that page.
  // It is kept for this page instead, and applied when the user is back on it
  const isFocused = useIsFocused()
  const live = useRef({ focused: isFocused, key, gone: false })
  live.current.focused = isFocused
  live.current.key = key
  const [held, setHeld] = useState<{ key: string; at: Date } | null>(null)
  useEffect(() => {
    const state = live.current
    state.gone = false
    return () => void (state.gone = true)
  }, [])
  useEffect(() => {
    if (!isFocused || !held) return
    setHeld(null)
    // Not when the time was changed since: the answer was for the list as it was
    if (held.key === key) loadEarlier(held.at)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused, held, key])
  const none = noneFor === key
  const flash = useSharedValue(0)
  const flashStyle = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(flash.value, [0, 1], ['transparent', c.accent]) }))
  const flashText = useAnimatedStyle(() => ({ color: interpolateColor(flash.value, [0, 1], [c.accent, '#ffffff']) }))
  const earlier = async () => {
    if (busy || stopIds.length === 0) return
    flash.value = 1
    setBusy(true)
    try {
      const found = await findEarlier(stopIds, routeIds, after, arrivals)
      const now = live.current
      if (now.gone) return
      if (!found) setNoneFor(key)
      // Asked for another start meanwhile: this answer is for a list that is no longer shown
      else if (now.key !== key) return
      else if (now.focused) loadEarlier(found)
      else setHeld({ key, at: found })
    } catch {
      // Network hiccup: leave the list as it is
    } finally {
      setBusy(false)
      flash.value = withTiming(0, { duration: 600 })
    }
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: SPACE.gutter,
        paddingVertical: 10,
        borderBottomWidth: 0.5,
        borderBottomColor: c.separator,
      }}
    >
      <TimeControl />
      <View style={{ flex: 1 }} />
      {extra}
      {!none && !hideEarlier && (
        // A one-shot, not a toggle: plain text at rest, a pill that lights up while it loads and then fades back
        <Pressable onPress={earlier} disabled={busy} accessibilityRole="button" accessibilityLabel={t('after.showEarlier')} hitSlop={6}>
          <Animated.View style={[{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }, flashStyle]}>
            <Animated.Text style={[{ fontSize: 13, fontWeight: '500' }, flashText]}>{t('after.earlier')}</Animated.Text>
          </Animated.View>
        </Pressable>
      )}
    </View>
  )
}
