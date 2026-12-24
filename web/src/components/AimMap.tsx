import { useEffect, useMemo, useRef } from 'react'
import { inCone } from '@gone/shared/aim'
import { useGlMap, useMarkers } from '../lib/glmap'
import type { Coords } from '../lib/useGeolocation'

const HEIGHT = 240
/** Where you sit, from the top, and how long the cone is drawn, in pixels */
const YOU_Y = 205
const REACH = 190
/** The cone as bands, each fainter than the last (the app's steps and opacities) */
const BANDS = 18
const opacity = (i: number) => 0.5 * (1 - i / BANDS) ** 1.6 + 0.03

/** A small map turned so the way you point is up: you near the bottom, the cone fading away from you. */
export default function AimMap({ here, spots, heading, range, angle }: { here: Coords; spots: (Coords & { stopId: string })[]; heading: number; range: number; angle: number }) {
  const container = useRef<HTMLDivElement>(null)
  // The zoom at which the cone's range is REACH pixels long
  const zoom = Math.log2((78271.517 * Math.cos((here.lat * Math.PI) / 180) * REACH) / range)
  const map = useGlMap(container, { center: [here.lon, here.lat], zoom, interactive: false })

  useEffect(() => {
    map?.easeTo({ center: [here.lon, here.lat], zoom, bearing: heading, padding: { top: 2 * YOU_Y - HEIGHT, bottom: 0, left: 0, right: 0 }, duration: 150 })
  }, [map, here.lat, here.lon, zoom, heading])

  const markers = useMemo(
    () =>
      spots.map((s) => {
        const inside = inCone(here, s, heading, range, angle)
        const d = inside ? 10 : 7
        return {
          key: `aim:${s.stopId}`,
          at: [s.lon, s.lat] as [number, number],
          html: `<div style="width:${d}px;height:${d}px;border-radius:50%;background:${inside ? 'var(--color-accent)' : 'rgb(128 128 128/.5)'}"></div>`,
          size: [d, d] as [number, number],
          instant: true,
        }
      }),
    [spots, here, heading, range, angle],
  )
  useMarkers(map, markers)

  const half = (angle / 2) * (Math.PI / 180)
  /** A point on the cone's left (-1) or right (1) edge, `r` from you */
  const edge = (r: number, side: -1 | 1) => `${side * r * Math.sin(half)} ${-r * Math.cos(half)}`
  const band = (i: number) => {
    const [from, to] = [(REACH * i) / BANDS, (REACH * (i + 1)) / BANDS]
    return `M${edge(from, -1)} L${edge(to, -1)} A${to} ${to} 0 0 1 ${edge(to, 1)} L${edge(from, 1)} A${from} ${from} 0 0 0 ${edge(from, -1)} Z`
  }
  return (
    <div className="relative isolate overflow-hidden rounded-card bg-surface" style={{ height: HEIGHT }}>
      <div ref={container} className="h-full w-full" />
      <svg aria-hidden className="pointer-events-none absolute left-1/2 z-10 overflow-visible text-accent" style={{ top: YOU_Y }} width="1" height="1">
        {Array.from({ length: BANDS }, (_, i) => (
          <path key={i} d={band(i)} fill="currentColor" fillOpacity={opacity(i)} />
        ))}
        <circle r="7" fill="#0a84ff" stroke="#fff" strokeWidth="2.5" />
      </svg>
    </div>
  )
}
