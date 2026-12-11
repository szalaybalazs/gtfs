import { storage } from './platform'
import { useCallback, useSyncExternalStore } from 'react'

/** Nearby lists the platforms this close, in metres, unless you are pointing */
export const NEAR = 500
/** The length of the compass cone, in metres (only for pointing) */
export const RANGES = [100, 200, 300, 500, 750, 1000] as const
export type Range = (typeof RANGES)[number]

export const WIDTHS = ['narrow', 'normal', 'wide'] as const
export type Width = (typeof WIDTHS)[number]
/** The compass cone's full angle, in degrees */
export const ANGLES: Record<Width, number> = { narrow: 45, normal: 70, wide: 100 }

const listeners = new Set<() => void>()

function useStored<T extends string | number>(key: string, values: readonly T[], fallback: T) {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => {
      try {
        const stored = storage.getItem(key)
        return values.find((v) => String(v) === stored) ?? fallback
      } catch {
        return fallback
      }
    },
    () => fallback,
  )
  const set = useCallback(
    (v: T) => {
      try {
        storage.setItem(key, String(v))
      } catch {
        // Storage unavailable: nothing to remember
      }
      listeners.forEach((l) => l())
    },
    [key],
  )
  return [value, set] as const
}

export const useAimRange = () => useStored<Range>('nearby-departures-range', RANGES, 500)
export const useAimWidth = () => useStored<Width>('nearby-departures-width', WIDTHS, 'normal')
