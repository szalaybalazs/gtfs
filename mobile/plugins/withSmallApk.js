// A smaller APK: ARM phones only (64-bit, and 32-bit for older ones; x86 is for emulators), native libraries compressed
// in the file (bigger once installed). For an emulator on an Intel machine: -PreactNativeArchitectures=x86_64.
const { withGradleProperties } = require('expo/config-plugins')

const PROPS = { reactNativeArchitectures: 'armeabi-v7a,arm64-v8a', 'expo.useLegacyPackaging': 'true' }

module.exports = function withSmallApk(config) {
  return withGradleProperties(config, (c) => {
    for (const [key, value] of Object.entries(PROPS)) {
      c.modResults = c.modResults.filter((p) => !(p.type === 'property' && p.key === key))
      c.modResults.push({ type: 'property', key, value })
    }
    return c
  })
}
