/**
 * The Android side of `@gone/shared/platform`. Imported first by the root layout, before any shared module runs.
 */
import './polyfills'
import { installPlatform, type ScheduleFiles } from '@gone/shared/platform'
import Storage from 'expo-sqlite/kv-store'
import { Directory, File, Paths } from 'expo-file-system'
import { AppState } from 'react-native'
// Pure-JS brotli decoder: Android's HTTP stack doesn't undo `Content-Encoding: br` the way browsers do
import { decompress } from 'brotli/decompress'
import { useGeolocation } from './lib/useGeolocation'

const ORIGIN = 'https://budapestgone.com'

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
const toArrayBuffer = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer

const scheduleFiles: ScheduleFiles = {
  keys: async () => {
    ensure(dir)
    return dir.list().flatMap((f) => (f instanceof File ? [keyOf(f.name)] : []))
  },
  get: async (key) => {
    const f = fileOf(key)
    return f.exists ? toArrayBuffer(await f.bytes()) : undefined
  },
  kvGet: async <T,>(key: string) => {
    const f = new File(kvDir, `${key}.json`)
    return f.exists ? (JSON.parse(await f.text()) as T) : undefined
  },
  kvPut: async (key, value) => {
    ensure(kvDir)
    const f = new File(kvDir, `${key}.json`)
    if (!f.exists) f.create()
    f.write(JSON.stringify(value))
  },
  // No transactions on the file system: the files first, the manifest last (it is what makes a version count)
  commit: async (put, drop, manifest) => {
    ensure(dir)
    for (const [key, b] of put) {
      const f = fileOf(key)
      if (!f.exists) f.create()
      f.write(new Uint8Array(b))
    }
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

installPlatform({
  storage: {
    getItem: (key) => Storage.getItemSync(key),
    setItem: (key, value) => Storage.setItemSync(key, value),
    removeItem: (key) => void Storage.removeItemSync(key),
  },
  apiUrl: `${ORIGIN}/graphql`,
  origin: ORIGIN,
  wantsFresh: () => Date.now() < freshUntil,
  track: () => {},
  scheduleFiles,
  fetchBytes: async (url) => {
    const res = await fetch(url)
    let bytes = await res.arrayBuffer()
    if (res.headers.get('content-encoding') === 'br') {
      try {
        bytes = toArrayBuffer(decompress(new Uint8Array(bytes)))
      } catch {
        // Already decoded after all: keep the bytes as they came
      }
    }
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
})
