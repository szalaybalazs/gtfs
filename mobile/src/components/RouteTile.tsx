import { ALERT_DOT } from '@gone/shared/alerts'
import { getLocale, translate } from '@gone/shared/i18n'
import type { RouteSummary } from '@gone/shared/api'
import { hex } from '@gone/shared/geo'
import { hasSnow, withoutSnow } from '@gone/shared/snow'
import * as Haptics from 'expo-haptics'
import { Pressable, View } from 'react-native'
import { memo } from 'react'
import { Text, textScale } from './Text'
import { ICON, RADIUS, SPACE, TYPE, useCanvasEdge, useColors } from '../theme'
import SnowIcon from './SnowIcon'
import { openPage } from '../lib/openPage'

type TileRoute = Pick<RouteSummary, 'routeId' | 'shortName' | 'color' | 'textColor'> & Partial<Pick<RouteSummary, 'desc' | 'longName'>>

const LONG_PRESS_MS = 450

/**
 * Big coloured line button with BKK badge proportions (2:1, 5/24 radius), as web's RouteTile. With `onSelect`: a long-press
 * selects the line; while `selecting`, a tap toggles it instead of opening it.
 */
function RouteTile({
  route,
  width,
  selected,
  selecting,
  onSelect,
  onCanvas,
  changed,
}: {
  route: TileRoute
  width: number
  selected?: boolean
  selecting?: boolean
  /** Steady between draws: the tiles are only drawn again when their own state changes */
  onSelect?: (route: RouteSummary) => void
  /** It stands on the page itself, not on a card (`useCanvasEdge`) */
  onCanvas?: boolean
  /** Marked with a dot: a service change on the line */
  changed?: boolean
}) {
  const edge = useCanvasEdge(route.color, onCanvas)
  const c = useColors()
  const height = width / 2
  // The badge's corners at any size: 5/24 of the height
  const radius = (height * 5) / 24
  const label = route.shortName ?? route.routeId
  const snow = hasSnow(label)
  const color = hex(route.textColor, '#ffffff')
  // As large as the tile and the name allow, worked out here: letting Android try sizes (adjustsFontSizeToFit) for each of 800 tiles is slow
  const name = snow ? withoutSnow(label) : label
  const scale = textScale()
  const fontSize = Math.min(TYPE.section.fontSize, (height * 0.62) / scale, (width - 2 * SPACE.xs - (snow ? ICON.s : 0)) / (name.length * 0.62 * scale))
  return (
    <View style={{ width, height }}>
      {/* Selected: an accent ring with a gap around the tile (web's ring-offset), drawn outside it so nothing moves */}
      {selected && <View pointerEvents="none" style={{ position: 'absolute', top: -5, left: -5, right: -5, bottom: -5, borderRadius: radius + 5, borderWidth: 3, borderColor: c.accent }} />}
      <Pressable
        onPress={() => (selecting && onSelect ? onSelect(route as RouteSummary) : openPage(`/route/${encodeURIComponent(route.routeId)}`))}
        onLongPress={
          onSelect
            ? () => {
                void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press).catch(() => {})
                onSelect(route as RouteSummary)
              }
            : undefined
        }
        delayLongPress={LONG_PRESS_MS}
        accessibilityRole="button"
        accessibilityLabel={`${route.desc ?? route.longName ?? label}${changed ? `, ${translate(getLocale(), 'alerts.title')}` : ''}`}
        accessibilityState={selecting ? { selected: !!selected } : undefined}
        style={({ pressed }) => ({
          flex: 1,
          borderRadius: radius,
          backgroundColor: hex(route.color, '#000000'),
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: SPACE.xs,
          ...edge,
          opacity: pressed ? 0.7 : selecting && !selected ? 0.6 : 1,
        })}
      >
        <Text numberOfLines={1} style={{ flexShrink: 1, color, ...TYPE.section, fontSize, lineHeight: fontSize * 1.3 }}>
          {name}
        </Text>
        {snow && <SnowIcon size={ICON.s} color={color} />}
      </Pressable>
      {/* With an edge in the card's colour: most trams are as yellow */}
      {changed && <View pointerEvents="none" style={{ position: 'absolute', top: -5, right: -5, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: c.surface, backgroundColor: ALERT_DOT }} />}
      {selected && (
        <View
          style={{
            position: 'absolute',
            top: -9,
            right: -9,
            width: 20,
            height: 20,
            borderRadius: RADIUS.control,
            backgroundColor: c.accent,
            borderWidth: 2,
            borderColor: c.canvas,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: '#ffffff', ...TYPE.tag, fontWeight: '700' }}>✓</Text>
        </View>
      )}
    </View>
  )
}

export default memo(RouteTile)
