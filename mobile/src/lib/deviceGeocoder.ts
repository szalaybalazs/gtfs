import type { PlanPlace } from '@gone/shared/planner/places'
import * as Location from 'expo-location'

/**
 * Android's own geocoder (Google's on phones with its services; free, no key), for when Photon can't be reached. It finds whole
 * addresses ("Hajós utca 12"), not the start of a word, one answer to a question, and gives points only: their names are asked
 * for too. Needs the location permission (expo-location asks for it).
 */

/** Budapest and the towns around it, as in placeSearch.ts */
const inside = (lat: number, lon: number) => lon > 18.6 && lon < 19.7 && lat > 47.1 && lat < 47.9
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Where it puts "Budapest" alone: also its answer to anything it doesn't know, with the city's name after it */
let city: Promise<{ latitude: number; longitude: number } | undefined> | null = null
const cityPoint = () => (city ??= Location.geocodeAsync('Budapest').then((l) => l[0]).catch(() => ((city = null), undefined)))

async function at(lat: number, lon: number): Promise<PlanPlace | null> {
  const a = (await Location.reverseGeocodeAsync({ latitude: lat, longitude: lon }))[0]
  if (!a) return null
  const address = a.street ? [a.street, a.streetNumber].filter(Boolean).join(' ') : null
  const name = address ?? a.name ?? a.district ?? a.city
  if (!name) return null
  const detail = [a.postalCode, a.city ?? a.subregion].filter(Boolean).join(' ')
  return detail && detail !== name ? { name, detail, lat, lon } : { name, lat, lon }
}

async function search(text: string): Promise<PlanPlace[]> {
  // Budapest first; as typed too, for the towns around it
  const asked = await Promise.allSettled([Location.geocodeAsync(`${text}, Budapest`), Location.geocodeAsync(`${text}, Hungary`)])
  if (asked.every((r) => r.status === 'rejected')) throw new Error('geocoder')
  const nowhere = await cityPoint()
  const points = asked.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).filter((p) => inside(p.latitude, p.longitude) && !(nowhere && Math.abs(p.latitude - nowhere.latitude) + Math.abs(p.longitude - nowhere.longitude) < 1e-4))
  const named = await Promise.all(points.map((p) => at(p.latitude, p.longitude).catch(() => null)))
  const words = plain(text).split(/\W+/).filter((w) => w.length > 2)
  const number = /\s(\d+[a-z]?)\.?$/i.exec(text)?.[1]
  const seen = new Set<string>()
  // The house typed, not the neighbour the point's name may give. A place found by its name ("Parlament") keeps it, with the address under it
  const places = named.map((p) => (!p ? p : words.some((w) => plain(p.name).includes(w)) ? (number ? { ...p, name: `${p.name.replace(/\s\d.*$/, '')} ${number}` } : p) : { ...p, name: text, detail: [p.name, p.detail].filter(Boolean).join(', ') }))
  return places.filter((p): p is PlanPlace => {
    const id = p && `${p.name}|${p.detail ?? ''}`
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
}

export const deviceGeocoder = { search, at }
