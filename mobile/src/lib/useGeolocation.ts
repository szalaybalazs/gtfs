import type { GeoState } from '@gone/shared/platform'
import { useT } from '@gone/shared/i18n'
import { savePosition } from '@gone/shared/lastPosition'
import * as Location from 'expo-location'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'

type Failure = 'denied' | 'unavailable' | 'timeout'

// A fix this recent is reused, and callers asking at once share one request (as iOS's LocationManager does)
const REUSE_MS = 15_000
const TIMEOUT_MS = 20_000
let last: { coords: { lat: number; lon: number }; at: number } | null = null
let inFlight: Promise<{ lat: number; lon: number }> | null = null
// Every fix reaches every user of the hook, whoever asked for it (the map shows the one the app asked for at start)
const listeners = new Set<(c: { lat: number; lon: number }) => void>()

/** `fresh`: asked again by the user, so only a position of the last few seconds will do */
async function locate(fresh: boolean) {
  if (!fresh && last && Date.now() - last.at < REUSE_MS) return last.coords
  inFlight ??= (async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync()
      if (status !== 'granted') throw new Error('denied')
      // A recent fix from any app answers at once. Otherwise GPS and the network provider race: indoors only the latter
      // answers, while on the emulator (no network location) only the former does
      let timer: ReturnType<typeof setTimeout> | undefined
      const current = (accuracy: Location.Accuracy) => Location.getCurrentPositionAsync({ accuracy })
      const pos =
        (await Location.getLastKnownPositionAsync({ maxAge: fresh ? 10_000 : 60_000, requiredAccuracy: 200 })) ??
        (await Promise.race([
          Promise.any([current(Location.Accuracy.High), current(Location.Accuracy.Balanced)]),
          // Never stuck "finding": give up so the user can try again
          new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS))),
        ]).finally(() => clearTimeout(timer)))
      const coords = { lat: pos.coords.latitude, lon: pos.coords.longitude }
      last = { coords, at: Date.now() }
      savePosition(coords)
      listeners.forEach((l) => l(coords))
      return coords
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}

/** Asked once as the app opens (the permission too), so the map and the nearby stops have the position when they are opened */
export const locateAtStart = () => void locate(false).catch(() => {})

const OLD_MS = 15_000

/** One-shot position, the shape the shared code expects (`platform.useGeolocation`) */
export function useGeolocation(auto = false): GeoState {
  const t = useT()
  const [coords, setCoords] = useState(last?.coords ?? null)
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const asked = useRef(false)
  const request = useCallback(() => {
    setLoading(true)
    setFailure(null)
    const again = asked.current
    asked.current = true
    locate(again).then(
      (c) => {
        setCoords(c)
        setLoading(false)
      },
      (err: Error) => {
        setLoading(false)
        setFailure(err.message === 'denied' ? 'denied' : err.message === 'timeout' ? 'timeout' : 'unavailable')
      },
    )
  }, [])
  // Again each time the page comes to the front, once the last position is old: the pages behind the tabs are made at the start, and
  // the planner went on from where the app had been opened
  useFocusEffect(
    useCallback(() => {
      if (auto && (!asked.current || Date.now() - (last?.at ?? 0) > OLD_MS)) request()
    }, [auto, request]),
  )
  useEffect(() => {
    listeners.add(setCoords)
    return () => void listeners.delete(setCoords)
  }, [])
  return { coords, loading, error: failure ? t(`geo.${failure}`) : null, denied: failure === 'denied', request }
}
