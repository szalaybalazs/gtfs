/**
 * Basemap: OpenFreeMap's "Liberty" vector style (free, no key, OpenStreetMap
 * data), recoloured to read like Apple Maps: warm grey land, soft green parks,
 * light blue water, white streets, yellow motorways, no POI clutter. One base
 * style, two palettes, so light and dark match exactly. Each app fetches the
 * style JSON itself and hands it to `recolourStyle`.
 */
export const BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty'

/** The font our own map labels use: one the basemap's glyph server has */
export const BASEMAP_FONT_BOLD = 'Noto Sans Bold'

export type Palette = {
  land: string
  park: string
  wood: string
  water: string
  waterLabel: string
  building: string
  street: string
  streetCasing: string
  major: string
  majorCasing: string
  motorway: string
  motorwayCasing: string
  path: string
  rail: string
  label: string
  minorLabel: string
  halo: string
  special: string
}

export const LIGHT_PALETTE: Palette = {
  land: '#f4f2ed',
  park: '#d3ebc4',
  wood: '#c9e5b6',
  water: '#a7d3f3',
  waterLabel: '#4a7fae',
  building: '#e7e4de',
  street: '#ffffff',
  streetCasing: '#dddad3',
  major: '#ffffff',
  majorCasing: '#d2cec5',
  motorway: '#f8d878',
  motorwayCasing: '#e2b84f',
  path: '#ffffff',
  rail: '#c8c8cc',
  label: '#3a3a3c',
  minorLabel: '#6e6e73',
  halo: '#ffffff',
  special: '#ebe8e1',
}

export const DARK_PALETTE: Palette = {
  land: '#232326',
  park: '#1e3124',
  wood: '#1c2e21',
  water: '#1a3850',
  waterLabel: '#7fb2dc',
  building: '#2e2e32',
  street: '#3d3d42',
  streetCasing: '#2a2a2e',
  major: '#4a4a50',
  majorCasing: '#2f2f33',
  motorway: '#6e5d2c',
  motorwayCasing: '#4d4120',
  path: '#38383c',
  rail: '#4b4b50',
  label: '#e5e5ea',
  minorLabel: '#a1a1a6',
  halo: '#1c1c1e',
  special: '#29292d',
}

/** The little of a MapLibre style this needs (both apps' StyleSpecification fit it) */
type StyleLike = { layers: readonly { id: string; type: string }[] }

/** Layers left out: our stops and vehicles are the points of interest; 3D buildings fight the markers */
export const isDroppedLayer = (id: string) => /^poi|^airport$|^building-3d$|one_way_arrow|hatching$|^natural_earth$/.test(id)

/** Liberty, recoloured with the light or dark palette. Unknown layers keep their own colours. */
export function recolourStyle<S extends StyleLike>(style: S, dark: boolean): S {
  const p = dark ? DARK_PALETTE : LIGHT_PALETTE
  const layers = style.layers
    .filter((l) => !isDroppedLayer(l.id))
    .map((l) => {
      const paint = { ...((l as { paint?: Record<string, unknown> }).paint ?? {}) }
      const id = l.id
      const set = (key: string, value: unknown) => (paint[key] = value)
      if (l.type === 'background') set('background-color', p.land)
      else if (l.type === 'fill') {
        if (id === 'water') set('fill-color', p.water)
        else if (id === 'park' || id === 'landcover_grass' || id === 'landuse_pitch' || id === 'landuse_cemetery') {
          set('fill-color', p.park)
          delete paint['fill-outline-color']
        } else if (id === 'landcover_wood') set('fill-color', p.wood)
        else if (id === 'building') {
          set('fill-color', p.building)
          set('fill-outline-color', p.building)
        } else if (/^landuse_|^aeroway|landcover_(sand|ice|wetland)/.test(id)) set('fill-color', p.special)
      } else if (l.type === 'line') {
        if (/waterway/.test(id)) set('line-color', p.water)
        else if (id === 'park_outline') set('line-color', p.park)
        else if (/rail/.test(id)) set('line-color', p.rail)
        else if (/motorway/.test(id)) set('line-color', /casing/.test(id) ? p.motorwayCasing : p.motorway)
        else if (/path_pedestrian/.test(id)) set('line-color', /casing/.test(id) ? p.streetCasing : p.path)
        else if (/secondary|trunk|primary|link/.test(id)) set('line-color', /casing/.test(id) ? p.majorCasing : p.major)
        else if (/minor|street|service|track/.test(id)) set('line-color', /casing/.test(id) ? p.streetCasing : p.street)
        else if (/^aeroway/.test(id)) set('line-color', p.special)
        else if (/^boundary/.test(id)) set('line-color', p.minorLabel)
        if (/^tunnel/.test(id)) set('line-opacity', 0.5)
      } else if (l.type === 'symbol') {
        if (/water/.test(id)) set('text-color', p.waterLabel)
        else if (/highway-name|road/.test(id)) set('text-color', p.minorLabel)
        else set('text-color', p.label)
        set('text-halo-color', p.halo)
      }
      return { ...l, paint }
    })
  return { ...style, layers }
}

/** A trip's path gets a white casing, except a pure black line (night buses) in dark mode: there it would read as an outline */
export const tripCasingOpacity = (dark: boolean, color: string | null | undefined) => (dark && /^#?0{3}(0{3})?$/.test(color ?? '') ? 0 : 1)
