import { angleDiff } from '@gone/shared/aim'
import * as Location from 'expo-location'
import { useIsFocused } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { AppState } from 'react-native'

/**
 * Which way the phone's top points, in degrees clockwise from north, live between start() and stop() (web's useCompass).
 * True north when the device knows it (it needs the location permission), magnetic north otherwise.
 */
export function useCompass() {
  const [on, setOn] = useState(false)
  const [heading, setHeading] = useState<number | null>(null)
  const [failure, setFailure] = useState<'denied' | 'none' | null>(null)
  // expo-location stops the sensors when the app leaves the screen and doesn't start them again: watch anew on return
  const [active, setActive] = useState(true)
  // Nor on a tab or page that isn't in front
  const focused = useIsFocused()
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'))
    return () => sub.remove()
  }, [])

  const start = useCallback(async () => {
    setFailure(null)
    const { status } = await Location.requestForegroundPermissionsAsync().catch(() => ({ status: 'denied' }))
    if (status !== 'granted') return setFailure('denied')
    setOn(true)
  }, [])
  const stop = useCallback(() => {
    setOn(false)
    setFailure(null)
  }, [])

  useEffect(() => {
    if (!on || !active || !focused) return
    let heard = false
    let gone = false
    let sub: Location.LocationSubscription | null = null
    Location.watchHeadingAsync((h) => {
      const raw = h.trueHeading >= 0 ? h.trueHeading : h.magHeading
      if (raw == null || raw < 0) return
      // A reading after the wait below gave up: the compass works after all (Expo sends one only once the phone has turned
      // about 2 degrees, so a phone held still can stay quiet)
      if (!heard) setFailure(null)
      heard = true
      // Small wobbles are ignored
      setHeading((old) => (old != null && Math.abs(angleDiff(raw, old)) < 3 ? old : raw % 360))
    })
      .then((s) => {
        if (gone) s.remove()
        else sub = s
      })
      .catch((e) => {
        console.warn('compass', String(e))
        setFailure('none')
      })
    const silent = setTimeout(() => {
      if (!heard) setFailure('none')
    }, 3000)
    return () => {
      gone = true
      clearTimeout(silent)
      sub?.remove()
    }
  }, [on, active, focused])

  return { heading, failure, start, stop }
}
