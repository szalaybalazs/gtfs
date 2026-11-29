import type { RouteRef } from '@gone/shared/api'
import { CATEGORIES, categoryOf, replacesCategory } from '@gone/shared/categories'
import { hex } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useColors } from '../theme'
import CategoryIcon from './CategoryIcon'

export type CategoryKey = (typeof CATEGORIES)[number]['key']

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
  const groupOf = (r: RouteRef) => replacesCategory(r) ?? categoryOf(r).key
  const colors = useMemo(() => {
    const counts = new Map<string, Map<string, number>>()
    for (const r of routes) {
      if (!r.color || replacesCategory(r)) continue
      const key = categoryOf(r).key
      const m = counts.get(key) ?? new Map<string, number>()
      m.set(r.color, (m.get(r.color) ?? 0) + 1)
      counts.set(key, m)
    }
    const out = new Map<string, string>()
    for (const [k, m] of counts) {
      const [color, n] = [...m].sort((a, b) => b[1] - a[1])[0]
      const total = [...m.values()].reduce((a, b) => a + b, 0)
      if (n / total > 0.6) out.set(k, hex(color, '#000000'))
    }
    return out
  }, [routes])
  const colorOf = (key: string) => colors.get(key) ?? CATEGORIES.find((x) => x.key === key)!.color
  // Metro lines each have their own colour: picked, the chip runs through all of them (BKK's yellow, red, blue, green)
  const metroColors = useMemo(() => {
    const cs = [...new Set(routes.filter((r) => r.type === 'SUBWAY' && !replacesCategory(r) && r.color).sort((a, b) => (a.shortName ?? '').localeCompare(b.shortName ?? '')).map((r) => hex(r.color, '#000000')))]
    return cs.length > 1 ? cs : null
  }, [routes])
  const types = CATEGORIES.filter((x) => x.key === keep || routes.some((r) => groupOf(r) === x.key))
  const chip = (on: boolean, bg: string) => ({ flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, borderRadius: 999, paddingVertical: 5, backgroundColor: on ? bg : c.fill })

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <Pressable onPress={() => onChange(null)} style={[chip(!value, c.accent), { paddingHorizontal: 12 }]} accessibilityRole="button" accessibilityState={{ selected: !value }}>
        <Text style={{ color: !value ? '#ffffff' : c.label, fontSize: 14, fontWeight: '500' }}>{t('routes.all')}</Text>
      </Pressable>
      {types.map((x) => {
        const on = value === x.key
        const stripes = x.key === 'metro' ? metroColors : null
        const bg = stripes ? '#000000' : colorOf(x.key)
        const fg = on ? (stripes ? '#ffffff' : onColor(bg)) : c.label
        return (
          <Pressable
            key={x.key}
            onPress={() => onChange(x.key)}
            style={[chip(on, bg), { paddingLeft: 6, paddingRight: 12, overflow: 'hidden' }]}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
          >
            {on && stripes && <Gradient colors={stripes} />}
            <CategoryIcon category={x} size={18} color={on ? fg : undefined} />
            <Text style={{ color: fg, fontSize: 14, fontWeight: '500' }}>{t(`category.${x.key}`)}</Text>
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

/** Black or white text, whichever reads better on this background colour. */
export function onColor(bg: string) {
  const h = bg.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.6 ? '#000000' : '#ffffff'
}
