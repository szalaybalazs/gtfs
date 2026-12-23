import { useT } from '@gone/shared/i18n'
import { startJourney, useActiveJourney } from '@gone/shared/planner/activeJourney'
import { useWalkKmh } from '@gone/shared/planner/places'
import { clock, durationText } from '@gone/shared/planner/text'
import { useLiveJourney } from '@gone/shared/planner/useLiveJourney'
import { selectedJourney } from '@gone/shared/planner/usePlanner'
import { Redirect, router } from 'expo-router'
import { useState } from 'react'
import { Modal, Pressable, ScrollView, View } from 'react-native'
import { Text } from '../../../components/Text'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Header from '../../../components/Header'
import JourneyMap from '../../../components/JourneyMap'
import JourneyTimeline from '../../../components/JourneyTimeline'
import { journeyFollow } from '../../../lib/tripFollow'
import { RADIUS, SPACE, TYPE, useColors } from '../../../theme'

/** One planned journey as it stands now: its legs and vehicles on the map, and as a timeline (web's JourneyPage) */
export default function JourneyScreen() {
  const t = useT()
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [selected] = useState(selectedJourney)
  const planned = selected?.planned ?? null
  const live = useLiveJourney(planned, useWalkKmh())
  const started = useActiveJourney()?.planned.key === planned?.key
  const [mapOpen, setMapOpen] = useState(false)
  // Opened without a journey (the app was restarted): back to the planner
  if (!live) return <Redirect href="/plan" />
  const { journey: j, baseMs } = live
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header title={`${clock(baseMs, j.departure)} – ${clock(baseMs, j.arrival)} · ${durationText(t, j.arrival - j.departure)}`} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: SPACE.s, paddingBottom: insets.bottom + SPACE.xl, gap: SPACE.section }}>
        <View style={{ height: 220, borderRadius: RADIUS.card, overflow: 'hidden', backgroundColor: c.surface }}>
          <JourneyMap live={live} />
          <Pressable onPress={() => setMapOpen(true)} accessibilityRole="button" accessibilityLabel={t('map.openFullScreen')} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>
            <View style={{ position: 'absolute', right: 8, bottom: 8, borderRadius: RADIUS.pill, backgroundColor: c.surface, opacity: 0.92, paddingHorizontal: SPACE.m, paddingVertical: SPACE.xs, elevation: 2 }}>
              <Text style={{ color: c.label, ...TYPE.note, fontWeight: '600' }}>{t('map.tapToExplore')}</Text>
            </View>
          </Pressable>
        </View>
        {!started && baseMs + j.arrival * 1000 > Date.now() && (
          <Pressable
            onPress={() => {
              startJourney({ key: planned!.key, baseMs, journey: j }, selected!.to)
              void journeyFollow.start()
              // Back to the list: the journey is in the bar at the bottom now, and this page would only repeat it
              router.back()
            }}
            accessibilityRole="button"
            style={({ pressed }) => ({ borderRadius: RADIUS.control, backgroundColor: c.accent, paddingVertical: SPACE.m, alignItems: 'center', opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={{ color: '#ffffff', ...TYPE.row, fontWeight: '600' }}>{t('journey.start')}</Text>
          </Pressable>
        )}
        <JourneyTimeline live={live} />
      </ScrollView>
      <Modal visible={mapOpen} animationType="slide" onRequestClose={() => setMapOpen(false)} statusBarTranslucent navigationBarTranslucent>
        {/* A modal is its own window: the card's drag needs a gesture root here */}
        <GestureHandlerRootView style={{ flex: 1 }}>
          <JourneyMap live={live} onClose={() => setMapOpen(false)} />
        </GestureHandlerRootView>
      </Modal>
    </View>
  )
}
