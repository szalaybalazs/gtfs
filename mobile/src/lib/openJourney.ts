import { router } from 'expo-router'

/** The started journey's page (app/…/active-journey.tsx): one like any other, in the tab it was opened from */
export const JOURNEY_PAGE = '/active-journey'

/** Set by the page while it is there: goes back to it if its tab is the one showing */
let back: (() => boolean) | null = null
export function journeyPageIs(b: () => boolean): () => void {
  back = b
  return () => {
    if (back === b) back = null
  }
}

/** Opens it, or goes back to it from the pages opened inside it */
export function openJourney() {
  if (!back?.()) router.push(JOURNEY_PAGE)
}
