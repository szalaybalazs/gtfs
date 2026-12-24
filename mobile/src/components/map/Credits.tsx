import { useEffect, useState } from 'react'
import { Linking, View } from 'react-native'
import { RADIUS, SPACE, TYPE, useColors } from '../../theme'
import { Text } from '../Text'

/** Shown on the first map since the app was opened; the map's own ⓘ has them from then on */
let shown = false
const FOR_MS = 5_000

/** Who made the map, beside its ⓘ for the first seconds, as OpenStreetMap's guidelines ask (web: `credits` in glmap.ts) */
export default function Credits({ bottom, top }: { bottom?: number; top?: number }) {
  const c = useColors()
  const [on, setOn] = useState(!shown)
  useEffect(() => {
    if (!on) return
    shown = true
    const timer = setTimeout(() => setOn(false), FOR_MS)
    return () => clearTimeout(timer)
  }, [on])
  if (!on) return null
  const link = (text: string, url: string) => (
    <Text onPress={() => void Linking.openURL(url)} accessibilityRole="link" style={{ textDecorationLine: 'underline', color: c.label, ...TYPE.tag }}>
      {text}
    </Text>
  )
  return (
    <View style={{ position: 'absolute', left: 40, bottom, top, borderRadius: RADIUS.small, backgroundColor: c.surface, paddingHorizontal: SPACE.s, paddingVertical: SPACE.xs }}>
      <Text style={{ color: c.label, ...TYPE.tag }}>
        {link('© OpenMapTiles', 'https://www.openmaptiles.org/')} {link('© OpenStreetMap', 'https://www.openstreetmap.org/copyright')}
      </Text>
    </View>
  )
}
