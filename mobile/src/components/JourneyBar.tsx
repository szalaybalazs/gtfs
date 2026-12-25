import { useT } from '@gone/shared/i18n'
import { endJourney, keepProgress, OVER_MS, useActiveJourney, type ActiveJourney } from '@gone/shared/planner/activeJourney'
import { journeyStep, stepText } from '@gone/shared/planner/journeyMode'
import { useWalkKmh } from '@gone/shared/planner/places'
import { useLiveJourney } from '@gone/shared/planner/useLiveJourney'
import { rideRoute } from '@gone/shared/planner/usePlanner'
import { useNow } from '@gone/shared/useTimetable'
import { usePathname } from 'expo-router'
import { useEffect } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from './Text'
import Animated, { SlideInDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { JOURNEY_PAGE, openJourney } from '../lib/openJourney'
import { journeyFollow } from '../lib/tripFollow'
import { ICON, SPACE, TYPE, useColors } from '../theme'
import { ChevronIcon, WalkIcon } from './Icons'
import RouteBadge from './RouteBadge'

/** Journey mode (T-71): the started journey in a bar above the tabs, on every page; it opens the whole journey (app/…/active-journey.tsx) */
export default function JourneyBar() {
  const a = useActiveJourney()
  return a && <Bar a={a} />
}

export function endStarted() {
  journeyFollow.stop()
  endJourney()
}

function Bar({ a }: { a: ActiveJourney }) {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const live = useLiveJourney(a.planned, useWalkKmh())!
  const now = useNow(10_000).getTime()
  const open = usePathname().startsWith(JOURNEY_PAGE)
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
    if (over) endStarted()
  }, [over])
  const { step } = state
  const ride = step.kind === 'walk' || step.kind === 'there' ? null : step.ride
  if (open) return null
  return (
      <Animated.View entering={SlideInDown.duration(260)}>
        <Pressable
          onPress={() => openJourney()}
          accessibilityRole="button"
          accessibilityLabel={`${t('journey.title')}: ${title}, ${detail}`}
          style={({ pressed }) => ({ minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: SPACE.m, paddingVertical: SPACE.s, paddingLeft: insets.left + SPACE.gutter, paddingRight: insets.right + SPACE.gutter, backgroundColor: pressed ? c.fill : c.surface, borderTopWidth: 0.5, borderTopColor: c.separator })}
        >
          <View style={{ minWidth: 40, alignItems: 'center' }}>{ride ? <RouteBadge route={rideRoute(ride)} /> : <WalkIcon size={ICON.l} color={c.accent} />}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: c.label, ...TYPE.body, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{title}</Text>
            <Text numberOfLines={1} style={{ color: !tone ? c.secondary : tone === 'risky' ? c.warn : c.late, ...TYPE.note, fontWeight: tone ? '500' : '400' }}>{detail}</Text>
          </View>
          <ChevronIcon size={ICON.s} color={c.secondary} style={{ transform: [{ rotate: '-90deg' }] }} />
        </Pressable>
      </Animated.View>
  )
}
