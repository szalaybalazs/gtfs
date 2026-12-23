import type { RouteRef } from '@gone/shared/api'
import { badgeRows } from '@gone/shared/badgeRows'
import { useT } from '@gone/shared/i18n'
import { useLayoutEffect, useReducer, useRef, useState } from 'react'
import { Pressable, useWindowDimensions, View, type ViewInstance } from 'react-native'
import { Text, TEXT_MAX } from './Text'
import { ICON, SPACE, TYPE, useColors } from '../theme'
import { ChevronDownIcon, ChevronUpIcon } from './Icons'
import RouteBadge, { badgeWidth } from './RouteBadge'

const GAP = 4
/** Long names' badges (133E❄, trains) as they measured, by name and text size: once each */
const measured = new Map<string, number>()

/**
 * Badges of several lines: as many as fit on two rows, then "+8" (iOS: LineBadges, web too). Where `expands`, a tap on that
 * shows them all.
 */
export default function LineBadges({
  routes,
  expands = false,
  corner = 0,
}: {
  routes: RouteRef[]
  /** Not in a row that opens something: a tap there is the row's */
  expands?: boolean
  /** Room the last row leaves at its end (a header card's corner) */
  corner?: number
}) {
  const t = useT()
  const c = useColors()
  const { width: screen, fontScale } = useWindowDimensions()
  const box = useRef<ViewInstance>(null)
  const probes = useRef(new Map<string, ViewInstance>())
  // As wide as a card's content until it is measured
  const [width, setWidth] = useState(screen - 4 * SPACE.gutter)
  const [all, setAll] = useState(false)
  const [, again] = useReducer((n: number) => n + 1, 0)
  const keyOf = (r: RouteRef) => `${r.shortName ?? r.routeId}|${fontScale}`
  const unknown = routes.filter((r) => badgeWidth(r) == null && !measured.has(keyOf(r)))
  // Before the first frame is drawn: a layout effect can read the layout, and what it sets is drawn in the same frame
  useLayoutEffect(() => {
    const w = box.current?.getBoundingClientRect().width
    if (w) setWidth(w)
  }, [])
  useLayoutEffect(() => {
    let found = false
    for (const [key, view] of probes.current) {
      const w = view.getBoundingClientRect().width
      if (!w || measured.has(key)) continue
      measured.set(key, Math.ceil(w))
      found = true
    }
    if (found) again()
  })
  const scale = Math.min(Math.max(1, fontScale), TEXT_MAX)
  const widths = routes.map((r) => badgeWidth(r) ?? measured.get(keyOf(r)) ?? 64)
  const { rows, hidden, folds } = badgeRows(widths, { width, gap: GAP, more: (expands ? 52 : 34) * scale, last: corner, all })
  const toggle = (text: string, label: string, Glyph: typeof ChevronUpIcon) => (
    <Pressable
      onPress={() => setAll(!all)}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: all }}
      style={({ pressed }) => ({ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 2, height: 24 * scale, paddingHorizontal: SPACE.xs, opacity: pressed ? 0.5 : 1 })}
    >
      <Text numberOfLines={1} style={{ color: c.accent, ...TYPE.body, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
        {text}
      </Text>
      <Glyph size={ICON.s} color={c.accent} />
    </Pressable>
  )
  return (
    <View ref={box} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ alignSelf: 'stretch', gap: GAP }}>
      {rows.map(([from, to], i) => (
        <View key={i} style={{ flexDirection: 'row', gap: GAP }}>
          {routes.slice(from, to).map((r) => (
            <RouteBadge key={r.routeId} route={r} />
          ))}
          {hidden > 0 &&
            i === rows.length - 1 &&
            (expands ? (
              toggle(`+${hidden}`, `+${hidden}, ${t('stations.showAll')}`, ChevronDownIcon)
            ) : (
              <Text style={{ paddingHorizontal: SPACE.xs, color: c.secondary, ...TYPE.body, fontWeight: '600', fontVariant: ['tabular-nums'] }}>+{hidden}</Text>
            ))}
        </View>
      ))}
      {folds && all && toggle(t('common.showLess'), t('common.showLess'), ChevronUpIcon)}
      {/* Names whose width isn't known yet, laid out unseen */}
      {unknown.length > 0 && (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', left: 0, top: 0, width: 4000, flexDirection: 'row', opacity: 0 }}>
          {unknown.map((r) => (
            <View
              key={r.routeId}
              ref={(v) => {
                const key = keyOf(r)
                if (v) probes.current.set(key, v)
                return () => void probes.current.delete(key)
              }}
            >
              <RouteBadge route={r} />
            </View>
          ))}
        </View>
      )}
    </View>
  )
}
