// The launch window is the page's background colour, nothing else, until the app has a splash screen of its own (TASKS.md
// T-17). Without this, prebuild leaves Expo's placeholder grid as the window background, stretched over the whole screen.
const fs = require('fs')
const path = require('path')
const { withAndroidStyles, withDangerousMod } = require('expo/config-plugins')

// theme.ts's canvas, light and dark
const COLORS = { values: '#f2f2f7', 'values-night': '#000000' }

module.exports = function withPlainLaunch(config) {
  config = withDangerousMod(config, [
    'android',
    (c) => {
      const res = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res')
      for (const [dir, color] of Object.entries(COLORS)) {
        fs.mkdirSync(path.join(res, dir), { recursive: true })
        fs.writeFileSync(path.join(res, dir, 'launch.xml'), `<resources>\n  <color name="launch_background">${color}</color>\n</resources>\n`)
      }
      return c
    },
  ])
  return withAndroidStyles(config, (c) => {
    for (const style of c.modResults.resources.style ?? []) {
      if (style.$.name !== 'Theme.App.SplashScreen') continue
      for (const item of style.item ?? []) if (item.$.name === 'android:windowBackground') item._ = '@color/launch_background'
    }
    return c
  })
}
