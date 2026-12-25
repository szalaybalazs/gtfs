import { useNavigation } from 'expo-router'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { RADIUS } from '../theme'

/**
 * What the `/sheet` page (`/sheet-full`: the whole height) shows. Sheets are the system's own (Material's bottom sheet, through react-native-screens'
 * `formSheet`): a page of the stack, so a component that wants one (`BottomSheet`) leaves its content here and opens that
 * page, which draws it. One at a time.
 */
export type SheetContent = { render: () => ReactNode; onClose: () => void }

let current: SheetContent | null = null
const listeners = new Set<() => void>()

export const sheetStore = {
  get: () => current,
  set(next: SheetContent | null) {
    current = next
    listeners.forEach((l) => l())
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
}

/** True inside a page shown as a sheet over the map (`sheet-station`, `sheet-trip`): its header has no back arrow or top inset */
const InSheet = createContext(false)
export const useInSheet = () => useContext(InSheet)

/**
 * The map's own copy of a sheet's first look (`map/StandIn`), up at once while the real one is made: `shown` as it stands, `taken` called
 * when the real one is there.
 */
export const standIn: { shown: boolean; taken: (() => void) | null } = { shown: false, taken: null }

export function SheetPage({ children }: { children: ReactNode }) {
  const navigation = useNavigation() as unknown as { addListener: (e: string, f: () => void) => () => void }
  // Over its stand-in it slides up unseen, then takes its place from one frame to the next
  const [unseen, setUnseen] = useState(() => standIn.shown)
  useEffect(() => {
    if (!unseen) return
    const show = () => {
      setUnseen(false)
      requestAnimationFrame(() => requestAnimationFrame(() => standIn.taken?.()))
    }
    const off = navigation.addListener('transitionEnd', show)
    // (should the end never be told)
    const timer = setTimeout(show, 1500)
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [unseen, navigation])
  return (
  <InSheet.Provider value={true}>
    {/* The page paints its own background, over the sheet's round corners */}
    <View style={{ flex: 1, opacity: unseen ? 0 : 1, overflow: 'hidden', borderTopLeftRadius: RADIUS.sheet, borderTopRightRadius: RADIUS.sheet }}>{children}</View>
  </InSheet.Provider>
  )
}

/** The same frame for the stand-in: its header as in a sheet */
export const AsSheet = ({ children }: { children: ReactNode }) => <InSheet.Provider value={true}>{children}</InSheet.Provider>
