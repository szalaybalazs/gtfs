import { storage } from './platform'
import { useCallback, useSyncExternalStore } from 'react'

/** Whether Home lists the nearby stops under the favourites (a setting, on by default). */
const KEY = 'home-nearby'
const listeners = new Set<() => void>()
const read = () => storage.getItem(KEY) !== '0'

export function useHomeNearby() {
  const shown = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    read,
    () => true,
  )
  const set = useCallback((on: boolean) => {
    try {
      storage.setItem(KEY, on ? '1' : '0')
    } catch {
      // Storage unavailable: nothing to remember
    }
    listeners.forEach((l) => l())
  }, [])
  return [shown, set] as const
}
