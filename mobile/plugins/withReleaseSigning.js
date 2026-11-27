// Signs release builds with the owner's key, kept outside the repo: ~/.budapestgone/keystore.properties (storeFile,
// storePassword, keyAlias, keyPassword), or the file named by BUDAPESTGONE_KEYSTORE. Without the file, release builds fall
// back to the debug key (as the template does), so a fresh checkout still builds.
// Every update must be signed with the same key: back up ~/.budapestgone.
const { withAppBuildGradle } = require('expo/config-plugins')

const RELEASE_CONFIG = `
        release {
            def propsFile = file(System.getenv('BUDAPESTGONE_KEYSTORE') ?: "\${System.getProperty('user.home')}/.budapestgone/keystore.properties")
            if (propsFile.exists()) {
                def props = new Properties()
                propsFile.withInputStream { props.load(it) }
                storeFile file(props['storeFile'])
                storePassword props['storePassword']
                keyAlias props['keyAlias']
                keyPassword props['keyPassword']
            }
        }`

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (c) => {
    let src = c.modResults.contents
    if (!src.includes('.budapestgone/keystore.properties')) {
      src = src.replace(/signingConfigs \{\n/, (m) => m + RELEASE_CONFIG.slice(1) + '\n')
      src = src.replace(
        /(release \{\n(?:\s*\/\/.*\n)*\s*)signingConfig signingConfigs\.debug/,
        "$1signingConfig signingConfigs.release.storeFile != null ? signingConfigs.release : signingConfigs.debug",
      )
    }
    c.modResults.contents = src
    return c
  })
}
