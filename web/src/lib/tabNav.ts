import { useCallback, type MouseEvent } from 'react'
import { useNavigate } from 'react-router'
import { historyIdx } from './pageTitles'

/** History state of links to a main page (tab bar, menu): switching doesn't slide */
export const TAB_SWITCH = { tab: true }

export const standalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

/**
 * Click handler for a link to a main page. In the installed app a main page has nothing to go back to: the history is
 * wound back to its start and the page put there. In a browser tab the link works as usual (Back is the browser's).
 */
export function useTabLink() {
  const navigate = useNavigate()
  return useCallback(
    (e: MouseEvent, to: string) => {
      if (!standalone() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
      e.preventDefault()
      const go = () => {
        void navigate(to, { replace: true, state: TAB_SWITCH })
        window.scrollTo(0, 0)
      }
      const idx = historyIdx()
      if (idx <= 0) return go()
      // Added after the router's own listener, so both updates render at once: the first page never shows
      window.addEventListener('popstate', go, { once: true })
      void navigate(-idx)
    },
    [navigate],
  )
}
