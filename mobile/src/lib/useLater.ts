import { useEffect, useState } from 'react'

/** A sheet over the map has slid up by then, on a weak phone too */
export const SHEET_UP_MS = 700

/** `value` as it was `ms` ago: for what a tap changes but need not show at once */
export function useLater<T>(value: T, ms: number): T {
  const [late, setLate] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setLate(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return late
}
