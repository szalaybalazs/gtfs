import { Stack, useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { sheetInFront } from '../lib/openPage'
import { SheetPage } from '../lib/sheet'
import { useColors } from '../theme'

/**
 * A sheet with pages of its own: what is tapped in it opens in it (`openPage`), Back steps back through them, and dragged down it all
 * goes. `base`: its address, in front of its pages'.
 */
export default function SheetStack({ base }: { base: string }) {
  const c = useColors()
  useFocusEffect(useCallback(() => sheetInFront(base), [base]))
  return (
    <SheetPage>
      <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right', contentStyle: { backgroundColor: c.canvas } }} />
    </SheetPage>
  )
}
