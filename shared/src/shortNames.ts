import { storage } from './platform'
import { useCallback, useSyncExternalStore } from 'react'

/** Whether sentences leave off a landmark added to a stop's name (T-87) (a setting, on by default). */
const KEY = 'short-names'
const listeners = new Set<() => void>()
export const shortNames = () => storage.getItem(KEY) !== '0'

export function useShortNames() {
  const shown = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    shortNames,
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
