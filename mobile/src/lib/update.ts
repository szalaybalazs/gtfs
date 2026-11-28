import { Directory, File, Paths } from 'expo-file-system'
import { startActivityAsync } from 'expo-intent-launcher'

/** Built in at release time (mobile/AGENTS.md): whoever has the app may download its updates, without typing anything */
const PASSWORD = process.env.EXPO_PUBLIC_APK_PASSWORD
export const canUpdate = !!PASSWORD

/** Downloads the published APK and hands it to Android's installer, which asks before replacing the app */
export async function installUpdate() {
  const res = await fetch('https://budapestgone.com/apk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `json=1&password=${encodeURIComponent(PASSWORD!)}`,
  })
  if (!res.ok) throw new Error(`apk ${res.status}`)
  const { url } = (await res.json()) as { url: string }
  const dir = new Directory(Paths.cache, 'update')
  if (dir.exists) dir.delete()
  dir.create()
  const apk = await File.downloadFileAsync(url, new File(dir, 'budapestgone.apk'))
  await startActivityAsync('android.intent.action.VIEW', {
    data: apk.contentUri,
    type: 'application/vnd.android.package-archive',
    // FLAG_GRANT_READ_URI_PERMISSION: the installer may read our file
    flags: 1,
  })
}
