import { Pressable, ScrollView, View } from 'react-native'
import { Text } from './Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ICON, RADIUS, ROW, SPACE, TYPE, useColors } from '../theme'
import BottomSheet from './BottomSheet'
import { CheckIcon } from './Icons'

export type PickerGroup = { label?: string; value: string; options: { value: string; title: string }[]; onChange: (value: string) => void }

/**
 * A choice from a short list (web's Menu): a sheet from the bottom with one or more groups of options, the current one ticked.
 * Picking one closes it.
 */
export default function PickerSheet({ visible, onClose, groups }: { visible: boolean; onClose: () => void; groups: PickerGroup[] }) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  if (!visible) return null
  return (
    <BottomSheet onClose={onClose}>
      {(close) => (
          <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.gutter, paddingBottom: insets.bottom + SPACE.gutter, gap: SPACE.gutter }}>
            {groups.map((g, gi) => (
              <View key={gi}>
                {g.label && <Text style={{ color: c.secondary, ...TYPE.note, fontWeight: '600', paddingHorizontal: SPACE.xs, paddingBottom: SPACE.xs, textTransform: 'uppercase' }}>{g.label}</Text>}
                <View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
                  {g.options.map((o, i) => (
                    <Pressable
                      key={o.value}
                      onPress={() => {
                        g.onChange(o.value)
                        close()
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: o.value === g.value }}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingHorizontal: SPACE.gutter,
                        ...ROW,
                        backgroundColor: pressed ? c.fill : undefined,
                        borderTopWidth: i ? 0.5 : 0,
                        borderTopColor: c.separator,
                      })}
                    >
                      <Text style={{ flex: 1, color: c.label, ...TYPE.row }}>{o.title}</Text>
                      {o.value === g.value && <CheckIcon size={ICON.m} color={c.accent} />}
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </ScrollView>
      )}
    </BottomSheet>
  )
}
