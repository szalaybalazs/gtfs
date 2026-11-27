// App entry: Expo Router's, plus the home-screen widget's headless task
import 'expo-router/entry'
import { registerWidgetTaskHandler } from 'react-native-android-widget'
import { widgetTaskHandler } from './src/widget/taskHandler'

registerWidgetTaskHandler(widgetTaskHandler)
