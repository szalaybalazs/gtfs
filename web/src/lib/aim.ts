import { distance } from './geo'
import type { Coords } from './useGeolocation'

/** "Point at the stop you want": a cone from where you stand (app/timetable/Views/NearbyAim.swift). */
export const CONE_ANGLE = 70
export const CONE_RANGE_M = 500

/** Degrees clockwise from north, 0–360. */
export function bearing(a: Coords, b: Coords) {
  const rad = Math.PI / 180
  const dLon = (b.lon - a.lon) * rad
  const y = Math.sin(dLon) * Math.cos(b.lat * rad)
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dLon)
  return (Math.atan2(y, x) / rad + 360) % 360
}

/** Signed a − b, −180…180. */
export const angleDiff = (a: number, b: number) => ((((a - b + 180) % 360) + 360) % 360) - 180

export function inCone(here: Coords, point: Coords, heading: number) {
  const d = distance(here, point)
  if (d > CONE_RANGE_M) return false
  // Right next to you counts whichever way you face
  return d < 20 || Math.abs(angleDiff(bearing(here, point), heading)) <= CONE_ANGLE / 2
}
