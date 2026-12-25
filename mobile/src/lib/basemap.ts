import type { StyleSpecification } from '@maplibre/maplibre-react-native'
import { BASEMAP_STYLE_URL, recolourStyle } from '@gone/shared/basemapStyle'
import { useEffect, useState } from 'react'
import { useColors } from '../theme'

/**
 * The recoloured OpenFreeMap basemap (palettes in `@gone/shared/basemapStyle`), fetched once per app run. Light or dark follows
 * the app's theme (Settings, else the system's).
 */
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

/** Whether the app shows its dark theme (the theme's own label colour tells; `useColors` already applies the Settings choice) */
export function useDark() {
  return useColors().label === '#ffffff'
}

/** The recoloured style for the current theme; null while loading. On failure, the plain style URL (no recolouring). */
export function useBasemapStyle(): StyleSpecification | string | null {
  const dark = useDark()
  const key = dark ? 'dark' : 'light'
  const [style, setStyle] = useState<StyleSpecification | string | null>(recoloured[key] ?? null)
  useEffect(() => {
    let live = true
    if (recoloured[key]) setStyle(recoloured[key]!)
    fetchBase()
      .then((s) => {
        // No fading of names and icons: a vehicle that moved is a new icon to MapLibre, and blinked at every step of its way
        recoloured[key] ??= { ...recolourStyle(s, dark), transition: { duration: 0, delay: 0 } }
        if (live) setStyle(recoloured[key]!)
      })
      .catch(() => {
        if (live) setStyle((prev) => prev ?? BASEMAP_STYLE_URL)
      })
    return () => {
      live = false
    }
  }, [dark, key])
  return style
}
