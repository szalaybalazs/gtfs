import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useColors } from '../theme'

/**
 * The trailing › of a tappable row (» opens a whole stop group), the same everywhere: 18 px, faded secondary, no negative
 * margins, so every row keeps the same 16 px right padding (web: ChevronIcon h-4 w-4 text-secondary/60).
 */
export default function Chevron({ double = false, color }: { double?: boolean; color?: string }) {
  const c = useColors()
  return <MaterialIcons name={double ? 'keyboard-double-arrow-right' : 'chevron-right'} size={18} color={color ?? c.secondary} style={{ opacity: 0.6 }} />
}
