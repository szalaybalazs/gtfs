import { useIsFocused } from 'expo-router'
import { createContext, useContext, type ReactNode } from 'react'

const InFront = createContext(true)
/** Whether this page's tab is the one in front, whatever sheet or page is over it there */
export const useTabInFront = () => useContext(InFront)

/** Goes round a tab's stack */
export function TabInFront({ children }: { children: ReactNode }) {
  return <InFront.Provider value={useIsFocused()}>{children}</InFront.Provider>
}
