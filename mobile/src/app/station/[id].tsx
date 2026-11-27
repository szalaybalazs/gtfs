import { useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import Header from '../../components/Header'
import { Message } from '../../components/Screen'
import { useColors } from '../../theme'

// TODO(agent stations): port from web
export default function Page() {
  const c = useColors()
  const params = useLocalSearchParams()
  return (
    <View style={{ flex: 1, backgroundColor: c.canvas }}>
      <Header title="Station" />
      <Message>{JSON.stringify(params)}</Message>
    </View>
  )
}
