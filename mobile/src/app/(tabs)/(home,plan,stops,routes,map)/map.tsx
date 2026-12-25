import { View } from 'react-native'
import TransitMap from '../../../components/TransitMap'
import { InSight } from '../../../lib/useActive'

/** The Map tab (web's MapPage): the transit map edge to edge, no header */
export default function MapScreen() {
  return (
    <View style={{ flex: 1 }}>
      <InSight>
        <TransitMap />
      </InSight>
    </View>
  )
}
