import { useEffect, useSyncExternalStore } from 'react'
import { StyleSheet, useWindowDimensions, View, type DimensionValue } from 'react-native'
import { sheetStore } from '../../../lib/sheet'

/** The page every small sheet is drawn on (`BottomSheet` puts its content in `sheetStore`); a `formSheet` in _layout.tsx */
export default function Sheet() {
  const content = useSyncExternalStore(sheetStore.subscribe, sheetStore.get)
  const { height } = useWindowDimensions()
  // Leaving by any way (drag, Back, close): the owner hears of it
  useEffect(() => {
    const mine = sheetStore.get()
    return () => mine?.onClose()
  }, [])
  if (!content) return null
  // The sheet is as tall as its content, so a share of "the parent" means nothing here: of the screen instead
  const flat = StyleSheet.flatten(content.style) ?? {}
  const px = (v: DimensionValue | undefined) => (typeof v === 'string' && v.endsWith('%') ? (height * parseFloat(v)) / 100 : v)
  return <View style={[flat, { height: px(flat.height), maxHeight: px(flat.maxHeight), overflow: 'hidden' }]}>{content.render()}</View>
}
