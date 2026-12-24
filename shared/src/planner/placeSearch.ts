import { useEffect, useState } from 'react'
import { getLocale } from '../i18n'
import type { PlanPlace } from './places'

/**
 * Addresses and places by name for the journey planner's ends, from Photon (photon.komoot.io: OpenStreetMap data, no key,
 * search as you type allowed within fair use; Nominatim forbids it). Only the typed text (or the point picked on the map) and
 * the language leave the device.
 * For apps without a geocoder of their own (the web); iOS asks Apple Maps (`AddressSearch` in PlannerViewModel.swift).
 */

const ENDPOINT = 'https://photon.komoot.io/api/'
const REVERSE = 'https://photon.komoot.io/reverse'
/** Budapest and the towns around it (west, south, east, north): nothing outside is asked for */
const BOX = '18.6,47.1,19.7,47.9'
/** Stops and stations are left out: the stop list has them, with their lines */
const SKIP = ['!railway', '!public_transport', '!highway:bus_stop']
/** Shorter texts aren't sent (as iOS) */
export const PLACE_MIN_CHARS = 3
/** As many as iOS lists; a few more are asked for, since the same street comes once per postcode */
const SHOWN = 8
const ASKED = 12
/** Answers near the centre of Budapest come first (Photon's location bias), before same-named streets in the towns around */
const CENTRE = 'lat=47.4979&lon=19.0402'
const DEBOUNCE_MS = 350
const RETRY_MS = 1_500
/** Addresses listed before the stops; as many empty rows keep their place until the first answer, so the stops don't jump */
export const PLACE_ROWS = 5
const CACHE_MAX = 60

/** The device's own address lookup, where there is one (Android: src/lib/deviceGeocoder.ts): asked when Photon can't be reached */
type DeviceGeocoder = { search(text: string): Promise<PlanPlace[]>; at(lat: number, lon: number): Promise<PlanPlace | null> }
let device: DeviceGeocoder | null = null
const fromDevice = new WeakSet<PlanPlace[]>()
export const installDeviceGeocoder = (g: DeviceGeocoder) => void (device = g)

type Feature = {
  geometry?: { coordinates?: unknown[] }
  properties?: { name?: string; street?: string; housenumber?: string; district?: string; city?: string }
}

/** Photon knows "en", "de" and "fr" (anything else is refused): English names for English, the local ones otherwise */
const photonLang = () => (getLocale() === 'en' ? 'en' : null)
const cacheKey = (q: string) => `${photonLang() ?? ''}|${q.toLowerCase()}`
const cache = new Map<string, PlanPlace[]>()

function toPlace(f: Feature): PlanPlace | null {
  const [lon, lat] = f.geometry?.coordinates ?? []
  const p = f.properties ?? {}
  // Hungarian order: the number after the street
  const address = p.street ? [p.street, p.housenumber].filter(Boolean).join(' ') : null
  // A house number makes it an address: its street and number are the name, a building's own name goes under it
  const name = (p.housenumber && address) || p.name || address
  if (!name || typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const detail = [address !== name ? address : p.name, p.district, p.city !== p.district ? p.city : null].filter((x) => x && x !== name).join(', ')
  return detail ? { name, detail, lat, lon } : { name, lat, lon }
}

/** Photon answers in well under a second, or not at all (it refused connections on 2026-12-16): no waiting for the system to give up */
const TIMEOUT_MS = 3_000
/** `ask` with a signal that ends with the caller's or after TIMEOUT_MS; the race ends the wait even where fetch ignores the signal */
async function inTime<T>(ask: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const giveUp = new AbortController()
  const stop = () => giveUp.abort()
  if (signal?.aborted) stop()
  signal?.addEventListener('abort', stop)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      stop()
      reject(new Error('photon: timed out'))
    }, TIMEOUT_MS)
  })
  const answer = ask(giveUp.signal)
  // Given up on: its late failure is nobody's to handle
  answer.catch(() => {})
  try {
    return await Promise.race([answer, late])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

/** Places matching `text`, best first; none for a text under PLACE_MIN_CHARS. Rejects when no one could be asked, or when aborted. */
export async function searchPlaces(text: string, signal?: AbortSignal): Promise<PlanPlace[]> {
  try {
    return await inTime((s) => photon(text, s), signal)
  } catch (e) {
    if (!device || signal?.aborted) throw e
    // (not kept in the cache: Photon knows more, next time)
    const places = await device.search(text.trim())
    fromDevice.add(places)
    return places
  }
}

async function photon(text: string, signal?: AbortSignal): Promise<PlanPlace[]> {
  const q = text.trim()
  if (q.length < PLACE_MIN_CHARS) return []
  const key = cacheKey(q)
  const hit = cache.get(key)
  if (hit) return hit
  const lang = photonLang()
  const query = [`q=${encodeURIComponent(q)}`, `limit=${ASKED}`, `bbox=${BOX}`, CENTRE, ...(lang ? [`lang=${lang}`] : []), ...SKIP.map((tag) => `osm_tag=${encodeURIComponent(tag)}`)]
  const res = await fetch(`${ENDPOINT}?${query.join('&')}`, { signal })
  if (!res.ok) throw new Error(`photon ${res.status}`)
  const data = (await res.json()) as { features?: Feature[] } | null
  const seen = new Set<string>()
  const places: PlanPlace[] = []
  for (const f of data?.features ?? []) {
    const place = toPlace(f)
    const id = place && `${place.name}|${place.detail ?? ''}`
    if (!place || !id || seen.has(id)) continue
    seen.add(id)
    places.push(place)
    if (places.length === SHOWN) break
  }
  // The oldest answer makes room
  const oldest = cache.size >= CACHE_MAX ? cache.keys().next().value : undefined
  if (oldest !== undefined) cache.delete(oldest)
  cache.set(key, places)
  return places
}

/** A point picked on the map before its address is known (or offline): its coordinates */
export const mapPoint = (name: string, lat: number, lon: number): PlanPlace => ({ name, detail: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon })

/** The address at a point picked on the map; null when there is none near. Rejects when no one could be asked, or when aborted. */
export async function placeAt(lat: number, lon: number, signal?: AbortSignal): Promise<PlanPlace | null> {
  try {
    return await inTime((s) => photonAt(lat, lon, s), signal)
  } catch (e) {
    if (!device || signal?.aborted) throw e
    return device.at(lat, lon)
  }
}

async function photonAt(lat: number, lon: number, signal?: AbortSignal): Promise<PlanPlace | null> {
  const lang = photonLang()
  const res = await fetch(`${REVERSE}?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}${lang ? `&lang=${lang}` : ''}`, { signal })
  if (!res.ok) throw new Error(`photon ${res.status}`)
  const data = (await res.json()) as { features?: Feature[] } | null
  const place = data?.features?.[0] && toPlace(data.features[0])
  // (the point itself, not the middle of the house it belongs to)
  return place ? { ...place, lat, lon } : null
}

/** How long after the last letter (and its answer) the address list takes its real height, or goes when nothing is found */
const SETTLE_MS = 1_000

type Found = { /** '': nothing has answered yet */ q: string; places: PlanPlace[]; failed: boolean }
const NOTHING: Found = { q: '', places: [], failed: false }

/**
 * Places for what is being typed: asked DEBOUNCE_MS after the last key, one request at a time (the next text cancels the one
 * that is out), an answer already had is reused. The last answer stays while the next is out. A request that fails is sent
 * once more after RETRY_MS, then `failed` says so (offline, or Photon refuses connections, as on and off on 2026-12-16, and the device can't look it up itself): the stops are still there.
 * `pending`: nothing is known for this text yet. `first`: nor is an older answer listed meanwhile (empty rows keep the place).
 */
export function usePlaceSearch(text: string): { places: PlanPlace[]; pending: boolean; failed: boolean; first: boolean; /** they are OpenStreetMap's, which has to be said */ osm: boolean } {
  const q = text.trim()
  const wanted = q.length >= PLACE_MIN_CHARS
  const cached = wanted ? cache.get(cacheKey(q)) : undefined
  const [found, setFound] = useState(NOTHING)
  useEffect(() => {
    // A new search starts empty; an answer had before is the last one too, so that is what stays listed while the next is out
    if (!wanted) return setFound(NOTHING)
    if (cached?.length) return setFound({ q, places: cached, failed: false })
    const control = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    // Nothing found: the last places go only if the typing stops at that, not between two letters
    const empty = () => {
      timer = setTimeout(() => setFound({ q, places: [], failed: false }), SETTLE_MS)
    }
    if (cached) {
      empty()
      return () => clearTimeout(timer)
    }
    const ask = (after: number, again: boolean) => {
      timer = setTimeout(() => {
        searchPlaces(q, control.signal).then(
          (places) => {
            if (control.signal.aborted) return
            if (places.length) setFound({ q, places, failed: false })
            else empty()
          },
          () => {
            if (control.signal.aborted) return
            // (places listed stay for the second try; with none, it is said at once)
            setFound((was) => (again && was.places.length ? was : { q, places: [], failed: true }))
            if (again) ask(RETRY_MS, false)
          },
        )
      }, after)
    }
    ask(DEBOUNCE_MS, true)
    return () => {
      clearTimeout(timer)
      control.abort()
    }
  }, [q, wanted, cached])
  const known = (cached?.length ? cached : undefined) ?? (found.q === q ? found.places : undefined)
  // While the next answer is out, the last one that came stays listed
  const places = !wanted ? [] : (known ?? found.places), pending = wanted && !known
  return { places, pending, failed: wanted && !cached?.length && found.failed, first: pending && !found.q, osm: !fromDevice.has(places) }
}

/**
 * How many rows the address list keeps the room of: while you type it only grows, so the stops under it don't jump with every letter; it
 * settles SETTLE_MS after the last change (owner, 2026-12-24). `rows`: listed now. iOS: `PlacePicker` in PlannerView.swift.
 */
export function useHeldRows(text: string, rows: number, pending: boolean): number {
  const wanted = text.trim().length >= PLACE_MIN_CHARS
  const [held, setHeld] = useState(0)
  // Nothing found has waited already (see usePlaceSearch): its room goes at once, or an empty card would show
  const now = wanted && (rows || pending) ? Math.max(held, rows) : 0
  if (now !== held) setHeld(now)
  useEffect(() => {
    if (pending) return
    const timer = setTimeout(() => setHeld(rows), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [text, rows, pending])
  return now
}

/** Street words (Hungarian, with their usual short forms) that make a text look like an address rather than a stop's name */
const STREET_WORD = /(^|\s)(utca|u\.|út|útja|tér|tere|körút|krt\.?|körtér|sor|köz|fasor|sétány|rakpart|rkp\.?|lakótelep|ltp\.?|dűlő|lépcső|sugárút|határút|street|road|square|avenue)(\s|$|\d)/i

/**
 * How many of each the planner's pickers list for what is typed: addresses come first, then stops (owner, 2026-12-16). Not so
 * many addresses that the stops are out of reach, but all of them for a house number; fewer stops where the text looks like an
 * address. `places`: how many addresses were found; with none, every stop is shown.
 */
export function pickerLayout(text: string, places: number): { addresses: number; stops: number } {
  const q = text.trim(), number = /\d/.test(q)
  return { addresses: number ? SHOWN : PLACE_ROWS, stops: !places ? Infinity : number || STREET_WORD.test(q) ? 3 : 5 }
}
