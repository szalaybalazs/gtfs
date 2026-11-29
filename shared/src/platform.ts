/**
 * What the shared code needs from the app it runs in (web or mobile). Each app calls `installPlatform` before anything else
 * runs: on web from `src/platform.ts`, the first import of `main.tsx`.
 */

/** Synchronous key-value storage, localStorage's shape */
export type KeyValue = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** Where the offline schedule's files live (IndexedDB on web, the file system on mobile) */
export type ScheduleFiles = {
  /** Content keys of the files held */
  keys(): Promise<string[]>
  get(key: string): Promise<ArrayBuffer | undefined>
  kvGet<T>(key: string): Promise<T | undefined>
  kvPut(key: string, value: unknown): Promise<void>
  /** Write `put`, drop `drop`, then record the manifest: as one step where the platform can, the manifest last otherwise */
  commit(put: Map<string, ArrayBuffer>, drop: string[], manifest: unknown): Promise<void>
  clear(): Promise<void>
}

export type Coords = { lat: number; lon: number }
export type GeoFailure = { code: 'unsupported' | 'denied' | 'timeout' | 'unavailable'; detail?: string }
export type GeoState = {
  coords: Coords | null
  loading: boolean
  /** Why there is no position, in the current language */
  error: string | null
  denied: boolean
  /** Ask for the position now (after a failure, or when not automatic) */
  request: () => void
}

export type Platform = {
  storage: KeyValue
  /** GraphQL endpoint, absolute or relative to the page */
  apiUrl: string
  /** Origin of `/schedule` and `/realtime` */
  origin: string
  /** Whether a request of this kind should ask for fresh realtime data (`fresh=1`): just after a reload or pull to refresh */
  wantsFresh(kind: 'graphql' | 'realtime'): boolean
  track(event: string, meta?: Record<string, unknown>): void
  scheduleFiles: ScheduleFiles | null
  /** Bytes of a schedule file, with any brotli encoding undone */
  fetchBytes(url: string): Promise<{ ok: boolean; status: number; html: boolean; bytes: ArrayBuffer }>
  /** Calls back each time the app comes to the foreground */
  onForeground(callback: () => void): void
  /** The device language, e.g. "hu-HU" */
  deviceLanguage(): string
  /** Calls back when the device language changes */
  onDeviceLanguageChange(callback: () => void): void
  /** Position hook (one-shot lookup; `auto` asks on mount) */
  useGeolocation(auto?: boolean): GeoState
  /** Hook: false while the calling page is covered or its tab is hidden (absent: always true) */
  useActive?(): boolean
}

let current: Platform | null = null

/** Whether the calling component's page is in front; clocks and polling pause while it isn't */
export const useActive = () => current?.useActive?.() ?? true

export function installPlatform(p: Platform) {
  current = p
}

export function platform(): Platform {
  if (!current) throw new Error('installPlatform() was not called')
  return current
}

/** localStorage-shaped access to the platform's storage; failures read as "not set" */
export const storage: KeyValue = {
  getItem: (key) => {
    try {
      return platform().storage.getItem(key)
    } catch {
      return null
    }
  },
  setItem: (key, value) => platform().storage.setItem(key, value),
  removeItem: (key) => platform().storage.removeItem(key),
}

export const track = (event: string, meta?: Record<string, unknown>) => current?.track(event, meta)
