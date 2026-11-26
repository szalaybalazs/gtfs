import { useEffect } from 'react'

/**
 * Analytics events ("crumbs") for Undicat (the script is in index.html, which sets window.undicat).
 * Every call is safe when the script is blocked or hasn't loaded yet. No personal data: ids of stops/lines and counts only.
 *
 * PWA install funnel, in order (create it in the Undicat dashboard with these event names):
 *   pwa_install_available  the browser can install the app (Chrome/Edge/Android), or this is an iOS browser tab (manual "Add to Home Screen")
 *   pwa_install_prompted   the install dialog was opened (Android/desktop only)
 *   pwa_install_accepted   the person accepted it (`pwa_install_dismissed` if not)
 *   pwa_installed          the browser reports the app installed
 *   pwa_opened_standalone  first launch from the home screen / app window (the only step iOS ever reports)
 */
declare global {
  interface Window {
    undicat?: { send: (event: string, meta?: Record<string, unknown>) => unknown }
  }
  interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
  }
}

export function track(event: string, meta?: Record<string, unknown>) {
  try {
    window.undicat?.send(event, meta)
  } catch {
    // analytics must never break the app
  }
}

const once = (key: string) => {
  try {
    if (localStorage.getItem(key)) return false
    localStorage.setItem(key, '1')
  } catch {
    // no storage: send every time rather than never
  }
  return true
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

/** The install funnel's events. Call once at startup. */
export function initInstallTracking() {
  if (isStandalone()) {
    if (once('pwa-opened-v1')) track('pwa_opened_standalone')
    return
  }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
  if (ios && once('pwa-available-v1')) track('pwa_install_available', { platform: 'ios' })

  window.addEventListener('beforeinstallprompt', (e) => {
    // Kept so a future "Install" button can call prompt(); the browser's own mini-infobar is left alone
    const ev = e as BeforeInstallPromptEvent
    if (once('pwa-available-v1')) track('pwa_install_available', { platform: 'chromium' })
    ev.userChoice
      .then((c) => {
        track('pwa_install_prompted')
        track(c.outcome === 'accepted' ? 'pwa_install_accepted' : 'pwa_install_dismissed')
      })
      .catch(() => {})
  })
  window.addEventListener('appinstalled', () => track('pwa_installed'))
}

/**
 * One `search` event per finished search: sent once the text has stayed the same for a moment (not per keystroke),
 * only from 2 characters on. `scope` says which search box it was (lines, stops, stop_picker).
 */
export function useSearchTracking(text: string, scope: string) {
  useEffect(() => {
    const query = text.trim().toLowerCase().slice(0, 40)
    if (query.length < 2) return
    const id = setTimeout(() => track('search', { scope, query }), 1200)
    return () => clearTimeout(id)
  }, [text, scope])
}
