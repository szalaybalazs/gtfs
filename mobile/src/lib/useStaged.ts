import { useEffect, useState } from 'react'

/**
 * How many of a list's `total` rows to draw now: `first` of them at once (what the screen shows), the rest `step` by step with room for a
 * tap in between. A row costs a weak phone some 10 to 20 ms to make, and a page made whole stood still for over a second. But each step costs
 * it some 50 ms of its own to hand over, and as long again until the next: many small ones took three times as long as the rows themselves. `first` 0: the
 * whole list waits until the rest of the page is there (what is far down it).
 */
export function useStaged(total: number, first: number, step = 3): number {
  const [made, setMade] = useState(first)
  const more = made < total
  useEffect(() => {
    if (!more) return
    const timer = setTimeout(() => setMade((n) => n + step), made ? 24 : 250)
    return () => clearTimeout(timer)
  }, [more, made, step])
  return made
}

/** False while a page is first drawn, true right after: what is heavy comes then, so the tap that opened it answers at once */
export function useArrived(): boolean {
  const [arrived, setArrived] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setTimeout(() => setArrived(true), 0))
    return () => cancelAnimationFrame(id)
  }, [])
  return arrived
}
