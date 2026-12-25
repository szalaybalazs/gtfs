import { View } from 'react-native'
import { useColors } from '../theme'
import Header from './Header'

/** The empty page a sheet over the map starts up with, until its own is made (`SheetPage`) */
export default function SheetFrame() {
  const c = useColors()
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header />
    </View>
  )
}
