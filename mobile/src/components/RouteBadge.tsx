import { memo } from 'react'
import type { RouteSummary } from '@gone/shared/api'
import { hex } from '@gone/shared/geo'
import { hasSnow, withoutSnow } from '@gone/shared/snow'
import { View } from 'react-native'
import { Text } from './Text'
import SnowIcon from './SnowIcon'
import { useCanvasEdge } from '../theme'
import { textScale, useTextScale } from './Text'

const SIZES = { sm: 24, lg: 32 } as const

/** How wide a line's standard badge is: twice its height; null for a long name (133E❄), whose badge is as wide as its text */
export function badgeWidth(route: Pick<RouteSummary, 'shortName' | 'routeId'>) {
  const full = route.shortName ?? route.routeId
  const snow = hasSnow(full)
  return (snow ? withoutSnow(full) : full).length + (snow ? 1 : 0) >= 5 ? null : SIZES.sm * 2 * textScale()
}

/** Line badge with BKK's proportions (2s × s, 5 px radius at s = 24), as on web (web/src/components/RouteBadge.tsx) */
function RouteBadge({
  route,
  size = 'sm',
  fit = false,
  onCanvas,
}: {
  route: Pick<RouteSummary, 'shortName' | 'routeId' | 'color' | 'textColor'>
  size?: 'sm' | 'lg'
  fit?: boolean
  /** It stands on the page itself, not on a card (`useCanvasEdge`) */
  onCanvas?: boolean
}) {
  const edge = useCanvasEdge(route.color, onCanvas)
  // The badge grows with the phone's text size, and its text is sized by the badge alone: so it stays in the middle (T-72)
  const s = SIZES[size] * useTextScale()
  const full = route.shortName ?? route.routeId
  const snow = hasSnow(full)
  const label = snow ? withoutSnow(full) : full
  const color = hex(route.textColor, '#ffffff')
  const base = s * 0.58
  const long = label.length + (snow ? 1 : 0) >= 5
  const wide = fit || long
  const fontSize = wide ? base : Math.min(base, (s * 1.75) / ((label.length + (snow ? 1.5 : 0)) * 0.62))
  return (
    <View
      style={{
        backgroundColor: hex(route.color, '#000000'),
        height: s,
        width: wide ? undefined : s * 2,
        minWidth: fit ? s * 1.25 : long ? s * 2 : undefined,
        paddingHorizontal: wide ? s * 0.25 : 0,
        borderRadius: (5 * s) / 24,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        ...edge,
      }}
    >
      <Text
        numberOfLines={1}
        allowFontScaling={false}
        style={{ color, fontSize, includeFontPadding: false, textAlignVertical: 'center', fontWeight: '700', fontVariant: ['tabular-nums'], letterSpacing: label.length > 3 ? (-0.3 * s) / SIZES[size] : 0 }}
      >
        {label}
      </Text>
      {snow && <SnowIcon size={fontSize * 0.95} color={color} />}
    </View>
  )
}

export default memo(RouteBadge)
