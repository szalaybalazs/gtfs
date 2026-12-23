import type { RouteSummary } from '@gone/shared/api'
import { hex, nearBlack } from '@gone/shared/geo'
import { hasSnow, withoutSnow } from '@gone/shared/snow'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { Text } from './Text'
import { useColors } from '../theme'
import SnowIcon from './SnowIcon'

type TileRoute = Pick<RouteSummary, 'routeId' | 'shortName' | 'color' | 'textColor'> & Partial<Pick<RouteSummary, 'desc' | 'longName'>>

const LONG_PRESS_MS = 450

/**
 * Big coloured line button with BKK badge proportions (2:1, 5/24 radius), as web's RouteTile. With `onSelect`: a long-press
 * selects the line; while `selecting`, a tap toggles it instead of opening it.
 */
export default function RouteTile({
  route,
  width,
  selected,
  selecting,
  onSelect,
}: {
  route: TileRoute
  width: number
  selected?: boolean
  selecting?: boolean
  onSelect?: () => void
}) {
  const c = useColors()
  const height = width / 2
  // The badge's corners at any size: 5/24 of the height
  const radius = (height * 5) / 24
  const label = route.shortName ?? route.routeId
  const snow = hasSnow(label)
  const color = hex(route.textColor, '#ffffff')
  return (
    <View style={{ width, height }}>
      {/* Selected: an accent ring with a gap around the tile (web's ring-offset), drawn outside it so nothing moves */}
      {selected && <View pointerEvents="none" style={{ position: 'absolute', top: -5, left: -5, right: -5, bottom: -5, borderRadius: radius + 5, borderWidth: 3, borderColor: c.accent }} />}
      <Pressable
        onPress={() => (selecting && onSelect ? onSelect() : router.push(`/route/${encodeURIComponent(route.routeId)}`))}
        onLongPress={
          onSelect
            ? () => {
                void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press).catch(() => {})
                onSelect()
              }
            : undefined
        }
        delayLongPress={LONG_PRESS_MS}
        accessibilityRole="button"
        accessibilityLabel={route.desc ?? route.longName ?? label}
        accessibilityState={selecting ? { selected: !!selected } : undefined}
        style={({ pressed }) => ({
          flex: 1,
          borderRadius: radius,
          backgroundColor: hex(route.color, '#000000'),
          borderWidth: nearBlack(hex(route.color, '#000000')) ? 1 : 0,
          borderColor: c.lineEdge,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 4,
          opacity: pressed ? 0.7 : selecting && !selected ? 0.6 : 1,
        })}
      >
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ flexShrink: 1, color, fontSize: 18, fontWeight: '700' }}>
          {snow ? withoutSnow(label) : label}
        </Text>
        {snow && <SnowIcon size={17} color={color} />}
      </Pressable>
      {selected && (
        <View
          style={{
            position: 'absolute',
            top: -9,
            right: -9,
            width: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: c.accent,
            borderWidth: 2,
            borderColor: c.canvas,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: '#ffffff', fontSize: 10, fontWeight: '700' }}>✓</Text>
        </View>
      )}
    </View>
  )
}
