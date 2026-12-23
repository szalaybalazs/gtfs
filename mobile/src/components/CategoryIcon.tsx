import type { Category } from '@gone/shared/categories'
import type { FC } from 'react'
import type { SvgProps } from 'react-native-svg'
import { useColors } from '../theme'
// BKK's official pictograms (BKK-Icon-Pack, bkk.hu): the same files the web app uses (web/src/components/CategoryIcon.tsx)
import Bus from '../../../shared/assets/bkk/bus_full.svg'
import Boat from '../../../shared/assets/bkk/duna_full.svg'
import Hev from '../../../shared/assets/bkk/hev_full.svg'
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
  // HÉV: BKK's own pictogram; trains: BKK has no train pictogram, its tram one (in the train blue)
  hev: Hev,
  train: Tram,
  regional: Bus,
}

/** A BKK pictogram tinted with its category colour, the black ones (metro, night, HÉV) with the text's, so they show in the dark theme too (the SVGs paint in currentColor; on web they are masks) */
export default function CategoryIcon({ category, size = 24, color }: { category: Category; size?: number; color?: string }) {
  const c = useColors()
  const Icon = CATEGORY_ICONS[category.key]
  return <Icon width={size} height={size} color={color ?? (category.color === '#000000' ? c.label : category.color)} />
}
