import type { RouteRef } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { categoryChips, onColor, type CategoryKey } from '@gone/shared/routesList'
import { useMemo } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Text } from './Text'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import CategoryIcon from './CategoryIcon'

export type { CategoryKey }

/**
 * "All · Metro · Tram · …" filter chips (web's CategoryChips). The selected type takes its lines' own badge colour when most
 * of its lines share one (the bright BKK yellow for trams), else its pictogram colour. Wraps rather than scrolls sideways.
 */
export default function CategoryChips({
  routes,
  value,
  onChange,
  keep,
}: {
  routes: RouteRef[]
  value: CategoryKey | null
  onChange: (key: CategoryKey | null) => void
  /** Always offer this type (e.g. the selected one even if empty) */
  keep?: CategoryKey | null
}) {
  const t = useT()
  const c = useColors()
  // Which types to offer and each one's colour: shared routesList.ts
  const chips = useMemo(() => categoryChips(routes, keep), [routes, keep])
  const chip = (on: boolean, bg: string) => ({ flexDirection: 'row' as const, alignItems: 'center' as const, gap: SPACE.xs, borderRadius: RADIUS.pill, paddingVertical: SPACE.xs, backgroundColor: on ? bg : c.fill })

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.s }}>
      <Pressable onPress={() => onChange(null)} style={[chip(!value, c.accent), { paddingHorizontal: SPACE.m }]} accessibilityRole="button" accessibilityState={{ selected: !value }}>
        <Text style={{ color: !value ? '#ffffff' : c.label, ...TYPE.body, fontWeight: '500' }}>{t('routes.all')}</Text>
      </Pressable>
      {chips.map(({ category: x, color, stripes }) => {
        // The black ones, like their icons: in the text's colour, or the dark theme's page would swallow them
        const bg = color === '#000000' ? c.label : color
        const on = value === x.key
        const fg = on ? (stripes ? '#ffffff' : onColor(bg)) : c.label
        return (
          <Pressable
            key={x.key}
            onPress={() => onChange(x.key)}
            style={[chip(on, bg), { paddingLeft: SPACE.xs, paddingRight: SPACE.m, overflow: 'hidden' }]}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
          >
            {on && stripes && <Gradient colors={stripes} />}
            <CategoryIcon category={x} size={ICON.s} color={on ? fg : undefined} />
            <Text style={{ color: fg, ...TYPE.body, fontWeight: '500' }}>{t(`category.${x.key}`)}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

/** Web's left-to-right gradient through the colours, drawn with react-native-svg (already in the app) */
function Gradient({ colors }: { colors: string[] }) {
  return (
    // The Svg sits in a View of the chip's size: its own percentages would leave out the chip's padding
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="metro" x1="0" y1="0" x2="1" y2="0">
            {colors.map((color, i) => (
              <Stop key={color} offset={i / (colors.length - 1)} stopColor={color} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#metro)" />
      </Svg>
    </View>
  )
}
