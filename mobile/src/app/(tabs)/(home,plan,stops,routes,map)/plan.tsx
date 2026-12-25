import { parseAfter } from '@gone/shared/afterTime'
import { intlLocale, useT, type MessageKey, type TFunction } from '@gone/shared/i18n'
import { planFrom, setPlanForm, setWalkKmh, usePlanForm, useWalkKmh, WALK_SPEEDS, type PlanEnd, type PlanMode, type PlanPlace, type WalkKmh } from '@gone/shared/planner/places'
import { storedTrip } from '@gone/shared/linesAndTrips'
import { selectJourney, usePlanner } from '@gone/shared/planner/usePlanner'
import { useActive } from '@gone/shared/platform'
import { formatTime, localParts, TIME_ZONE } from '@gone/shared/time'
import { useNow } from '@gone/shared/useTimetable'
import { router, useIsFocused } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import Animated, { cancelAnimation, FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import { Text } from '../../../components/Text'
import { TimeSheet } from '../../../components/AfterFilter'
import { BusIcon, ChevronIcon, ClockIcon, CloseIcon, LocationIcon, PinIcon, UpDownIcon } from '../../../components/Icons'
import JourneySummary from '../../../components/JourneySummary'
import PickerSheet from '../../../components/PickerSheet'
import PlacePicker from '../../../components/PlacePicker'
import SavedPlaces from '../../../components/SavedPlaces'
import { Screen } from '../../../components/Screen'
import { useGeolocation } from '../../../lib/useGeolocation'
import { ICON, RADIUS, ROW, SPACE, TYPE, useColors } from '../../../theme'

const MODES: { value: PlanMode; label: MessageKey }[] = [
  { value: 'now', label: 'plan.leaveNow' },
  { value: 'depart', label: 'plan.leaveAt' },
  { value: 'arrive', label: 'plan.arriveBy' },
]
const MOVE = LinearTransition.duration(300)
/** "18:40", with the day unless it is today */
function timeText(t: TFunction, at: number, now: number) {
  const day = (ms: number) => localParts(new Date(ms)).date
  const time = formatTime(new Date(at))
  if (day(at) === day(now)) return time
  if (day(at) === day(now + 86_400_000)) return `${t('day.tomorrow')} ${time}`
  return `${new Date(at).toLocaleDateString(intlLocale(), { weekday: 'short', month: 'short', day: 'numeric', timeZone: TIME_ZONE })} ${time}`
}

/** Plan tab: from A to B with the offline engine: the two ends, when, and the journeys found (web's PlanPage) */
export default function Plan() {
  const t = useT()
  const c = useColors()
  const form = usePlanForm()
  const walkKmh = useWalkKmh()
  const { vehicle } = form
  const needsHere = (form.from === 'here' && !vehicle) || form.to === 'here'
  const geo = useGeolocation(needsHere)
  const here = geo.coords
  const resolve = (e: PlanEnd) => (e === 'here' ? (here ? { lat: here.lat, lon: here.lon, name: t('plan.myLocation') } : null) : e)
  const { status, journeys, canLater, later } = usePlanner({ vehicle, from: resolve(form.from), to: resolve(form.to), mode: form.mode, at: form.at, walkKmh, active: useActive() })
  const now = useNow(15_000).getTime()
  const [picking, setPicking] = useState<'from' | 'to' | null>(null)
  // Opened from a trip's page without a place to go. Once this tab is in front: a sheet opened before that goes to the tab being left
  const inFront = useIsFocused()
  useEffect(() => {
    if (!form.asksTo || !inFront) return
    const timer = setTimeout(() => {
      setPlanForm({ asksTo: false })
      setPicking('to')
    }, 350)
    return () => clearTimeout(timer)
  }, [form.asksTo, inFront])
  // A vehicle that has reached its end is nobody's start any more
  useEffect(() => {
    const last = vehicle && storedTrip({ tripId: vehicle.tripId, date: vehicle.serviceDate, routeId: vehicle.route.routeId })?.stops.at(-1)
    // (with no live time at hand it may be running late: an hour's grace, as everywhere)
    if (last && Date.parse(last.arrival) + (last.realtime ? 0 : 3_600_000) < now) setPlanForm({ vehicle: null, from: 'here' })
  }, [vehicle, now])
  const [timeOpen, setTimeOpen] = useState(false)
  /** The time sheet's value so far; undefined: untouched, null: "Now" */
  const chosen = useRef<string | null | undefined>(undefined)
  const [sheet, setSheet] = useState<'time' | 'speed' | null>(null)

  // The placeholders breathe on the UI's own thread: they move while the search runs
  const waiting = status === 'loading' || status === 'planning'
  const reduced = useReducedMotion()
  const breath = useSharedValue(1)
  useEffect(() => {
    if (waiting && !reduced) breath.value = withRepeat(withTiming(0.55, { duration: 800 }), -1, true)
    else {
      cancelAnimation(breath)
      breath.value = 1
    }
  }, [waiting, reduced, breath])
  const breathing = useAnimatedStyle(() => ({ opacity: breath.value }))

  const at = form.at ?? now
  const setMode = (mode: PlanMode) => {
    // Leave: the next five minutes; arrive: an hour from now
    const start = Math.ceil((Date.now() + (mode === 'arrive' ? 3_600_000 : 0)) / 300_000) * 300_000
    setPlanForm({ mode, at: mode === 'now' ? null : (form.at ?? start) })
  }
  const whenLabel = form.mode === 'now' ? t('plan.leaveNow') : t(form.mode === 'depart' ? 'plan.leaveAtTime' : 'plan.arriveByTime', { time: timeText(t, at, now) })
  const card = { backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' } as const

  const endRow = (which: 'from' | 'to') => {
    const end = form[which]
    const on = which === 'from' ? vehicle : null
    return (
      <Pressable
        onPress={() => setPicking(which)}
        android_ripple={{ color: c.fill }}
        accessibilityRole="button"
        style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, ...ROW, paddingLeft: SPACE.gutter, paddingRight: SPACE.s, borderTopWidth: which === 'to' ? 0.5 : 0, borderTopColor: c.separator }}
      >
        {on ? <BusIcon size={ICON.m} color={c.accent} /> : end === 'here' ? <LocationIcon size={ICON.m} color={c.accent} /> : <PinIcon size={ICON.m} color={c.secondary} />}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: c.secondary, ...TYPE.note }}>{t(on ? 'aboard.vehicle' : which === 'from' ? 'plan.from' : 'plan.to')}</Text>
          <Text numberOfLines={1} style={{ color: end || on ? c.label : c.secondary, ...TYPE.row, fontWeight: '500' }}>
            {on ? [on.route.shortName, on.headsign].filter(Boolean).join(' · ') : end === 'here' ? t('plan.myLocation') : (end?.name ?? t('plan.choose'))}
          </Text>
        </View>
        {/* Emptied, the saved places are back under the form */}
        {which === 'to' && end && (
          <Pressable onPress={() => setPlanForm({ to: null })} accessibilityRole="button" accessibilityLabel={t('common.clear')} hitSlop={12} style={({ pressed }) => ({ padding: SPACE.s, opacity: pressed ? 0.6 : 1 })}>
            <CloseIcon size={ICON.s} color={c.secondary} />
          </Pressable>
        )}
      </Pressable>
    )
  }
  /** A setting in the opened time card: its name and the value, which opens a sheet */
  const choice = (label: string, value: string, open: () => void) => (
    <Pressable onPress={open} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: SPACE.xs, opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ color: c.label, ...TYPE.row }}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
        <Text style={{ color: c.accent, ...TYPE.row }}>{value}</Text>
        <UpDownIcon size={ICON.s} color={c.accent} />
      </View>
    </Pressable>
  )

  const message =
    status === 'missing'
      ? t('plan.noSchedule')
      : status === 'idle'
        ? needsHere && !here
          ? (geo.error ?? t('nearby.finding'))
          : t('plan.pickEnds')
        : status === 'done' && journeys.length === 0
          ? t(vehicle ? 'aboard.noJourney' : 'plan.none')
          : null

  return (
    <>
      <Screen title={t('nav.plan')}>
        <View style={{ gap: SPACE.gutter, marginTop: -8 }}>
          <View style={{ ...card, flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              {endRow('from')}
              {endRow('to')}
            </View>
            <Pressable disabled={!!vehicle} onPress={() => setPlanForm({ from: form.to, to: form.from })} accessibilityRole="button" accessibilityLabel={t('plan.swap')} hitSlop={6} style={({ pressed }) => ({ marginRight: SPACE.m, borderRadius: RADIUS.pill, padding: SPACE.s, backgroundColor: c.fill, opacity: vehicle ? 0.3 : pressed ? 0.6 : 1 })}>
              <UpDownIcon size={ICON.m} color={c.label} />
            </Pressable>
          </View>

          {/* (on a vehicle it is always now) */}
          {!vehicle && <View style={card}>
            <Pressable onPress={() => setTimeOpen(!timeOpen)} android_ripple={{ color: c.fill }} accessibilityRole="button" accessibilityState={{ expanded: timeOpen }} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, paddingHorizontal: SPACE.gutter, ...ROW }}>
              <ClockIcon size={ICON.m} color={c.secondary} />
              <Text numberOfLines={1} style={{ flex: 1, color: c.label, ...TYPE.row, fontWeight: '500' }}>
                {whenLabel}
              </Text>
              <ChevronIcon size={ICON.s} color={c.secondary} style={{ opacity: 0.6, transform: [{ rotate: timeOpen ? '-90deg' : '90deg' }] }} />
            </Pressable>
            {timeOpen && (
              <View style={{ gap: SPACE.m, borderTopWidth: 0.5, borderTopColor: c.separator, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.m }}>
                <View accessibilityRole="radiogroup" accessibilityLabel={t('plan.when')} style={{ flexDirection: 'row', gap: SPACE.s }}>
                  {MODES.map((m) => {
                    const on = m.value === form.mode
                    return (
                      <Pressable key={m.value} onPress={() => setMode(m.value)} accessibilityRole="radio" accessibilityState={{ checked: on }} style={{ flex: 1, alignItems: 'center', borderRadius: RADIUS.pill, paddingVertical: SPACE.s, paddingHorizontal: SPACE.xs, backgroundColor: on ? c.accent : c.fill }}>
                        <Text numberOfLines={1} style={{ ...TYPE.body, fontWeight: '600', color: on ? '#ffffff' : c.label }}>
                          {t(m.label)}
                        </Text>
                      </Pressable>
                    )
                  })}
                </View>
                {form.mode !== 'now' && choice(t('plan.time'), timeText(t, at, now), () => setSheet('time'))}
                {choice(t('plan.walkSpeed'), t(`plan.speed.${walkKmh}` as MessageKey), () => setSheet('speed'))}
              </View>
            )}
          </View>}

          {/* In the room a planned trip takes later; the place list has them too */}
          {!form.to && <SavedPlaces here={here} />}

          {message && <Text style={{ ...card, padding: SPACE.gutter, color: c.secondary, ...TYPE.body }}>{message}</Text>}
          {(status === 'loading' || status === 'planning') && (
            <Animated.View exiting={FadeOut.duration(150)} style={[{ gap: SPACE.gutter }, breathing]} accessibilityLabel={status === 'loading' ? t('plan.scheduleLoading') : t('common.loading')}>
              {status === 'loading' && <Text style={{ paddingHorizontal: SPACE.xs, color: c.secondary, ...TYPE.body }}>{t('plan.scheduleLoading')}</Text>}
              {[0, 1, 2].map((i) => (
                <View key={i} style={{ ...card, gap: SPACE.m, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.m }}>
                  <View style={{ height: 24, width: '40%', borderRadius: RADIUS.small, backgroundColor: c.fill }} />
                  <View style={{ height: 24, width: '60%', borderRadius: RADIUS.small, backgroundColor: c.fill }} />
                  <View style={{ height: 16, width: '50%', borderRadius: RADIUS.small, backgroundColor: c.fill }} />
                </View>
              ))}
            </Animated.View>
          )}
          {journeys.map((p) => (
            // A plan with newer times may order them anew: they slide to their places, new ones fade in
            <Animated.View key={`${p.baseMs}|${p.key}`} layout={MOVE} entering={FadeIn.duration(220)} exiting={FadeOut.duration(150)} style={card}>
              <Pressable
                onPress={() => {
                  selectJourney(p, resolve(form.to)!)
                  router.push('/journey')
                }}
                android_ripple={{ color: c.fill }}
                accessibilityRole="button"
                style={{ paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.m }}
              >
                <JourneySummary planned={p} now={form.mode === 'now' ? now : null} />
              </Pressable>
            </Animated.View>
          ))}
          {status === 'done' && canLater && (
            <Pressable onPress={later} accessibilityRole="button" style={({ pressed }) => ({ alignItems: 'center', borderRadius: RADIUS.pill, paddingVertical: SPACE.m, backgroundColor: c.fill, opacity: pressed ? 0.6 : 1 })}>
              <Text style={{ color: c.label, ...TYPE.body, fontWeight: '600' }}>{t('plan.later')}</Text>
            </Pressable>
          )}
        </View>
      </Screen>
      {picking && (
        <PlacePicker
          title={t(picking === 'from' ? 'plan.from' : 'plan.to')}
          here={here}
          chosen={form[picking] === 'here' ? null : (form[picking] as PlanPlace | null)}
          onClose={() => setPicking(null)}
          onVehicle={picking === 'from' ? (v) => (planFrom(v), setPicking(null)) : undefined}
          onPick={(end) => {
            if (picking === 'from') setPlanForm({ vehicle: null })
            if (vehicle) return setPlanForm({ [picking]: end }), setPicking(null)
            // Picking what the other end already is swaps them
            const other = picking === 'from' ? 'to' : 'from'
            const o = form[other]
            const same = end === 'here' ? o === 'here' : end && o && o !== 'here' && end.name === o.name && end.lat === o.lat
            setPlanForm(same ? { [picking]: end, [other]: form[picking] } : { [picking]: end })
            setPicking(null)
          }}
        />
      )}
      {sheet === 'time' && (
        <TimeSheet
          initial={new Date(at)}
          // Planned once the sheet closes, not for every number the wheels pass
          onApply={(v) => (chosen.current = v)}
          onClose={() => {
            const v = chosen.current
            chosen.current = undefined
            setSheet(null)
            if (v === undefined) return
            const time = parseAfter({ after: v }).picked
            setPlanForm(time ? { at: time.getTime() } : { mode: 'now', at: null })
          }}
        />
      )}
      <PickerSheet
        visible={sheet === 'speed'}
        onClose={() => setSheet(null)}
        groups={[{ label: t('plan.walkSpeed'), value: String(walkKmh), options: WALK_SPEEDS.map((v) => ({ value: String(v), title: `${t(`plan.speed.${v}` as MessageKey)} · ${t('plan.kmh', { n: v })}` })), onChange: (v) => setWalkKmh(Number(v) as WalkKmh) }]}
      />
    </>
  )
}
