import { angleDiff } from '@gone/shared/aim'
import { storage } from '@gone/shared/platform'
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

/** Set once a heading has been read on this phone: the sensor doesn't go away */
const HAS_COMPASS = 'has-compass'
/** A phone with a compass answers at once; one lying still and pointing north may take until it is moved */
const PROBE_MS = 5000

/**
 * Whether the compass button is worth showing (web: `hasCompass`). Android doesn't tell an app without a sensor library
 * which sensors it has, so the heading itself is tried: a phone without a magnetometer never sends one. Without the
 * location permission the heading can't be tried (expo-location sends nothing), so the button shows and reports it when
 * tapped. Call on the page that has the button: only tried while that page is in front.
 */
export function useHasCompass(): boolean {
  const [has, setHas] = useState<boolean | null>(() => (storage.getItem(HAS_COMPASS) === '1' ? true : null))
  const focused = useIsFocused()
  useEffect(() => {
    if (has != null || !focused) return
    let gone = false
    let sub: Location.LocationSubscription | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = (found: boolean | null) => {
      if (gone) return
      gone = true
      // The app has one heading watch: this one must be over before the button can start its own
      sub?.remove()
      sub = null
      clearTimeout(timer)
      if (found) storage.setItem(HAS_COMPASS, '1')
      // null: not known, so nothing is hidden. false isn't stored: tried again the next time the page opens
      setHas(found ?? true)
    }
    Location.getForegroundPermissionsAsync()
      .then(({ status }) => {
        if (gone) return
        if (status !== 'granted') return done(null)
        timer = setTimeout(() => done(false), PROBE_MS)
        return Location.watchHeadingAsync((h) => (h.trueHeading >= 0 || h.magHeading >= 0) && done(true)).then((s) => {
          // Answered (or left) before the watch was handed over
          if (gone) s.remove()
          else sub = s
        })
      })
      .catch(() => done(null))
    return () => {
      gone = true
      clearTimeout(timer)
      sub?.remove()
    }
  }, [has, focused])
  return has === true
}
