import { useEffect, useSyncExternalStore } from 'react'
import { sheetStore } from '../../../lib/sheet'

/** The page every small sheet is drawn on (`BottomSheet` puts its content in `sheetStore`); a `formSheet` in _layout.tsx */
export default function Sheet() {
  const content = useSyncExternalStore(sheetStore.subscribe, sheetStore.get)
  // Leaving by any way (drag, Back, close): the owner hears of it
  useEffect(() => {
    const mine = sheetStore.get()
    return () => mine?.onClose()
  }, [])
  return content?.render() ?? null
}
