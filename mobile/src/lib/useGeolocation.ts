import type { GeoState } from '@gone/shared/platform'
import { useT } from '@gone/shared/i18n'
import * as Location from 'expo-location'
import { useCallback, useEffect, useState } from 'react'

type Failure = 'denied' | 'unavailable' | 'timeout'

// A fix this recent is reused, and callers asking at once share one request (as iOS's LocationManager does)
const REUSE_MS = 15_000
const TIMEOUT_MS = 20_000
let last: { coords: { lat: number; lon: number }; at: number } | null = null
let inFlight: Promise<{ lat: number; lon: number }> | null = null

async function locate() {
  if (last && Date.now() - last.at < REUSE_MS) return last.coords
  inFlight ??= (async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync()
      if (status !== 'granted') throw new Error('denied')
      // A recent fix from any app answers at once; otherwise GPS (Balanced goes through the fused/network provider, which
      // can stay silent without Google's network location, as on the emulator)
      const pos =
        (await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 200 })) ??
        (await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
          // Never stuck "finding" (no GPS indoors): give up so the user can try again
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)),
        ]))
      const coords = { lat: pos.coords.latitude, lon: pos.coords.longitude }
      last = { coords, at: Date.now() }
      return coords
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}

/** One-shot position, the shape the shared code expects (`platform.useGeolocation`) */
export function useGeolocation(auto = false): GeoState {
  const t = useT()
  const [coords, setCoords] = useState(last?.coords ?? null)
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const request = useCallback(() => {
    setLoading(true)
    setFailure(null)
    locate().then(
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
  useEffect(() => {
    if (auto) request()
  }, [auto, request])
  return { coords, loading, error: failure ? t(`geo.${failure}`) : null, denied: failure === 'denied', request }
}
