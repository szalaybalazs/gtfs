import type { ImageStyle, StyleProp } from 'react-native'
import { Picture } from './Icons'

/**
 * The realtime mark: a dot and two arcs (a feed icon), the same drawing as web's LiveIcon (web/src/components/Icons.tsx).
 * A picture, one view (`Picture`). Sizes follow web: 14 on the time line, 12 in the countdown gutter, 10 in favourites and the line board, 8 when small.
 */
export default function LiveIcon({ size = 12, color, style, label }: { size?: 8 | 10 | 12; color: string; style?: StyleProp<ImageStyle>; label?: string }) {
  return <Picture name={`live${size}`} size={size} color={color} style={style} label={label} />
}
