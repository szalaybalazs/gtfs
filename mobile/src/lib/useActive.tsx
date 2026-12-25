import { useIsFocused } from 'expo-router'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

const InTurn = createContext<boolean | null>(null)

/** Whether this page is in front (`platform.useActive`); inside a `Turn`, once that one's turn has come */
export function useActive(): boolean {
  const turn = useContext(InTurn)
  // A component is inside a `Turn` for its whole life or never, so it always calls the same hooks. Inside one it must not listen
  // itself: that is what drew all of Home's cards at once
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return turn ?? useIsFocused()
}

const EVERY_MS = 32

/**
 * One of a list of things that each work when their page comes to the front or leaves it: they do so one after another (`at`: its
 * place), with room for a tap between them. All of Home's cards together took a weak phone over a second at every return to it.
 * `on`: false for those kept ready out of sight (Home's other tabs), which don't work at all.
 */
export function Turn({ at, on = true, children }: { at: number; on?: boolean; children: ReactNode }) {
  const focused = useIsFocused() && on
  const [active, setActive] = useState(focused)
  useEffect(() => {
    if (focused === active) return
    const timer = setTimeout(() => setActive(focused), (at + 1) * EVERY_MS)
    return () => clearTimeout(timer)
  }, [focused, active, at])
  return <InTurn.Provider value={active}>{children}</InTurn.Provider>
}
