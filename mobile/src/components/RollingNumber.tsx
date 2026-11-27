import { Text, type TextStyle } from 'react-native'

// TODO(agent lines): Reanimated rolling digits (web RollingNumber, iOS .contentTransition(.numericText())). Stub API.
/** A number whose digits roll when they change; respects the "Animate numbers" setting and reduced motion */
export default function RollingNumber({ value, style }: { value: string; style?: TextStyle }) {
  return <Text style={style}>{value}</Text>
}
