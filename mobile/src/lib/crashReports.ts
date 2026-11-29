import { File, Paths } from 'expo-file-system'
import { BUILD, canUseApk, postApk } from './apk'

/** Sends what plugins/withCrashLog.js saved about earlier crashes; a report stays until the server has logged it */
export async function sendCrashReports() {
  if (!canUseApk) return
  for (const name of ['crash-java.txt', 'crash-log.txt']) {
    const file = new File(Paths.document, name)
    if (!file.exists) continue
    const { logged } = await postApk<{ logged?: boolean }>({ crash: await file.text(), build: String(BUILD) })
    if (logged) file.delete()
  }
}
