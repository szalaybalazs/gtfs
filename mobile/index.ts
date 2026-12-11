// App entry: Expo Router's, plus the home-screen widget's headless task
import 'expo-router/entry'
import { registerWidgetConfigurationScreen, registerWidgetTaskHandler } from 'react-native-android-widget'
import { WidgetConfigScreen } from './src/widget/ConfigScreen'
import { widgetTaskHandler } from './src/widget/taskHandler'

registerWidgetTaskHandler(widgetTaskHandler)
// Shown when a widget is added, and from its long-press menu: which favourites it shows
registerWidgetConfigurationScreen(WidgetConfigScreen)
