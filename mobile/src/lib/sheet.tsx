import { createContext, useContext, type ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

/**
 * What the `/sheet` page shows. Sheets are the system's own (Material's bottom sheet, through react-native-screens'
 * `formSheet`): a page of the stack, so a component that wants one (`BottomSheet`) leaves its content here and opens that
 * page, which draws it. One at a time.
 */
export type SheetContent = { render: () => ReactNode; style?: StyleProp<ViewStyle>; onClose: () => void }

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
export const SheetPage = ({ children }: { children: ReactNode }) => <InSheet.Provider value={true}>{children}</InSheet.Provider>
