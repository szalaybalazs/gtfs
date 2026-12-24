import { useState } from 'react'
import { Linking, Pressable, View } from 'react-native'
import { RADIUS, SPACE, TYPE, useColors } from '../../theme'
import { Text } from '../Text'

const LINKS = [
  ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
  ['© OpenMapTiles', 'https://www.openmaptiles.org/'],
  ['OpenFreeMap', 'https://openfreemap.org'],
] as const

/**
 * Who made the map: always there, as small words on it (Apple Maps' "Legal"; owner, 2026-12-24); a tap shows the links. The first two ask
 * to be named in sight. `still`: a preview in a page, whose map opens large. Web: `credits` in glmap.ts.
 */
export default function Credits({ bottom, top, still }: { bottom?: number; top?: number; still?: boolean }) {
  const c = useColors()
  const [open, setOpen] = useState(false)
  const words = (
    <Text style={{ fontSize: 10, lineHeight: 14, color: c.label, opacity: 0.62, textShadowColor: c.surface, textShadowRadius: 3 }}>© OpenStreetMap · OpenMapTiles</Text>
  )
  if (still) return <View pointerEvents="none" style={{ position: 'absolute', left: SPACE.s, bottom: SPACE.xs }}>{words}</View>
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: SPACE.s, bottom, top, flexDirection: top == null ? 'column' : 'column-reverse', alignItems: 'flex-start' }}>
      {open && (
        <View style={{ borderRadius: RADIUS.control, backgroundColor: c.surface, elevation: 6, overflow: 'hidden' }}>
          {LINKS.map(([text, url], i) => (
            <Pressable key={url} onPress={() => (setOpen(false), void Linking.openURL(url))} android_ripple={{ color: c.fill }} accessibilityRole="link" style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: SPACE.gutter, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.separator }}>
              <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '500' }}>{text}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <Pressable onPress={() => setOpen(!open)} hitSlop={{ top: 10, bottom: 6, left: 8, right: 12 }} accessibilityRole="button" accessibilityState={{ expanded: open }} style={{ paddingVertical: SPACE.xs }}>
        {words}
      </Pressable>
    </View>
  )
}
