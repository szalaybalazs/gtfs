import type { VehiclePosition } from '@gone/shared/api'
import type { StopSelection } from '../components/TransitMap'

/** Where the Map page was in a history entry, so Back from a page opened on it finds the same view and sheet. */
export type MapMemory = {
  key: string
  center: [number, number]
  zoom: number
  selected: string | null
  selectedStop: string | null
  /** What the card showed, to draw it before the map's data is back */
  vehicle: VehiclePosition | null
  stop: StopSelection | null
}

let saved: MapMemory | null = null

export const rememberMap = (memory: MapMemory) => void (saved = memory)
export const recallMap = (key: string) => (saved?.key === key ? saved : null)
