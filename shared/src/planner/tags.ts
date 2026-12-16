import type { MessageKey } from '../i18n'
import type { Journey } from './plan'

const LABELS = ['hurry', 'fastest', 'fewest-transfers', 'least-walking', 'robust', 'walk'] as const

/**
 * What a journey's card says about it (i18n keys), "Hurry" first. With one vehicle there is nothing to change: "No changes"
 * instead of how few or how safe they are. As iOS's `Journey.tags`.
 */
export const journeyTags = (j: Pick<Journey, 'labels' | 'rides'>): MessageKey[] => [
  ...new Set(LABELS.filter((l) => j.labels.includes(l)).map((l): MessageKey => (j.rides === 1 && (l === 'fewest-transfers' || l === 'robust') ? 'plan.label.no-changes' : `plan.label.${l}`))),
]
