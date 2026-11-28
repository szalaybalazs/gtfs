import { useEffect, useRef, useState } from 'react'

/**
 * A number that eases to `target` over `ms`, for map layer values: MapLibre transitions only constant paint values, so
 * zoom steps and selections are animated from here. Only the component using it re-renders, a dozen times per change.
 */
export function useTween(target: number, ms = 220) {
  const [value, setValue] = useState(target)
  const current = useRef(target)
  useEffect(() => {
    const from = current.current
    if (from === target) return
    const start = Date.now()
    let frame = 0
    const step = () => {
      const k = Math.min(1, (Date.now() - start) / ms)
      current.current = k >= 1 ? target : from + (target - from) * (1 - (1 - k) ** 3)
      setValue(current.current)
      if (k < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target, ms])
  return value
}
