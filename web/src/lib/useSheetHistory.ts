import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'

/**
 * A phone's map sheet takes a history entry, so the system Back closes it and stays on the map.
 * `name`: the started journey's sheet lies over any page, a map's sheet included, whose own entry stays as it is.
 * Selecting pushes the entry, Back removes the selection, and closing the sheet any other way goes back over it.
 */
export function useSheetHistory(enabled: boolean, selected: boolean, clear: () => void, name: 'card' | 'journey' = 'card') {
  const navigate = useNavigate()
  const location = useLocation()
  const entry = !!(location.state as Record<string, unknown> | null)?.[name]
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
    else if (selected && !entry) navigate(location.pathname + location.search, { state: name === 'card' ? { card: true } : { ...(location.state as object | null), [name]: true } })
    else if (!selected && entry && leaving.current !== location.key) {
      leaving.current = location.key
      navigate(-1)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, selected, entry, location.key])
}
