import { textScale } from '../components/Text'

export const TILE_GAP = 8
/** Five to a row on a phone (iOS: TileGridLayout) where four would fit and five are still this wide: a narrow phone, or one with larger text, has four */
const FIVE_FROM = 52
/** Line tiles in a row this wide, each at least `min`: how many, and how wide (whole dp: a fraction too wide would push the last one to the next row) */
export function tiles(width: number, min: number) {
  let cols = Math.max(1, Math.floor((width + TILE_GAP) / (min + TILE_GAP)))
  if (cols === 4 && (width - 4 * TILE_GAP) / 5 >= FIVE_FROM * textScale()) cols = 5
  return { cols, width: Math.floor((width - TILE_GAP * (cols - 1)) / cols) }
}
