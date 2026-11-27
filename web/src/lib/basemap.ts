import type { StyleSpecification } from 'maplibre-gl'
import { useEffect, useState } from 'react'
import { BASEMAP_STYLE_URL, recolourStyle } from '@gone/shared/basemapStyle'

/**
 * Basemap: OpenFreeMap's "Liberty" style, recoloured for light/dark (palettes and recolouring in
 * `@gone/shared/basemapStyle`); this file only fetches it and follows the browser's theme.
 */
export const BASEMAP_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>'

let base: Promise<StyleSpecification> | null = null
/** One recoloured style object per theme, so re-renders never hand MapLibre a "new" style mid-load */
const recoloured: { light?: StyleSpecification; dark?: StyleSpecification } = {}
const fetchBase = () =>
  (base ??= fetch(BASEMAP_STYLE_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`basemap ${r.status}`)
      return r.json() as Promise<StyleSpecification>
    })
    .catch((e) => {
      base = null
      throw e
    }))

/** The app's current theme (forced in Settings, else the system's). */
export function isDark() {
  const forced = document.documentElement.dataset.theme
  if (forced) return forced === 'dark'
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/** The recoloured style for the app's current light/dark theme (null while loading). */
export function useBasemapStyle() {
  const [dark, setDark] = useState(isDark)
  const [style, setStyle] = useState<StyleSpecification | null>(null)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setDark(isDark())
    mq.addEventListener('change', update)
    const obs = new MutationObserver(update)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      mq.removeEventListener('change', update)
      obs.disconnect()
    }
  }, [])
  useEffect(() => {
    let live = true
    fetchBase()
      .then((s) => {
        const key = dark ? 'dark' : 'light'
        recoloured[key] ??= recolourStyle(s, dark)
        if (live) setStyle(recoloured[key]!)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [dark])
  return style
}
