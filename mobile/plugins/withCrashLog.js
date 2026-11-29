// Crash reports, always on while the app is being developed. Saved as files in the app's documents folder, sent at the
// next start (src/lib/crashReports.ts).
// - crash-java.txt: the stack of an uncaught Java / Kotlin exception, which includes fatal JavaScript errors
// - crash-log.txt: new lines of Android's crash log, read at start: native crashes (SIGSEGV in a library) only show there
const { withMainApplication } = require('expo/config-plugins')

const CODE = `
  private fun installCrashLog() {
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      try {
        java.io.File(filesDir, "crash-java.txt").writeText("\${java.util.Date()} \${thread.name}\\n\${error.stackTraceToString()}".take(12000))
      } catch (_: Throwable) {}
      previous?.uncaughtException(thread, error)
    }
    Thread {
      try {
        val prefs = getSharedPreferences("crash-log", MODE_PRIVATE)
        val seen = prefs.getString("seen", "0")!!.toDouble()
        // -v epoch: each line starts with its time in seconds, to skip what was already saved
        val lines = Runtime.getRuntime().exec(arrayOf("logcat", "-b", "crash", "-d", "-v", "epoch", "-t", "200"))
          .inputStream.bufferedReader().readLines()
        val fresh = lines.mapNotNull { line ->
          line.trim().substringBefore(' ').toDoubleOrNull()?.takeIf { it > seen }?.let { it to line }
        }
        if (fresh.isNotEmpty()) {
          java.io.File(filesDir, "crash-log.txt").writeText(fresh.joinToString("\\n") { it.second }.take(12000))
          prefs.edit().putString("seen", fresh.maxOf { it.first }.toString()).apply()
        }
        android.util.Log.i("CrashLog", "\${fresh.size} new lines")
      } catch (e: Throwable) {
        android.util.Log.w("CrashLog", e)
      }
    }.start()
  }
`

module.exports = function withCrashLog(config) {
  return withMainApplication(config, (c) => {
    let src = c.modResults.contents
    if (!src.includes('installCrashLog')) {
      if (!src.includes('    super.onCreate()\n')) throw new Error('withCrashLog: MainApplication.onCreate not found')
      src = src.replace('    super.onCreate()\n', '    super.onCreate()\n    installCrashLog()\n')
      // Inside the class: before its closing brace, the file's last
      const end = src.lastIndexOf('}')
      src = src.slice(0, end) + CODE + src.slice(end)
    }
    c.modResults.contents = src
    return c
  })
}
