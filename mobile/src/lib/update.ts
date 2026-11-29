import { Directory, File, Paths } from 'expo-file-system'
import { startActivityAsync } from 'expo-intent-launcher'
import { BUILD, postApk } from './apk'

/** The published APK's link if it is newer than this app, else null */
export async function checkUpdate() {
  const { url, build } = await postApk<{ url: string; build?: string }>({})
  return Number(build ?? 0) > BUILD ? url : null
}

/** Downloads the APK and hands it to Android's installer, which asks before replacing the app */
export async function installUpdate(url: string) {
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
