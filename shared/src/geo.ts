import { formatNumber } from './i18n'
import type { Coords } from './platform'

/** Great-circle distance in metres. */
export function distance(a: Coords, b: Coords) {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 6_371_000 * 2 * Math.asin(Math.sqrt(h))
}

export function formatDistance(metres: number) {
  return metres < 1000
    ? `${Math.round(metres / 10) * 10} m`
    : `${formatNumber(metres / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`
}

/** Feed colour → "#rrggbb"; anything else falls back (values end up in inline HTML styles). */
export const hex = (value: string | null | undefined, fallback: string) =>
  value && /^#?[0-9a-f]{6}$/i.test(value) ? (value.startsWith('#') ? value : `#${value}`) : fallback

/** The night buses' colour, or nearly: on a dark background it needs a thin border to be seen; its colour is never changed (owner, 2026-12-23) */
export const nearBlack = (color: string) => {
  const v = parseInt(color.replace('#', ''), 16)
  return (0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255 < 0.12
}

/** Convex hull (monotone chain) of [lat, lon] points, padded slightly. */
export function hull(points: [number, number][]): [number, number][] {
  const pts = [...points].sort((a, b) => a[1] - b[1] || a[0] - b[0])
  const cross = (o: number[], a: number[], b: number[]) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1])
  const lower: [number, number][] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: [number, number][] = []
  for (const p of [...pts].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  const ring = [...lower.slice(0, -1), ...upper.slice(0, -1)]
  // Push each corner ~15 m away from the centre so platform dots sit inside
  const c = ring.reduce((acc, p) => [acc[0] + p[0] / ring.length, acc[1] + p[1] / ring.length], [0, 0])
  return ring.map(([lat, lon]) => {
    const dLat = lat - c[0]
    const dLon = lon - c[1]
    const len = Math.hypot(dLat, dLon) || 1
    return [lat + (dLat / len) * 0.00014, lon + (dLon / len) * 0.0002]
  })
}

/**
 * A soft outline around points: the convex hull of a small circle around each
 * point, so corners come out rounded and the stops sit inside with some
 * padding instead of on a sharp polygon's edge. Works for 1–2 points too
 * (a circle / a capsule). Returns a closed ring of [lat, lon].
 */
export function roundedHull(points: [number, number][], radiusM = 30, steps = 12): [number, number][] {
  if (points.length === 0) return []
  const out: [number, number][] = []
  for (const [lat, lon] of points) {
    const dLat = radiusM / 111_320
    const dLon = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180))
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * 2 * Math.PI
      out.push([lat + dLat * Math.sin(a), lon + dLon * Math.cos(a)])
    }
  }
  const ring = hull(out)
  return [...ring, ring[0]]
}
