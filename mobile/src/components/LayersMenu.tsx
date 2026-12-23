import { CATEGORIES } from '@gone/shared/categories'
import { useT } from '@gone/shared/i18n'
import { useMapLayers } from '@gone/shared/mapLayers'
import { Pressable, Switch, View, type ViewStyle } from 'react-native'
import { Text } from './Text'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import CategoryIcon from './CategoryIcon'

/** The map's layers card (web's LayersMenu): switches for vehicles and stops, and which lines to draw */
export default function LayersMenu({ style }: { style?: ViewStyle }) {
  const t = useT()
  const c = useColors()
  const [layers, set] = useMapLayers()
  const toggleLine = (key: (typeof CATEGORIES)[number]['key']) =>
    set({ lines: layers.lines.includes(key) ? layers.lines.filter((k) => k !== key) : [...layers.lines, key] })
  const row = (label: string, on: boolean, change: (v: boolean) => void) => (
    <Pressable onPress={() => change(!on)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: SPACE.xs, paddingHorizontal: SPACE.xs }}>
      <Text style={{ color: c.label, ...TYPE.body }}>{label}</Text>
      <Switch value={on} onValueChange={change} trackColor={{ true: c.accent, false: c.fill }} thumbColor="#ffffff" />
    </Pressable>
  )
  return (
    <View
      accessibilityLabel={t('layers.title')}
      style={[{ width: 264, borderRadius: RADIUS.card, backgroundColor: c.surface, padding: SPACE.m, elevation: 8, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12 }, style]}
    >
      <Text style={{ color: c.secondary, ...TYPE.note, fontWeight: '600', paddingHorizontal: SPACE.xs, paddingBottom: SPACE.xs }}>{t('layers.title')}</Text>
      {row(t('layers.vehicles'), layers.vehicles, (v) => set({ vehicles: v }))}
      {row(t('layers.stops'), layers.stops, (v) => set({ stops: v }))}
      <Text style={{ color: c.secondary, ...TYPE.note, fontWeight: '600', paddingHorizontal: SPACE.xs, paddingTop: SPACE.m, paddingBottom: SPACE.xs }}>{t('layers.lines')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs }}>
        {CATEGORIES.map((cat) => {
          const on = layers.lines.includes(cat.key)
          return (
            <Pressable
              key={cat.key}
              onPress={() => toggleLine(cat.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: SPACE.xs,
                borderRadius: RADIUS.pill,
                paddingVertical: SPACE.xs,
                paddingLeft: SPACE.xs,
                paddingRight: SPACE.m,
                backgroundColor: c.fill,
                borderWidth: 1,
                borderColor: on ? c.accent : 'transparent',
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <CategoryIcon category={cat} size={ICON.m} />
              <Text style={{ color: on ? c.accent : c.label, ...TYPE.note, fontWeight: '500' }}>{t(`category.${cat.key}`)}</Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}
