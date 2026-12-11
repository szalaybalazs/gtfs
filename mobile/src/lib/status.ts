import type { RealtimeStatus } from '@gone/shared/realtimeStatus'
import type { Colors } from '../theme'

/** The colour of a time: green on time, red late, purple early, plain without realtime */
export const toneOf = (c: Colors, s: RealtimeStatus) => (s === 'onTime' ? c.live : s === 'late' ? c.late : s === 'early' ? c.early : c.label)
