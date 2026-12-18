import { router } from 'expo-router'
import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import { sheetStore } from '../lib/sheet'

/**
 * A sheet from the bottom, the system's own: it opens the `/sheet` page (a `formSheet`, as tall as its content, dragged
 * down or Back to close) and leaves its content in `sheetStore` for that page to draw. Mount it to open; `onClose` is
 * called once it is gone, however it went. Inside, call `close` (not `onClose`), optionally doing something after.
 */
export default function BottomSheet({ onClose, style, children }: { onClose: () => void; style?: StyleProp<ViewStyle>; children: (close: (then?: () => void) => void) => ReactNode }) {
  const after = useRef<(() => void) | undefined>(undefined)
  const latest = useRef({ onClose, children, style })
  latest.current = { onClose, children, style }
  const gone = useRef(false)
  const close = useCallback((then?: () => void) => {
    if (gone.current) return
    after.current = then
    if (router.canGoBack()) router.back()
  }, [])
  // The page is gone (closed here, dragged down, Back): tell the owner, once
  const left = useCallback(() => {
    if (gone.current) return
    gone.current = true
    sheetStore.set(null)
    ;(after.current ?? latest.current.onClose)()
  }, [])
  useEffect(() => {
    sheetStore.set({ render: () => latest.current.children(close), style: latest.current.style, onClose: left })
    router.push('/sheet')
    return () => {
      // Unmounted by its owner while still open: take the page away too
      if (!gone.current) {
        gone.current = true
        sheetStore.set(null)
        if (router.canGoBack()) router.back()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // The owner drew again (its state changed): so does the sheet
  useEffect(() => {
    if (!gone.current && sheetStore.get()) sheetStore.set({ render: () => latest.current.children(close), style: latest.current.style, onClose: left })
  })
  return null
}
