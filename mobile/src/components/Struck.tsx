import { View } from 'react-native'
import { TYPE } from '../theme'
import { Text } from './Text'

/**
 * A time that no longer holds, crossed out. The line is ours: the text's own is thinner than a pixel on a phone like the
 * Redmi 9A, and shows or not depending on where the row lands.
 */
export default function Struck({ text, color }: { text: string; color: string }) {
  return (
    <View>
      <Text style={{ color, ...TYPE.note, fontVariant: ['tabular-nums'] }}>{text}</Text>
      <View style={{ position: 'absolute', left: -1, right: -1, top: '50%', height: 1, backgroundColor: color }} />
    </View>
  )
}
