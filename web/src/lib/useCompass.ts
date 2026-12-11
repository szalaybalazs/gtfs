import { useCallback, useEffect, useState } from 'react'
import { angleDiff } from '@gone/shared/aim'

type CompassEvent = DeviceOrientationEvent & { webkitCompassHeading?: number }
type Permission = { requestPermission?: () => Promise<'granted' | 'denied'> }

export const hasCompass = () => typeof window !== 'undefined' && 'DeviceOrientationEvent' in window && window.matchMedia('(pointer: coarse)').matches

/**
 * Which way the phone's top points, in degrees clockwise from north, live between start() and stop().
 * start() must run inside a tap: iOS only asks for the permission then.
 */
export function useCompass() {
  const [on, setOn] = useState(false)
  const [heading, setHeading] = useState<number | null>(null)
  const [failure, setFailure] = useState<'denied' | 'none' | null>(null)

  const start = useCallback(async () => {
    setFailure(null)
    const ask = (window.DeviceOrientationEvent as unknown as Permission).requestPermission
    if (ask && (await ask().catch(() => 'denied')) !== 'granted') return setFailure('denied')
    setOn(true)
  }, [])
  const stop = useCallback(() => {
    setOn(false)
    setFailure(null)
  }, [])

  useEffect(() => {
    if (!on) return
    let heard = false
    const read = (event: Event) => {
      const e = event as CompassEvent
      // Safari gives the heading itself; elsewhere alpha counts anticlockwise from north, if it's absolute
      const raw = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null)
      if (raw == null) return
      // A reading after the wait below gave up: the compass works after all
      if (!heard) setFailure(null)
      heard = true
      const next = (raw + (screen.orientation?.angle ?? 0) + 360) % 360
      // Small wobbles are ignored
      setHeading((old) => (old != null && Math.abs(angleDiff(next, old)) < 3 ? old : next))
    }
    // Chrome's absolute readings come as their own event
    const type = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation'
    window.addEventListener(type, read)
    const silent = setTimeout(() => {
      if (!heard) setFailure('none')
    }, 3000)
    return () => {
      clearTimeout(silent)
      window.removeEventListener(type, read)
    }
  }, [on])

  return { heading, failure, start, stop }
}
