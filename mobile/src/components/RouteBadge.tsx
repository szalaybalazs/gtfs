import type { RouteSummary } from '@gone/shared/api'
import { hex } from '@gone/shared/geo'
import { hasSnow, withoutSnow } from '@gone/shared/snow'
import { Text, View } from 'react-native'

const SIZES = { sm: 24, lg: 32 } as const

/** Line badge with BKK's proportions (2s × s, 5 px radius at s = 24), as on web (web/src/components/RouteBadge.tsx) */
export default function RouteBadge({
  route,
  size = 'sm',
  fit = false,
}: {
  route: Pick<RouteSummary, 'shortName' | 'routeId' | 'color' | 'textColor'>
  size?: 'sm' | 'lg'
  fit?: boolean
}) {
  const s = SIZES[size]
  const full = route.shortName ?? route.routeId
  const snow = hasSnow(full)
  const label = snow ? `${withoutSnow(full)}❄` : full
  const base = s * 0.58
  const long = label.length >= 5
  const wide = fit || long
  const fontSize = wide ? base : Math.min(base, (s * 1.75) / (label.length * 0.62))
  return (
    <View
      style={{
        backgroundColor: hex(route.color, '#000000'),
        height: s,
        width: wide ? undefined : s * 2,
        minWidth: fit ? s * 1.25 : long ? s * 2 : undefined,
        paddingHorizontal: wide ? s * 0.25 : 0,
        borderRadius: (5 * s) / 24,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        numberOfLines={1}
        style={{ color: hex(route.textColor, '#ffffff'), fontSize, fontWeight: '700', fontVariant: ['tabular-nums'], letterSpacing: label.length > 3 ? -0.3 : 0 }}
      >
        {label}
      </Text>
    </View>
  )
}
