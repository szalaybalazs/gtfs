import { useIsFocused, useNavigation } from 'expo-router'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useTabInFront } from './tabInFront'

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

/**
 * Goes round the Map tab's map: it is live as long as it is in sight, with a sheet over it too. And it isn't told that a page has come
 * over it unless that hides it: drawing the whole map again for that held the sheet up.
 */
export function InSight({ children }: { children: ReactNode }) {
  const tab = useTabInFront()
  const navigation = useNavigation() as unknown as { addListener: (e: 'state', f: (e: { data: { state: { routes: { name: string }[] } } }) => void) => () => void }
  const [seen, setSeen] = useState(true)
  useEffect(() => navigation.addListener('state', (e) => {
    const { routes } = e.data.state
    setSeen(routes.slice(1).every((r) => r.name.startsWith('sheet')))
  }), [navigation])
  return <InTurn.Provider value={tab && seen}>{children}</InTurn.Provider>
}
