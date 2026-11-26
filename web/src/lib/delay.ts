import type { TripStop } from './api'

/** Delay at the last stop with realtime data at or before the vehicle's next stop. */
export function latestDelay(stops: TripStop[], now: number) {
  const next = stops.findIndex((s) => Date.parse(s.departure) > now)
  for (let i = next === -1 ? stops.length - 1 : next; i >= 0; i--) {
    const s = stops[i]
    if (s.realtime) return s.departureDelay ?? s.arrivalDelay
  }
  return null
}
