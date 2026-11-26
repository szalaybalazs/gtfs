import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'

/**
 * A phone's map sheet takes a history entry, so the system Back closes it and stays on the map.
 * Selecting pushes the entry, Back removes the selection, and closing the sheet any other way goes back over it.
 */
export function useSheetHistory(enabled: boolean, selected: boolean, clear: () => void) {
  const navigate = useNavigate()
  const location = useLocation()
  const entry = !!(location.state as { card?: boolean } | null)?.card
  const had = useRef(false)
  // The entry we're stepping back over ourselves: Back lands a moment later, and something new may be selected by then
  const leaving = useRef<string | null>(null)
  useEffect(() => {
    if (!enabled || !window.matchMedia('(max-width: 767px)').matches) return
    const ours = leaving.current != null
    const popped = had.current && !entry
    had.current = entry
    if (!entry) leaving.current = null
    if (selected && popped && !ours) clear()
    else if (selected && !entry) navigate(location.pathname + location.search, { state: { card: true } })
    else if (!selected && entry && leaving.current !== location.key) {
      leaving.current = location.key
      navigate(-1)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, selected, entry, location.key])
}
