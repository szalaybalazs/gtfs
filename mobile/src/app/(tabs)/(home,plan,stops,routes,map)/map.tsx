import { View } from 'react-native'
import TransitMap from '../../../components/TransitMap'

/** The Map tab (web's MapPage): the transit map edge to edge, no header */
export default function MapScreen() {
  return (
    <View style={{ flex: 1 }}>
      <TransitMap />
    </View>
  )
}
