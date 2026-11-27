import Svg, { Path } from 'react-native-svg'
import type { StyleProp, ViewStyle } from 'react-native'

/**
 * The realtime mark: a dot and two arcs (a feed icon), the same drawing as web's LiveIcon (web/src/components/Icons.tsx).
 * Sizes follow web: 14 on the time line, 12 in the countdown gutter, 10 in favourites and the line board, 8 when small.
 */
export default function LiveIcon({ size = 14, color, style, label }: { size?: number; color: string; style?: StyleProp<ViewStyle>; label?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={style} accessibilityLabel={label}>
      <Path d="M5 19h.01M5 13a6 6 0 0 1 6 6M5 7a12 12 0 0 1 12 12" />
    </Svg>
  )
}
