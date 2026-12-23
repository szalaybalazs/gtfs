import { othersFrom } from '@gone/shared/planner/usePlanner'
import { restFrom, restNow } from '@gone/shared/planner/journeyMode'
import { useT } from '@gone/shared/i18n'
import { useEarlier, useRest, type ActiveJourney, type Way } from '@gone/shared/planner/activeJourney'
import type { LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from './Text'
import { breakable } from '../lib/breakable'
import { SPACE, useColors } from '../theme'
import { ChevronIcon } from './Icons'
import JourneySummary from './JourneySummary'

/** The other ways on from a change: OK (the page's) puts the one picked in the place of the rest of the journey */
export default function OtherWays({ a, live, at, picked, onPick, onDone }: { a: ActiveJourney; live: LiveJourney; at: number; picked: Way | null; onPick: (way: Way | null) => void; onDone: () => void }) {
  const t = useT()
  const c = useColors()
  const { status, list } = useRest(a, live.journey, at)
  const from = live.journey.legs[at]?.from
  /** How many times "Earlier departures" was asked for */
  const [pages, setPages] = useState(0)
  const asked = pages > 0
  const earlier = useEarlier(a, live.journey, at, list, pages)
  // What it does now, to compare arrivals with; crossed out once that vehicle can't be caught
  const now = restNow(live.journey, at)
  const gone = restFrom(live.journey, a.planned.baseMs, at, Date.now()).gone
  const way = (w: Way) => {
    const { rest } = w, on = picked?.rest.key === rest.key && picked.rest.baseMs === rest.baseMs
    return (
    <Pressable
      key={`${rest.baseMs}|${rest.key}`}
      onPress={() => onPick(on ? null : w)}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({ borderRadius: 16, outlineWidth: 2, outlineColor: on ? c.accent : 'transparent', backgroundColor: pressed ? c.fill : c.surface, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row })}
    >
      <JourneySummary onward planned={rest} now={null} />
    </Pressable>
    )
  }
  const heading = (text: string) => <Text style={{ color: c.label, fontSize: 17, fontWeight: '600', paddingHorizontal: 4, paddingTop: 4 }}>{text}</Text>
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12, paddingHorizontal: 4 }}>
        <Text style={{ flex: 1, color: c.label, fontSize: 20, fontWeight: '700' }}>{breakable(othersFrom(t, from?.name))}</Text>
        <Pressable onPress={onDone} accessibilityRole="button" hitSlop={10}>
          <Text style={{ color: c.accent, fontSize: 17 }}>{t('common.cancel')}</Text>
        </Pressable>
      </View>
      {status === 'done' && (!asked || earlier?.more) && (
        <Pressable onPress={() => setPages((n) => n + 1)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 16, backgroundColor: pressed ? c.fill : c.surface, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row })}>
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
      {now && (
        <View style={{ borderRadius: 16, backgroundColor: c.surface, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.row, opacity: 0.7, gap: 4 }}>
          <Text style={{ color: c.secondary, fontSize: 13, fontWeight: '600' }}>{t('journey.planNow')}</Text>
          <JourneySummary onward struck={gone} planned={{ baseMs: a.planned.baseMs, journey: now }} now={null} />
        </View>
      )}
      {asked && earlier && !!list.length && heading(t('journey.later'))}
      {status === 'loading' && [0, 1].map((i) => <View key={i} style={{ height: 112, borderRadius: 16, backgroundColor: c.surface }} />)}
      {status === 'done' && !list.length && <Text style={{ color: c.secondary, fontSize: 15, paddingHorizontal: 4 }}>{t('journey.noOthers')}</Text>}
      {list.map(way)}
    </View>
  )
}
