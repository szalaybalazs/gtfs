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
const CACHE_MAX = 60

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

/** Places matching `text`, best first; none for a text under PLACE_MIN_CHARS. Rejects when the request fails or is aborted. */
export async function searchPlaces(text: string, signal?: AbortSignal): Promise<PlanPlace[]> {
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

/** The address at a point picked on the map; null when there is none near. Rejects when the request fails or is aborted. */
export async function placeAt(lat: number, lon: number, signal?: AbortSignal): Promise<PlanPlace | null> {
  const lang = photonLang()
  const res = await fetch(`${REVERSE}?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}${lang ? `&lang=${lang}` : ''}`, { signal })
  if (!res.ok) throw new Error(`photon ${res.status}`)
  const data = (await res.json()) as { features?: Feature[] } | null
  const place = data?.features?.[0] && toPlace(data.features[0])
  // (the point itself, not the middle of the house it belongs to)
  return place ? { ...place, lat, lon } : null
}

/**
 * Places for what is being typed: asked DEBOUNCE_MS after the last key, one request at a time (the next text cancels the one
 * that is out), an answer already had is reused. The last answer stays while the next is out. A failure gives none, so a
 * list that also has stops just shows those. `pending`: nothing is known for this text yet.
 */
export function usePlaceSearch(text: string): { places: PlanPlace[]; pending: boolean } {
  const q = text.trim()
  const wanted = q.length >= PLACE_MIN_CHARS
  const cached = wanted ? cache.get(cacheKey(q)) : undefined
  const [found, setFound] = useState<{ q: string; places: PlanPlace[] }>({ q: '', places: [] })
  useEffect(() => {
    if (!wanted || cached) return
    const control = new AbortController()
    const timer = setTimeout(() => {
      searchPlaces(q, control.signal).then(
        (places) => !control.signal.aborted && setFound({ q, places }),
        () => !control.signal.aborted && setFound({ q, places: [] }),
      )
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      control.abort()
    }
  }, [q, wanted, cached])
  const known = cached ?? (found.q === q ? found.places : undefined)
  // While the next answer is out, the last one that came stays listed
  return { places: !wanted ? [] : (known ?? found.places), pending: wanted && !known }
}

/** Street words (Hungarian, with their usual short forms) that make a text look like an address rather than a stop's name */
const STREET_WORD = /(^|\s)(utca|u\.|út|útja|tér|tere|körút|krt\.?|körtér|sor|köz|fasor|sétány|rakpart|rkp\.?|lakótelep|ltp\.?|dűlő|lépcső|sugárút|határút|street|road|square|avenue)(\s|$|\d)/i

/**
 * How the planner's pickers list stops and addresses for what is typed, so stops don't crowd the addresses out:
 * - a house number (any digit): addresses first, then a few stops;
 * - a street word ("utca", "út", "tér", "körút"…; many stops are named so too): stops first, but only a few;
 * - anything else: stops first, a few more of them.
 * `places`: how many addresses are listed; with none, every stop found is shown.
 */
export function pickerLayout(text: string, places: number): { addressesFirst: boolean; stops: number } {
  const q = text.trim()
  if (/\d/.test(q)) return { addressesFirst: true, stops: places ? 3 : Infinity }
  if (STREET_WORD.test(q)) return { addressesFirst: false, stops: places ? 3 : Infinity }
  return { addressesFirst: false, stops: places ? 5 : Infinity }
}
