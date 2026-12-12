/**
 * The Android side of `@gone/shared/platform`. Imported first by the root layout, before any shared module runs.
 */
import './polyfills'
import { installPlatform, type ScheduleFiles } from '@gone/shared/platform'
import Storage from 'expo-sqlite/kv-store'
import { Directory, File, Paths } from 'expo-file-system'
import { useIsFocused } from 'expo-router'
import { AppState } from 'react-native'
import { useGeolocation } from './lib/useGeolocation'

const ORIGIN = 'https://budapestgone.com'
// Development only (under Metro, never in a release build): local servers, e.g. EXPO_PUBLIC_API_URL=http://127.0.0.1:4010
// EXPO_PUBLIC_ORIGIN=http://127.0.0.1:4002 with `adb reverse` for both ports
const API_URL = (__DEV__ && process.env.EXPO_PUBLIC_API_URL) || `${ORIGIN}/graphql`
const FILES_ORIGIN = (__DEV__ && process.env.EXPO_PUBLIC_ORIGIN) || ORIGIN

// ---- Pull to refresh: requests in the next few seconds ask for fresh realtime data (fresh=1), as on iOS

const FRESH_FOR_MS = 5_000
let freshUntil = 0
export const markFresh = () => (freshUntil = Date.now() + FRESH_FOR_MS)

// ---- The offline schedule as files: Documents/schedule/<content key with / as _>, kv/<key>.json for the manifest etc.

const dir = new Directory(Paths.document, 'schedule')
const kvDir = new Directory(Paths.document, 'schedule-kv')
const fileOf = (key: string) => new File(dir, key.replace(/\//g, '_'))
const keyOf = (name: string) => name.replace(/_/g, '/')
const ensure = (d: Directory) => {
  if (!d.exists) d.create({ intermediates: true })
}
// The bytes as their own buffer, copied only when they are part of a larger one
const toArrayBuffer = (u: Uint8Array) =>
  (u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? u.buffer : u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)) as ArrayBuffer

/** What a file is called while it is being written (no content key ends like this) */
const TMP = '.tmp'
/**
 * A file is written aside in its own folder, then moved to its name (a rename), so its name never holds half a file:
 * dying on the way leaves what was there, or the one written aside. Expo's move with `overwrite` removes the old file
 * first and renames after (expo-file-system 58, CopyMoveStrategy.kt; its docs promise nothing), so for an instant the name
 * can be missing: a missing file is downloaded again, a broken one would have stayed until its next version.
 * `write` is asynchronous: it has to be awaited before the move.
 */
const writeWhole = async (f: File, content: string | Uint8Array) => {
  const tmp = new File(f.parentDirectory, f.name + TMP)
  tmp.create({ overwrite: true })
  await tmp.write(content)
  await tmp.move(f, { overwrite: true })
}

const scheduleFiles: ScheduleFiles = {
  keys: async () => {
    ensure(dir)
    return dir.list().flatMap((f) => (f instanceof File && !f.name.endsWith(TMP) ? [keyOf(f.name)] : []))
  },
  get: async (key) => {
    const f = fileOf(key)
    return f.exists ? toArrayBuffer(await f.bytes()) : undefined
  },
  kvGet: async <T,>(key: string) => {
    const f = new File(kvDir, `${key}.json`)
    if (f.exists) return JSON.parse(await f.text()) as T
    // Died between the two steps of the move (see writeWhole): the one written aside is the value. One cut short in
    // writing doesn't parse (the values are objects), and counts as none.
    const tmp = new File(kvDir, `${key}.json${TMP}`)
    try {
      return tmp.exists ? (JSON.parse(await tmp.text()) as T) : undefined
    } catch {
      return undefined
    }
  },
  kvPut: async (key, value) => {
    ensure(kvDir)
    await writeWhole(new File(kvDir, `${key}.json`), JSON.stringify(value))
  },
  // No transactions on the file system: the files first, the manifest last (it is what makes a version count)
  commit: async (put, drop, manifest) => {
    ensure(dir)
    // What an earlier write left behind when the app died in it
    for (const f of dir.list()) if (f instanceof File && f.name.endsWith(TMP)) f.delete()
    for (const [key, b] of put) await writeWhole(fileOf(key), new Uint8Array(b))
    await scheduleFiles.kvPut('manifest', manifest)
    for (const key of drop) {
      const f = fileOf(key)
      if (f.exists) f.delete()
    }
  },
  clear: async () => {
    if (dir.exists) dir.delete()
    if (kvDir.exists) kvDir.delete()
  },
}

const cache = new Map<string, string | null>()

installPlatform({
  storage: {
    // Read once, then from memory: settings are read on every render of every row
    getItem: (key) => {
      let v = cache.get(key)
      if (v === undefined) cache.set(key, (v = Storage.getItemSync(key)))
      return v
    },
    setItem: (key, value) => {
      Storage.setItemSync(key, value)
      cache.set(key, value)
    },
    removeItem: (key) => {
      Storage.removeItemSync(key)
      cache.set(key, null)
    },
  },
  apiUrl: API_URL,
  origin: FILES_ORIGIN,
  wantsFresh: () => Date.now() < freshUntil,
  track: () => {},
  scheduleFiles,
  fetchBytes: async (url) => {
    const res = await fetch(url)
    // The files are brotli-encoded; Expo's fetch decodes that natively
    const bytes = await res.arrayBuffer()
    return { ok: res.ok, status: res.status, html: !!res.headers.get('content-type')?.startsWith('text/html'), bytes }
  },
  onForeground: (callback) =>
    AppState.addEventListener('change', (state) => {
      if (state === 'active') callback()
    }),
  deviceLanguage: () => Intl.DateTimeFormat().resolvedOptions().locale ?? 'en',
  // Android restarts the app's activity when the system language changes
  onDeviceLanguageChange: () => {},
  useGeolocation,
  useActive: useIsFocused,
})
