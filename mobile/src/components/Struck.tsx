import { View } from 'react-native'
import { TYPE } from '../theme'
import { Text, useTextScale } from './Text'

/**
 * A time that no longer holds, crossed out. The line is ours: the text's own is thinner than a pixel on a phone like the
 * Redmi 9A, and shows or not depending on where the row lands. Placed by the text's height, not at 50 %: in a row aligned by
 * its baseline that was half of the row.
 */
export default function Struck({ text, color }: { text: string; color: string }) {
  const middle = (TYPE.note.lineHeight * useTextScale()) / 2
  return (
    <View>
      <Text style={{ color, ...TYPE.note, fontVariant: ['tabular-nums'] }}>{text}</Text>
      <View style={{ position: 'absolute', left: -1, right: -1, top: middle, height: 1, backgroundColor: color }} />
    </View>
  )
}
