import { router, type Href } from 'expo-router'

/** The sheet in front that has its own pages (`SheetStack`), by its address */
let sheet: string | null = null
export function sheetInFront(base: string): () => void {
  sheet = base
  return () => {
    if (sheet === base) sheet = null
  }
}

/** The pages a sheet can hold, those linked to from stops, trips and lines */
const HELD = /^\/(station|trip|stop|route|lines)\b/

/** Opens a stop, trip or line: inside the sheet it was tapped in, if in one (owner, 2026-12-25), else as a page of the tab */
export function openPage(to: string | { pathname: string; params?: Record<string, string> }) {
  const at = (path: string) => (sheet && HELD.test(path) ? sheet + path : path)
  router.push((typeof to === 'string' ? at(to) : { ...to, pathname: at(to.pathname) }) as Href)
}
