import { useT } from '@gone/shared/i18n'
import { router, useNavigation } from 'expo-router'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Pressable, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { sheetStore } from '../lib/sheet'
import { RADIUS, SPACE, TAB_BAR, TYPE, useColors } from '../theme'
import { Text } from './Text'

/** The slide up, and a little */
const OPENING_MS = 400

type Close = (then?: () => void) => void
type Props = {
  onClose: () => void
  /** Its name at the top (a text, or whatever stands there); without one there is only the handle */
  title?: ReactNode | ((close: Close) => ReactNode)
  /** The whole height, whatever is in it: for texts and searches. Otherwise as tall as its content, up to 85 % */
  full?: boolean
  children: (close: Close) => ReactNode
}

/**
 * A sheet from the bottom, the system's own: it opens the `/sheet` page (a `formSheet`, dragged down or Back to close) and
 * leaves its content in `sheetStore` for that page to draw. Mount it to open; `onClose` is called once it is gone, however
 * it went. Inside, call `close` (not `onClose`), optionally doing something after. Every sheet has the same frame: handle,
 * title clear of the round corners, "Done".
 */
export default function BottomSheet(props: Props) {
  const after = useRef<(() => void) | undefined>(undefined)
  const latest = useRef(props)
  latest.current = props
  const gone = useRef(false)
  /** Sliding up: what the owner draws meanwhile waits (opening the sheet alone draws the page under it again, and with it all of this) */
  const opening = useRef(true)
  const navigation = useNavigation<{ push?: (page: string) => void }>()
  const close = useCallback<Close>((then) => {
    if (gone.current) return
    after.current = then
    if (router.canGoBack()) router.back()
  }, [])
  const show = useCallback(() => {
    // The page is gone (closed here, dragged down, Back): tell the owner, once
    const onClose = () => {
      if (gone.current) return
      gone.current = true
      sheetStore.set(null)
      ;(after.current ?? latest.current.onClose)()
    }
    sheetStore.set({ render: () => <Frame {...latest.current} close={close} />, onClose })
  }, [close])
  useEffect(() => {
    show()
    const page = latest.current.full ? 'sheet-full' : 'sheet'
    // Straight to the page: the router would work out the address first (a tenth of a second on a weak phone)
    if (navigation.push) navigation.push(page)
    else router.push(`/${page}`)
    const settled = setTimeout(() => {
      opening.current = false
      if (!gone.current && sheetStore.get()) show()
    }, OPENING_MS)
    return () => {
      clearTimeout(settled)
      // Unmounted by its owner while still open: take the page away too
      if (!gone.current) {
        gone.current = true
        // (what is in it stays until it has slid away)
        const mine = sheetStore.get()
        setTimeout(() => sheetStore.get() === mine && sheetStore.set(null), 500)
        if (router.canGoBack()) router.back()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opened once
  }, [show])
  // The owner drew again (its state changed): so does the sheet
  useEffect(() => {
    if (!opening.current && !gone.current && sheetStore.get()) show()
  })
  return null
}

function Frame({ title, full, children, close }: Props & { close: Close }) {
  const t = useT()
  const c = useColors()
  const { height } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  // A tall one starts up with its title, and its content follows at once: together they held a weak phone for half a second
  const [ready, setReady] = useState(!full)
  useEffect(() => {
    if (ready) return
    const id = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(id)
  }, [ready])
  return (
    <View style={{ flex: full ? 1 : undefined, maxHeight: full ? undefined : (height - insets.bottom - TAB_BAR) * 0.85, overflow: 'hidden', backgroundColor: c.canvas, borderTopLeftRadius: RADIUS.sheet, borderTopRightRadius: RADIUS.sheet, paddingTop: SPACE.xl }}>
      <Grabber />
      {title != null && (
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.m, paddingHorizontal: SPACE.xl, paddingTop: SPACE.xs, paddingBottom: SPACE.m }}>
          <View style={{ flex: 1, minWidth: 0 }}>{typeof title === 'string' ? <Text style={{ color: c.label, ...TYPE.title }}>{title}</Text> : typeof title === 'function' ? title(close) : title}</View>
          <Pressable onPress={() => close()} hitSlop={12} accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
            <Text style={{ color: c.accent, ...TYPE.row, lineHeight: TYPE.title.lineHeight, fontWeight: '600' }}>{t('common.done')}</Text>
          </Pressable>
        </View>
      )}
      {ready ? children(close) : null}
    </View>
  )
}

/** The handle every sheet is dragged by */
export function Grabber() {
  const c = useColors()
  return <View style={{ position: 'absolute', top: SPACE.s, alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: c.separator }} />
}
