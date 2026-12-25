import { useT } from '@gone/shared/i18n'
import { catchRide, useActiveJourney, type ActiveJourney, activeJourney, changeJourney, type Way } from '@gone/shared/planner/activeJourney'
import { canCatch, canSwap, journeyStep, troubleText } from '@gone/shared/planner/journeyMode'
import { useWalkKmh } from '@gone/shared/planner/places'
import { clock, durationText } from '@gone/shared/planner/text'
import { useLiveJourney } from '@gone/shared/planner/useLiveJourney'
import { useNow } from '@gone/shared/useTimetable'
import { Redirect, router, useFocusEffect, useNavigation } from 'expo-router'
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react'
import { BackHandler, Modal, Pressable, ScrollView, View } from 'react-native'
import { Text } from '../../../../components/Text'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import Header from '../../../../components/Header'
import { endStarted } from '../../../../components/JourneyBar'
import JourneyMap from '../../../../components/JourneyMap'
import JourneyTimeline from '../../../../components/JourneyTimeline'
import OtherWays from '../../../../components/OtherWays'
import { breakable } from '../../../../lib/breakable'
import { JOURNEY_PAGE, journeyPageIs } from '../../../../lib/openJourney'
import { RADIUS, ROW, SPACE, TYPE, useColors } from '../../../../theme'

/** The started journey, opened from its bar or its notification: the first page of its sheet (`SheetStack`) */
export default function ActiveJourneyScreen() {
  const a = useActiveJourney()
  // Ended, it stays drawn while the page goes
  const [last, setLast] = useState(a)
  if (a && a !== last) setLast(a)
  const shown = a ?? last
  const gone = !a && !!last
  // (in another tab, or under a page opened from here: once it is in front again)
  useFocusEffect(
    useCallback(() => {
      if (gone) router.back()
    }, [gone]),
  )
  return shown ? <Page a={shown} /> : <Redirect href="/" />
}

function Page({ a }: { a: ActiveJourney }) {
  const t = useT()
  const c = useColors()
  const navigation = useNavigation()
  const live = useLiveJourney(a.planned, useWalkKmh())!
  const now = useNow(10_000).getTime()
  const [swap, setSwap] = useState<number | null>(null)
  /** Another way on, tapped: nothing changes before OK (owner, 2026-12-23) */
  const [picked, setPicked] = useState<Way | null>(null)
  const [mapOpen, setMapOpen] = useState(false)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const { journey: j, baseMs } = live
  const { trouble } = journeyStep(j, baseMs, now)
  // Opened again while a stop, a trip or the other ways on are open from here: back to the journey itself
  useEffect(
    () =>
      journeyPageIs(() => {
        // (this page is in the sheet's own stack, that one in the tab's)
        if (!navigation.getParent()?.getParent()?.isFocused()) return false
        setSwap(null)
        setMapOpen(false)
        if (!navigation.isFocused()) router.dismissTo(JOURNEY_PAGE)
        return true
      }),
    [navigation],
  )
  // It belongs to no tab (its bar sits above them): leaving the tab it was opened in closes it, so it isn't found there later
  // as if it were that tab's page (owner, 2026-12-18)
  useEffect(
    () =>
      navigation.getParent()?.getParent()?.addListener('blur', () => {
        const tab = navigation.getParent()
        const state = tab?.getState()
        if (state?.routes[state.index ?? 0]?.name === 'active-journey') tab?.goBack()
      }),
    [navigation],
  )
  // Back closes the other ways on first
  useFocusEffect(
    useCallback(() => {
      if (swap == null) return
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setSwap(null)
        return true
      })
      return () => sub.remove()
    }, [swap]),
  )
  useEffect(() => {
    setPicked(null)
    scroll.current?.scrollTo({ y: 0, animated: false })
  }, [swap])
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header title={`${clock(baseMs, j.departure)} – ${clock(baseMs, j.arrival)} · ${durationText(t, j.arrival - j.departure)}`} />
      <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingTop: SPACE.s, paddingBottom: SPACE.xl, gap: SPACE.gutter }}>
        {swap != null ? (
          <OtherWays key={swap} a={a} live={live} at={swap} picked={picked} onPick={setPicked} onDone={() => setSwap(null)} />
        ) : (
          <>
            {trouble && (
              <View style={{ borderRadius: RADIUS.card, backgroundColor: c.surface, overflow: 'hidden' }}>
              <Pressable onPress={() => setSwap(trouble.at)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, paddingHorizontal: SPACE.gutter, ...ROW, opacity: pressed ? 0.6 : 1 })}>
                {/* The state as a solid chip, the sentence in the text's own colour: coloured text didn't read (owner, 2026-12-18) */}
                <View style={{ flex: 1, alignItems: 'flex-start', gap: SPACE.xs }}>
                  <View style={{ borderRadius: RADIUS.pill, backgroundColor: trouble.kind === 'risky' ? '#f59e0b' : '#dc2626', paddingHorizontal: SPACE.s, paddingVertical: 2 }}>
                    <Text style={{ color: trouble.kind === 'risky' ? '#000000' : '#ffffff', ...TYPE.note, fontWeight: '600' }}>{t(`journey.word.${trouble.kind}`)}</Text>
                  </View>
                  <Text style={{ color: c.label, ...TYPE.body, fontWeight: '500' }}>{breakable(troubleText(t, trouble, true))}</Text>
                </View>
                <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '600' }}>{t('journey.others')}</Text>
              </Pressable>
              {canCatch(trouble, baseMs, now) && (
                <Pressable onPress={() => catchRide(trouble.ride)} accessibilityRole="button" style={({ pressed }) => ({ alignItems: 'center', borderTopWidth: 0.5, borderTopColor: c.separator, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.m, opacity: pressed ? 0.6 : 1 })}>
                  <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '600' }}>{t('journey.caught')}</Text>
                </Pressable>
              )}
              </View>
            )}
            <View style={{ height: 220, borderRadius: RADIUS.card, overflow: 'hidden', backgroundColor: c.surface }}>
              <JourneyMap live={live} />
              <Pressable onPress={() => setMapOpen(true)} accessibilityRole="button" accessibilityLabel={t('map.openFullScreen')} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
            </View>
            <JourneyTimeline live={live} swaps={(at) => canSwap(j, baseMs, at, now)} onSwap={setSwap} />
            <Pressable onPress={endStarted} accessibilityRole="button" style={({ pressed }) => ({ borderRadius: RADIUS.card, backgroundColor: pressed ? c.fill : c.surface, paddingVertical: SPACE.m, alignItems: 'center' })}>
              <Text style={{ color: c.late, ...TYPE.row, fontWeight: '600' }}>{t('journey.end')}</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
      {swap != null && picked && (
        <Pressable
          onPress={() => {
            if (activeJourney() === a) changeJourney(picked.whole)
            setSwap(null)
          }}
          accessibilityRole="button"
          style={({ pressed }) => ({ marginHorizontal: SPACE.gutter, marginVertical: SPACE.m, borderRadius: RADIUS.card, backgroundColor: c.accent, paddingVertical: SPACE.m, alignItems: 'center', opacity: pressed ? 0.8 : 1 })}
        >
          <Text style={{ color: '#ffffff', ...TYPE.row, fontWeight: '600' }}>{t('common.ok')}</Text>
        </Pressable>
      )}
      <Modal visible={mapOpen} animationType="slide" onRequestClose={() => setMapOpen(false)} statusBarTranslucent navigationBarTranslucent>
        {/* A modal is its own window: the card's drag needs a gesture root here */}
        <GestureHandlerRootView style={{ flex: 1 }}>
          <JourneyMap live={live} onClose={() => setMapOpen(false)} />
        </GestureHandlerRootView>
      </Modal>
    </View>
  )
}
