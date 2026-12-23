import { useT } from '@gone/shared/i18n'
import { clock } from '@gone/shared/planner/text'
import { isStarted, useActiveJourney } from '@gone/shared/planner/activeJourney'
import { goneText, hurryText, hurryUntil, journeyWarning, type PlannedJourney } from '@gone/shared/planner/usePlanner'
import { useNow } from '@gone/shared/useTimetable'
import { View } from 'react-native'
import { Text } from './Text'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import { WalkIcon } from './Icons'

/** "Reach the stop within 11 min…": only for what has to be done now, catching the first vehicle (web's HurryNow) */
export default function HurryNow({ planned }: { planned: Pick<PlannedJourney, 'journey' | 'baseMs'> }) {
  const t = useT()
  const c = useColors()
  const now = useNow(10_000)
  const active = useActiveJourney()
  const w = journeyWarning(planned.journey)
  // Under way, its bar says what to do
  if (isStarted(active, planned.journey)) return null
  // The first vehicle has left, or can't be reached even hurrying: said plainly, nothing to hurry for
  if (w?.kind === 'missed') {
    return (
      <View style={{ borderRadius: RADIUS.control, backgroundColor: `${c.late}1a`, paddingHorizontal: SPACE.m, paddingVertical: SPACE.s }}>
        <Text style={{ color: c.late, ...TYPE.body, fontWeight: '500' }}>{goneText(t, w, (s) => clock(planned.baseMs, s))}</Text>
      </View>
    )
  }
  if (w?.kind !== 'hurry' || now.getTime() > hurryUntil(planned)) return null
  return (
    <View style={{ flexDirection: 'row', gap: SPACE.s, borderRadius: RADIUS.control, backgroundColor: `${c.accent}1a`, paddingHorizontal: SPACE.m, paddingVertical: SPACE.s }}>
      <WalkIcon size={ICON.m} color={c.accent} />
      <Text style={{ flex: 1, color: c.accent, ...TYPE.body, fontWeight: '500' }}>{hurryText(t, planned, w, now.getTime(), (s) => clock(planned.baseMs, s))}</Text>
    </View>
  )
}
