import { View } from 'react-native'
import { drawn, trainWords, type TrainPlan } from '@gone/shared/planner/metroDoors'
import { useT } from '@gone/shared/i18n'
import { ICON, SPACE, TYPE, useColors } from '../theme'
import { ArrowRightIcon } from './Icons'
import { Text } from './Text'

/** A metro train as you see it from the platform, the door nearest the way out or the next line in the brand colour, an arrow the way it goes
 * (T-93; as on the iPhone, MetroTrain.swift) */
export function MetroTrain({ plan }: { plan: TrainPlan }) {
  const t = useT()
  const c = useColors()
  const arrow = (
    <View style={{ width: 14, alignItems: 'center', transform: [{ rotate: plan.frontRight ? '0deg' : '180deg' }] }}>
      <ArrowRightIcon size={ICON.xs} color={c.secondary} />
    </View>
  )
  return (
    <View style={{ paddingVertical: SPACE.s, gap: SPACE.xs }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
        {!plan.frontRight && arrow}
        {drawn(plan.cars, plan).map((car) => (
          <View key={car} style={{ flexShrink: 1, width: 40, height: 10, borderRadius: 3, borderWidth: 1, borderColor: c.secondary.replace('0.6)', '0.3)'), paddingHorizontal: 1, flexDirection: 'row', alignItems: 'flex-end', overflow: 'hidden' }}>
            {drawn(plan.doors, plan).map((door) => {
              const it = plan.spots.some((s) => s.car === car && s.door === door)
              return (
                <View key={door} style={{ flex: 1, height: '100%', alignItems: 'center', justifyContent: 'flex-end' }}>
                  <View style={it ? { width: 4, height: '75%', backgroundColor: c.accent } : { width: 1.5, height: '60%', backgroundColor: c.secondary, opacity: 0.35 }} />
                </View>
              )
            })}
          </View>
        ))}
        {plan.frontRight && arrow}
      </View>
      {trainWords(plan, t).map((line) => (
        <Text key={line} style={{ color: c.secondary, ...TYPE.note, fontWeight: '500' }}>{line}</Text>
      ))}
    </View>
  )
}
