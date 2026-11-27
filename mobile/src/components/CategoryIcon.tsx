import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import type { Category } from '@gone/shared/categories'
import type { ComponentProps } from 'react'

type Name = ComponentProps<typeof MaterialCommunityIcons>['name']

/**
 * A pictogram per line category, tinted with its colour. Web uses BKK's own SVG pictograms (web/src/assets/bkk); here
 * Material Community icons stand in, so the app needs no SVG renderer.
 */
export const CATEGORY_ICONS: Record<Category['key'], Name> = {
  metro: 'subway-variant',
  tram: 'tram',
  trolley: 'bus-electric',
  bus: 'bus',
  night: 'weather-night',
  boat: 'ferry',
  other: 'gondola',
}

export default function CategoryIcon({ category, size = 24, color }: { category: Category; size?: number; color?: string }) {
  return <MaterialCommunityIcons name={CATEGORY_ICONS[category.key]} size={size} color={color ?? category.color} />
}
