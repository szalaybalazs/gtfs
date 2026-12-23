import { ICON, useColors } from '../theme'
import { ChevronIcon, ChevronsIcon } from './Icons'

/**
 * The trailing › of a tappable row (» opens a whole stop group), the same everywhere: 16 px, faded secondary, no negative
 * margins, so every row keeps the same 16 px right padding (web: ChevronIcon h-4 w-4 text-secondary/60).
 */
export default function Chevron({ double = false, color }: { double?: boolean; color?: string }) {
  const c = useColors()
  const Glyph = double ? ChevronsIcon : ChevronIcon
  return <Glyph size={ICON.s} color={color ?? c.secondary} style={{ opacity: 0.6 }} />
}
