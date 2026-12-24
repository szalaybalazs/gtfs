import type { Category } from '@gone/shared/categories'
import busIcon from '../../../shared/assets/bkk/bus_full.svg'
import boatIcon from '../../../shared/assets/bkk/duna_full.svg'
import hevIcon from '../../../shared/assets/bkk/hev_full.svg'
import metroIcon from '../../../shared/assets/bkk/metro_full.svg'
import nightIcon from '../../../shared/assets/bkk/suburbanbus_outer.svg'
import tramIcon from '../../../shared/assets/bkk/tram_outer.svg'
import trolleyIcon from '../../../shared/assets/bkk/trolley_full.svg'

/** Official BKK pictograms (BKK-Icon-Pack, bkk.hu) per category */
export const CATEGORY_ICONS: Record<Category['key'], string> = {
  metro: metroIcon,
  tram: tramIcon,
  trolley: trolleyIcon,
  bus: busIcon,
  night: nightIcon,
  boat: boatIcon,
  // HÉV: BKK's own pictogram; trains: BKK has no train pictogram, its tram one (in the train blue)
  hev: hevIcon,
  train: tramIcon,
  regional: busIcon,
}

/** The black ones (metro, night, HÉV) in the text's colour, so they show in the dark theme too */
export const shownColor = (color: string) => (color === '#000000' ? 'var(--color-label)' : color)

/** A BKK pictogram tinted with its category colour (the SVG is used as a mask). */
export default function CategoryIcon({ category, className = 'h-6 w-6', color }: { category: Category; className?: string; color?: string }) {
  const icon = CATEGORY_ICONS[category.key]
  return (
    <span
      aria-hidden
      className={`inline-block shrink-0 ${className}`}
      style={{
        backgroundColor: color ?? shownColor(category.color),
        maskImage: `url("${icon}")`,
        WebkitMaskImage: `url("${icon}")`,
        maskSize: 'contain',
        WebkitMaskSize: 'contain',
        maskRepeat: 'no-repeat',
        WebkitMaskRepeat: 'no-repeat',
        maskPosition: 'center',
        WebkitMaskPosition: 'center',
      }}
    />
  )
}
