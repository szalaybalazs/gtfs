import type { TripPreview } from '@gone/shared/prefetch'

/**
 * What a tapped row already knows about the trip it opens (its line and destination), for the trip page to show while the
 * trip loads. The web hands it over as router state; here the route's params are all strings, so it waits in memory.
 */
const previews = new Map<string, TripPreview>()
/** Only the page being opened needs its own; a few stay for going back and forth */
const KEPT = 20

export function rememberTrip(tripId: string, preview: TripPreview) {
  if (!preview.route && !preview.headsign) return
  previews.delete(tripId)
  previews.set(tripId, preview)
  const oldest = previews.size > KEPT ? previews.keys().next().value : undefined
  if (oldest !== undefined) previews.delete(oldest)
}

export const tripPreview = (tripId: string): TripPreview | null => previews.get(tripId) ?? null
