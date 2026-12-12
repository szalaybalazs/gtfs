import { useT } from '@gone/shared/i18n'
import { clock } from '@gone/shared/planner/text'
import { goneText, hurryText, journeyWarning, type PlannedJourney } from '@gone/shared/planner/usePlanner'
import { useNow } from '@gone/shared/useTimetable'
import { Text, View } from 'react-native'
import { useColors } from '../theme'
import { WalkIcon } from './Icons'

/** "Reach the stop within 11 min…": only for what has to be done now, catching the first vehicle (web's HurryNow) */
export default function HurryNow({ planned }: { planned: Pick<PlannedJourney, 'journey' | 'baseMs'> }) {
  const t = useT()
  const c = useColors()
  const now = useNow(10_000)
  const w = journeyWarning(planned.journey)
  // The first vehicle has left, or can't be reached even hurrying: said plainly, nothing to hurry for
  if (w?.kind === 'missed') {
    return (
      <View style={{ borderRadius: 12, backgroundColor: `${c.late}1a`, paddingHorizontal: 12, paddingVertical: 8 }}>
        <Text style={{ color: c.late, fontSize: 15, fontWeight: '500' }}>{goneText(t, w, (s) => clock(planned.baseMs, s))}</Text>
      </View>
    )
  }
  if (w?.kind !== 'hurry') return null
  return (
    <View style={{ flexDirection: 'row', gap: 8, borderRadius: 12, backgroundColor: `${c.accent}1a`, paddingHorizontal: 12, paddingVertical: 8 }}>
      <WalkIcon size={20} color={c.accent} />
      <Text style={{ flex: 1, color: c.accent, fontSize: 15, fontWeight: '500' }}>{hurryText(t, planned, w, now.getTime(), (s) => clock(planned.baseMs, s))}</Text>
    </View>
  )
}
