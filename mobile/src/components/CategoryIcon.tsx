import type { Category } from '@gone/shared/categories'
import type { FC } from 'react'
import type { SvgProps } from 'react-native-svg'
// BKK's official pictograms (BKK-Icon-Pack, bkk.hu): the same files the web app uses (web/src/components/CategoryIcon.tsx)
import Bus from '../../../shared/assets/bkk/bus_full.svg'
import Boat from '../../../shared/assets/bkk/duna_full.svg'
import Other from '../../../shared/assets/bkk/funicular_full.svg'
import Metro from '../../../shared/assets/bkk/metro_full.svg'
import Night from '../../../shared/assets/bkk/suburbanbus_outer.svg'
import Tram from '../../../shared/assets/bkk/tram_outer.svg'
import Trolley from '../../../shared/assets/bkk/trolley_full.svg'

export const CATEGORY_ICONS: Record<Category['key'], FC<SvgProps>> = {
  metro: Metro,
  tram: Tram,
  trolley: Trolley,
  bus: Bus,
  night: Night,
  boat: Boat,
  // HÉV: the pictogram it had as 'other'; trains: BKK has no train pictogram, its tram one (in the train blue)
  hev: Other,
  train: Tram,
  regional: Bus,
  other: Other,
}

/** A BKK pictogram tinted with its category colour (the SVGs paint in currentColor; on web they are masks) */
export default function CategoryIcon({ category, size = 24, color }: { category: Category; size?: number; color?: string }) {
  const Icon = CATEGORY_ICONS[category.key]
  return <Icon width={size} height={size} color={color ?? category.color} />
}
