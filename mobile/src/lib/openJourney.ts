import { router } from 'expo-router'

/** The started journey's page (app/…/active-journey.tsx): one like any other, in the tab it was opened from */
export const JOURNEY_PAGE = '/active-journey'

/** One per page that is there (every tab can have its own): goes back to it if its tab is the one showing */
const pages = new Set<() => boolean>()
export function journeyPageIs(b: () => boolean): () => void {
  pages.add(b)
  return () => void pages.delete(b)
}

/** Opens it, or goes back to it from the pages opened inside it */
export function openJourney() {
  if (![...pages].some((back) => back())) router.push(JOURNEY_PAGE)
}
