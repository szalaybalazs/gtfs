import { Stack, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { sheetInFront, sheetSwaps } from '../lib/openPage'
import { SheetPage } from '../lib/sheet'
import { useColors } from '../theme'

/**
 * A sheet with pages of its own: what is tapped in it opens in it (`openPage`), Back steps back through them, and dragged down it all
 * goes. `base`: its address, in front of its pages'.
 */
export default function SheetStack({ base }: { base: string }) {
  const c = useColors()
  useFocusEffect(useCallback(() => sheetInFront(base), [base]))
  // While its content is swapped from outside (another vehicle tapped on the map) nothing slides: that is no step within the sheet
  const [still, setStill] = useState(false)
  useEffect(() => sheetSwaps(() => setStill(true)), [])
  useEffect(() => {
    if (!still) return
    const timer = setTimeout(() => setStill(false), 700)
    return () => clearTimeout(timer)
  }, [still])
  return (
    <SheetPage>
      <Stack screenOptions={{ headerShown: false, animation: still ? 'none' : 'slide_from_right', animationTypeForReplace: 'push', contentStyle: { backgroundColor: c.canvas } }} />
    </SheetPage>
  )
}
