import { othersFrom } from '@gone/shared/planner/usePlanner'
import { restFrom, restNow } from '@gone/shared/planner/journeyMode'
import { useT } from '@gone/shared/i18n'
import { useEarlier, useRest, type ActiveJourney, type Way } from '@gone/shared/planner/activeJourney'
import type { LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from './Text'
import { breakable } from '../lib/breakable'
import { ICON, RADIUS, ROW, SPACE, TYPE, useColors } from '../theme'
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
      style={({ pressed }) => ({ borderRadius: RADIUS.card, outlineWidth: 2, outlineColor: on ? c.accent : 'transparent', backgroundColor: pressed ? c.fill : c.surface, paddingHorizontal: SPACE.gutter, ...ROW })}
    >
      <JourneySummary onward planned={rest} now={null} />
    </Pressable>
    )
  }
  const heading = (text: string) => <Text style={{ color: c.label, ...TYPE.row, fontWeight: '600', paddingHorizontal: SPACE.xs, paddingTop: SPACE.xs }}>{text}</Text>
  return (
    <View style={{ gap: SPACE.m }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: SPACE.m, paddingHorizontal: SPACE.xs }}>
        <Text style={{ flex: 1, color: c.label, ...TYPE.section }}>{breakable(othersFrom(t, from?.name))}</Text>
        <Pressable onPress={onDone} accessibilityRole="button" hitSlop={10}>
          <Text style={{ color: c.accent, ...TYPE.row }}>{t('common.cancel')}</Text>
        </Pressable>
      </View>
      {status === 'done' && (!asked || earlier?.more) && (
        <Pressable onPress={() => setPages((n) => n + 1)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACE.s, borderRadius: RADIUS.card, backgroundColor: pressed ? c.fill : c.surface, paddingHorizontal: SPACE.gutter, ...ROW })}>
          <ChevronIcon size={ICON.xs} color={c.accent} style={{ transform: [{ rotate: '-90deg' }] }} />
          <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '600' }}>{t('journey.earlier')}</Text>
        </Pressable>
      )}
      {asked && !earlier && <View style={{ height: 112, borderRadius: RADIUS.card, backgroundColor: c.surface }} />}
      {earlier && !earlier.left.length && !earlier.ahead.length && <Text style={{ color: c.secondary, ...TYPE.body, paddingHorizontal: SPACE.xs }}>{t('journey.noEarlier')}</Text>}
      {!!earlier?.left.length && (
        <>
          <View>
            {heading(t('journey.alreadyLeft'))}
            <Text style={{ color: c.secondary, ...TYPE.note, paddingHorizontal: SPACE.xs }}>{t('journey.alreadyLeftHint')}</Text>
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
        <View style={{ borderRadius: RADIUS.card, backgroundColor: c.surface, paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.m, opacity: 0.7, gap: SPACE.xs }}>
          <Text style={{ color: c.secondary, ...TYPE.note, fontWeight: '600' }}>{t('journey.planNow')}</Text>
          <JourneySummary onward struck={gone} planned={{ baseMs: a.planned.baseMs, journey: now }} now={null} />
        </View>
      )}
      {asked && earlier && !!list.length && heading(t('journey.later'))}
      {status === 'loading' && [0, 1].map((i) => <View key={i} style={{ height: 112, borderRadius: RADIUS.card, backgroundColor: c.surface }} />)}
      {status === 'done' && !list.length && <Text style={{ color: c.secondary, ...TYPE.body, paddingHorizontal: SPACE.xs }}>{t('journey.noOthers')}</Text>}
      {list.map(way)}
    </View>
  )
}
