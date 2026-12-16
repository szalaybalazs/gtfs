import { useT } from '@gone/shared/i18n'
import { activeJourney, changeJourney, endJourney, keepProgress, openJourneySheet, OVER_MS, useActiveJourney, useJourneySheet, useEarlier, useRest, type ActiveJourney, type Way } from '@gone/shared/planner/activeJourney'
import { canSwap, journeyStep, stepText, troubleText } from '@gone/shared/planner/journeyMode'
import { useWalkKmh } from '@gone/shared/planner/places'
import { clock, durationText } from '@gone/shared/planner/text'
import { useLiveJourney, type LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { rideRoute } from '@gone/shared/planner/usePlanner'
import { useNow } from '@gone/shared/useTimetable'
import { usePathname } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, { SlideInDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { breakable } from '../lib/breakable'
import { journeyFollow } from '../lib/tripFollow'
import { SPACE, useColors } from '../theme'
import BottomSheet from './BottomSheet'
import { ChevronIcon, WalkIcon } from './Icons'
import JourneyMap from './JourneyMap'
import JourneySummary from './JourneySummary'
import JourneyTimeline from './JourneyTimeline'
import RouteBadge from './RouteBadge'

/** Journey mode (T-71): the started journey in a bar above the tabs, on every page; it opens into the whole journey (web's JourneyBar) */
export default function JourneyBar() {
  const a = useActiveJourney()
  return a && <Bar a={a} />
}

function end() {
  journeyFollow.stop()
  endJourney()
}

function Bar({ a }: { a: ActiveJourney }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const live = useLiveJourney(a.planned, useWalkKmh())!
  const now = useNow(10_000).getTime()
  const open = useJourneySheet()
  const { journey: j, baseMs } = live
  // Its notification has the same times (the warnings come from there, also with the app in the background)
  useEffect(() => {
    keepProgress(a.planned, j)
    journeyFollow.update(j, baseMs)
  }, [a, j, baseMs])
  const state = journeyStep(j, baseMs, now)
  const { title, detail, tone } = stepText(t, j, baseMs, state, now)
  const over = now > baseMs + j.arrival * 1000 + OVER_MS
  useEffect(() => {
    if (over) end()
  }, [over])
  const { step } = state
  const ride = step.kind === 'walk' || step.kind === 'there' ? null : step.ride
  return (
    <>
      <Animated.View entering={SlideInDown.duration(260)}>
        <Pressable
          onPress={() => openJourneySheet(true)}
          accessibilityRole="button"
          accessibilityLabel={`${t('journey.title')}: ${title}, ${detail}`}
          style={({ pressed }) => ({ minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingLeft: insets.left + SPACE.gutter, paddingRight: insets.right + SPACE.gutter, backgroundColor: pressed ? c.fill : c.surface, borderTopWidth: 0.5, borderTopColor: c.separator })}
        >
          <View style={{ minWidth: 40, alignItems: 'center' }}>{ride ? <RouteBadge route={rideRoute(ride)} /> : <WalkIcon size={24} color={c.accent} />}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: c.label, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{title}</Text>
            <Text numberOfLines={1} style={{ color: !tone ? c.secondary : tone === 'risky' ? c.warn : c.late, fontSize: 13, fontWeight: tone ? '500' : '400' }}>{detail}</Text>
          </View>
          <ChevronIcon size={16} color={c.secondary} style={{ transform: [{ rotate: '-90deg' }] }} />
        </Pressable>
      </Animated.View>
      {open && <Sheet a={a} live={live} now={now} />}
    </>
  )
}

function Sheet({ a, live, now }: { a: ActiveJourney; live: LiveJourney; now: number }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const [swap, setSwap] = useState<number | null>(null)
  const [mapOpen, setMapOpen] = useState(false)
  const { journey: j, baseMs } = live
  const { trouble } = journeyStep(j, baseMs, now)
  const shut = () => openJourneySheet(false)
  // A stop or trip opened from here: the sheet makes way for its page
  const path = usePathname()
  const opened = useRef(path)
  useEffect(() => {
    if (path !== opened.current) openJourneySheet(false)
  }, [path])
  return (
    <BottomSheet onClose={shut} style={{ height: height - insets.top - 12, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: c.canvas }}>
      {(close) => (
        <>
          <Pressable onPress={() => close()} accessibilityRole="button" accessibilityLabel={t('common.close')} hitSlop={8} style={{ alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 40 }}>
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: c.secondary, opacity: 0.4 }} />
          </Pressable>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: SPACE.gutter, paddingBottom: 12 }}>
            <Text style={{ flex: 1, color: c.label, fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {clock(baseMs, j.departure)} – {clock(baseMs, j.arrival)}
              <Text style={{ color: c.secondary, fontSize: 17, fontWeight: '400' }}>{`  ${durationText(t, j.arrival - j.departure)}`}</Text>
            </Text>
            <Pressable onPress={() => close(end)} accessibilityRole="button" hitSlop={6} style={({ pressed }) => ({ borderRadius: 999, backgroundColor: c.fill, paddingHorizontal: 16, paddingVertical: 7, opacity: pressed ? 0.6 : 1 })}>
              <Text style={{ color: c.late, fontSize: 15, fontWeight: '600' }}>{t('journey.end')}</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingBottom: insets.bottom + 32, gap: SPACE.gutter }}>
            {swap != null ? (
              <Rest key={swap} a={a} live={live} at={swap} onDone={() => setSwap(null)} />
            ) : (
              <>
                {trouble && (
                  <Pressable onPress={() => setSwap(trouble.at)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, backgroundColor: c.surface, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row, opacity: pressed ? 0.6 : 1 })}>
                    <Text style={{ flex: 1, color: trouble.kind === 'risky' ? c.warn : c.late, fontSize: 15, fontWeight: '500' }}>{breakable(troubleText(t, trouble))}</Text>
                    <Text style={{ color: c.accent, fontSize: 15, fontWeight: '600' }}>{t('journey.others')}</Text>
                  </Pressable>
                )}
                <View style={{ height: 180, borderRadius: 16, overflow: 'hidden', backgroundColor: c.surface }}>
                  <JourneyMap live={live} />
                  <Pressable onPress={() => setMapOpen(true)} accessibilityRole="button" accessibilityLabel={t('map.openFullScreen')} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
                </View>
                <JourneyTimeline live={live} swaps={(at) => canSwap(j, baseMs, at, now)} onSwap={setSwap} />
              </>
            )}
          </ScrollView>
          <Modal visible={mapOpen} animationType="slide" onRequestClose={() => setMapOpen(false)} statusBarTranslucent navigationBarTranslucent>
            {/* A modal is its own window: the card's drag needs a gesture root here */}
            <GestureHandlerRootView style={{ flex: 1 }}>
              <JourneyMap live={live} onClose={() => setMapOpen(false)} />
            </GestureHandlerRootView>
          </Modal>
        </>
      )}
    </BottomSheet>
  )
}

/** The other ways on from a change: picking one puts it in the place of the rest of the journey */
function Rest({ a, live, at, onDone }: { a: ActiveJourney; live: LiveJourney; at: number; onDone: () => void }) {
  const t = useT()
  const c = useColors()
  const { status, list } = useRest(a, live.journey, at)
  const from = live.journey.legs[at]?.from
  const [asked, setAsked] = useState(false)
  const earlier = useEarlier(a, live.journey, at, list, asked)
  const way = ({ rest, whole }: Way) => (
    <Pressable
      key={`${rest.baseMs}|${rest.key}`}
      onPress={() => {
        if (activeJourney() === a) changeJourney(whole)
        onDone()
      }}
      accessibilityRole="button"
      style={({ pressed }) => ({ borderRadius: 16, backgroundColor: pressed ? c.fill : c.surface, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row })}
    >
      <JourneySummary planned={rest} now={null} />
    </Pressable>
  )
  const heading = (text: string) => <Text style={{ color: c.label, fontSize: 17, fontWeight: '600', paddingHorizontal: 4, paddingTop: 4 }}>{text}</Text>
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12, paddingHorizontal: 4 }}>
        <Text style={{ flex: 1, color: c.label, fontSize: 20, fontWeight: '700' }}>{breakable(t('journey.othersFrom', { stop: from?.name ?? t('plan.myLocation') }))}</Text>
        <Pressable onPress={onDone} accessibilityRole="button" hitSlop={10}>
          <Text style={{ color: c.accent, fontSize: 17 }}>{t('common.cancel')}</Text>
        </Pressable>
      </View>
      {!asked && status === 'done' && (
        <Pressable onPress={() => setAsked(true)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 16, backgroundColor: pressed ? c.fill : c.surface, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row })}>
          <ChevronIcon size={14} color={c.accent} style={{ transform: [{ rotate: '-90deg' }] }} />
          <Text style={{ color: c.accent, fontSize: 15, fontWeight: '600' }}>{t('journey.earlier')}</Text>
        </Pressable>
      )}
      {asked && !earlier && <View style={{ height: 112, borderRadius: 16, backgroundColor: c.surface }} />}
      {earlier && !earlier.left.length && !earlier.ahead.length && <Text style={{ color: c.secondary, fontSize: 15, paddingHorizontal: 4 }}>{t('journey.noEarlier')}</Text>}
      {!!earlier?.left.length && (
        <>
          <View>
            {heading(t('journey.alreadyLeft'))}
            <Text style={{ color: c.secondary, fontSize: 13, paddingHorizontal: 4 }}>{t('journey.alreadyLeftHint')}</Text>
          </View>
          {earlier.left.map(way)}
        </>
      )}
      {!!earlier?.ahead.length && (
        <>
          {heading(t('journey.ahead'))}
          {earlier.ahead.map(way)}
        </>
      )}
      {asked && earlier && !!list.length && heading(t('journey.later'))}
      {status === 'loading' && [0, 1].map((i) => <View key={i} style={{ height: 112, borderRadius: 16, backgroundColor: c.surface }} />)}
      {status === 'done' && !list.length && <Text style={{ color: c.secondary, fontSize: 15, paddingHorizontal: 4 }}>{t('journey.noOthers')}</Text>}
      {list.map(way)}
    </View>
  )
}
