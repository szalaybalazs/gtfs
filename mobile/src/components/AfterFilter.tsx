import { afterLabel, afterValue, dayLabel, earlierKey, findEarlier, nextDays, pad2, parseAfter } from '@gone/shared/afterTime'
import { useT } from '@gone/shared/i18n'
import { localParts } from '@gone/shared/time'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACE, useColors } from '../theme'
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

/** Bottom sheet: hour and minute columns, the day as chips (today by far the common case), Now / Show */
function TimeSheet({ initial, onClose, onChoose }: { initial: Date | null; onClose: () => void; onChoose: (value: string | null) => void }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const days = useMemo(() => nextDays(7), [])
  const start = localParts(initial ?? new Date())
  const [h, setH] = useState(+start.hour)
  const [m, setM] = useState(+start.minute)
  const [day, setDay] = useState(initial && days.includes(start.date) ? start.date : days[0])
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', justifyContent: 'flex-end' }} onPress={onClose}>
        <Pressable
          onPress={() => {}}
          accessibilityViewIsModal
          style={{ backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: SPACE.gutter, paddingBottom: insets.bottom + 16 }}
        >
          <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: c.separator, marginBottom: 12 }} />
          <Text style={{ textAlign: 'center', color: c.secondary, fontSize: 13, fontWeight: '600', paddingBottom: 4 }}>{t('after.dialog')}</Text>

          {/* The columns: a grey band marks the selected row */}
          <View style={{ flexDirection: 'row', alignSelf: 'center', width: 224, alignItems: 'center' }}>
            <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: ITEM * Math.floor(VISIBLE / 2), height: ITEM, borderRadius: 10, backgroundColor: c.fill }} />
            <NumberColumn count={24} value={h} onChange={setH} align="right" />
            <Text style={{ color: c.label, fontSize: 23, fontWeight: '500' }}>:</Text>
            <NumberColumn count={60} value={m} onChange={setM} align="left" />
          </View>

          <Text style={{ color: c.secondary, fontSize: 15, marginTop: 12, marginBottom: 8, paddingHorizontal: 4 }}>{t('after.day')}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 4 }}>
            {days.map((d) => (
              <Pressable
                key={d}
                onPress={() => setDay(d)}
                accessibilityRole="button"
                accessibilityState={{ selected: d === day }}
                style={{ borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: d === day ? c.accent : c.fill }}
              >
                <Text style={{ fontSize: 13, fontWeight: '500', color: d === day ? '#fff' : c.label }}>{dayLabel(d, days, t)}</Text>
              </Pressable>
            ))}
          </ScrollView>

          <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>
            <Pressable onPress={() => onChoose(null)} style={({ pressed }) => ({ flex: 1, borderRadius: 12, paddingVertical: 12, backgroundColor: c.fill, alignItems: 'center', opacity: pressed ? 0.6 : 1 })}>
              <Text style={{ color: c.label, fontSize: 17, fontWeight: '500' }}>{t('after.now')}</Text>
            </Pressable>
            <Pressable
              onPress={() => onChoose(afterValue(day, h, m))}
              style={({ pressed }) => ({ flex: 1, borderRadius: 12, paddingVertical: 12, backgroundColor: c.accent, alignItems: 'center', opacity: pressed ? 0.8 : 1 })}
            >
              <Text style={{ color: '#fff', fontSize: 17, fontWeight: '600' }}>{t('after.show')}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

/** Clock + "Now" or the chosen time; opens the time sheet */
export function TimeControl() {
  const t = useT()
  const c = useColors()
  const { picked, after, setTime } = useAfter()
  const [open, setOpen] = useState(false)
  // The chosen time (what the countdowns run from), not where "Earlier" made the list start
  const label = afterLabel(picked ?? after, t)
  const tone = after ? c.accent : c.label
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={t('after.dialog')}
        hitSlop={6}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, opacity: pressed ? 0.5 : 1, flexShrink: 1 })}
      >
        <ClockIcon size={20} color={tone} />
        <Text numberOfLines={1} style={{ color: tone, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'], flexShrink: 1 }}>
          {label}
        </Text>
      </Pressable>
      {open && (
        <TimeSheet
          initial={picked}
          onClose={() => setOpen(false)}
          onChoose={(v) => {
            setTime(v)
            setOpen(false)
          }}
        />
      )}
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

/** Header row of a departures card: the time control and "⋯ Earlier" (one more row per tap) */
export default function AfterFilter({ stopIds, routeIds = null, extra, hideEarlier = false }: { stopIds: string[]; routeIds?: string[] | null; extra?: ReactNode; hideEarlier?: boolean }) {
  const t = useT()
  const c = useColors()
  const { after, loadEarlier } = useAfter()
  const [busy, setBusy] = useState(false)
  // Reset when the stops or the start change (the button may have something to show again)
  const key = earlierKey(stopIds, routeIds, after)
  const [noneFor, setNoneFor] = useState<string | null>(null)
  const none = noneFor === key
  const earlier = async () => {
    if (busy || stopIds.length === 0) return
    setBusy(true)
    try {
      const found = await findEarlier(stopIds, routeIds, after)
      if (found) loadEarlier(found)
      else setNoneFor(key)
    } catch {
      // Network hiccup: leave the list as it is
    } finally {
      setBusy(false)
    }
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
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
        <Pressable
          onPress={earlier}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={t('after.showEarlier')}
          hitSlop={6}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: busy ? 0.5 : pressed ? 0.6 : 1 })}
        >
          {busy ? <ActivityIndicator size="small" color={c.accent} /> : /* web: a text ⋯ (text-lg leading-none), not an icon */ <Text style={{ color: c.accent, fontSize: 18, lineHeight: 18 }}>⋯</Text>}
          <Text style={{ color: c.accent, fontSize: 15, fontWeight: '500' }}>{t('after.earlier')}</Text>
        </Pressable>
      )}
    </View>
  )
}
