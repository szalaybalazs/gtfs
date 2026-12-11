/**
 * The browser side of `@gone/shared/platform`. Imported first by main.tsx (and Storybook), before any shared module runs.
 */
import { useSyncExternalStore } from 'react'
import { installPlatform, type ScheduleFiles } from '@gone/shared/platform'
import { track } from './lib/analytics'
import { wantsFresh } from './lib/freshRequest'
import { useGeolocation } from './lib/useGeolocation'

const apiUrl: string = import.meta.env.VITE_API_URL ?? '/graphql'

// ---- The offline schedule in IndexedDB ('offline-schedule'): 'files' holds content key -> ArrayBuffer, 'kv' the installed
// manifest and the rejected version

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('offline-schedule', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('files')
      req.result.createObjectStore('kv')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
let dbPromise: Promise<IDBDatabase> | null = null
const db = () => (dbPromise ??= openDb())
const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
const req = <T,>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

const scheduleFiles: ScheduleFiles = {
  keys: async () => (await req((await db()).transaction('files').objectStore('files').getAllKeys())).map(String),
  get: async (key) => {
    const b = await req((await db()).transaction('files').objectStore('files').get(key))
    return b instanceof ArrayBuffer ? b : undefined
  },
  kvGet: async (key) => await req((await db()).transaction('kv').objectStore('kv').get(key)),
  kvPut: async (key, value) => {
    const tx = (await db()).transaction('kv', 'readwrite')
    tx.objectStore('kv').put(value, key)
    await done(tx)
  },
  // One transaction: a half-written version is never used
  commit: async (put, drop, manifest) => {
    const tx = (await db()).transaction(['files', 'kv'], 'readwrite')
    const files = tx.objectStore('files')
    for (const [key, b] of put) files.put(b, key)
    for (const key of drop) files.delete(key)
    tx.objectStore('kv').put(manifest, 'manifest')
    await done(tx)
  },
  clear: async () => {
    const tx = (await db()).transaction(['files', 'kv'], 'readwrite')
    tx.objectStore('files').clear()
    tx.objectStore('kv').clear()
    await done(tx)
  },
}

const onVisibility = (callback: () => void) => {
  document.addEventListener('visibilitychange', callback)
  return () => document.removeEventListener('visibilitychange', callback)
}

installPlatform({
  storage: localStorage,
  apiUrl,
  // Same origin as the API (VITE_API_URL may point the dev build at another host)
  origin: new URL(apiUrl, location.href).origin,
  wantsFresh,
  track,
  scheduleFiles: typeof indexedDB === 'undefined' ? null : scheduleFiles,
  // The browser undoes the brotli encoding of the .br files
  fetchBytes: async (url) => {
    const res = await fetch(url)
    return { ok: res.ok, status: res.status, html: !!res.headers.get('content-type')?.startsWith('text/html'), bytes: await res.arrayBuffer() }
  },
  onForeground: (callback) =>
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') callback()
    }),
  deviceLanguage: () => navigator.language ?? '',
  onDeviceLanguageChange: (callback) => window.addEventListener('languagechange', callback),
  useGeolocation,
  useActive: () => useSyncExternalStore(onVisibility, () => document.visibilityState === 'visible'),
})
