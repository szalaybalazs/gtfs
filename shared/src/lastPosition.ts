import { storage, type Coords } from './platform'
import { DEFAULT_CENTER } from './mapData'

/**
 * The last position the device gave, kept between visits: where the map opens until a new one comes, instead of the middle of
 * Budapest. Each platform's location code saves every fix here.
 */
const KEY = 'last-position'

export function savePosition(c: Coords) {
  try {
    // ~100 m is plenty for opening a map
    storage.setItem(KEY, JSON.stringify([+c.lon.toFixed(3), +c.lat.toFixed(3)]))
  } catch {
    // Storage unavailable: the map opens in the middle of Budapest
  }
}

/** [lon, lat] to open the map at */
export function startCenter(): [number, number] {
  try {
    const p = JSON.parse(storage.getItem(KEY) ?? 'null') as [number, number] | null
    if (Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) return p
  } catch {
    // not set
  }
  return DEFAULT_CENTER
}
