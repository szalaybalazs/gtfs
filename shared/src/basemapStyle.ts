/**
 * Basemap: OpenFreeMap's "Liberty" vector style (free, no key, OpenStreetMap
 * data), drawn to read like Apple Maps (its colours in light are picked from a
 * screenshot of it): cream land, pale greens, streets one solid grey a shade
 * darker than the land with no borders, upright grey names, no road numbers,
 * garden pools or points of interest. One base style, two palettes, so light
 * and dark match exactly. Each app fetches the style JSON itself and hands it
 * to `recolourStyle`.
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
  major: string
  motorway: string
  path: string
  rail: string
  boundary: string
  label: string
  minorLabel: string
  /** districts, in capitals */
  area: string
  special: string
}

export const LIGHT_PALETTE: Palette = {
  land: '#f7f7ef',
  park: '#ddecd3',
  wood: '#e7f0dd',
  water: '#b9e3f5',
  waterLabel: '#6fa9c6',
  building: '#f0efe6',
  street: '#e9e8e0',
  major: '#e2e0d6',
  motorway: '#f6dfa4',
  path: '#eeede5',
  rail: '#d6d5cf',
  boundary: '#cfc6cc',
  label: '#4a4a4c',
  minorLabel: '#85858a',
  area: '#9b9b97',
  special: '#f1f0e8',
}

export const DARK_PALETTE: Palette = {
  land: '#242528',
  park: '#25362b',
  wood: '#223027',
  water: '#1d3b50',
  waterLabel: '#6f9fbe',
  building: '#2b2c30',
  street: '#3a3b40',
  major: '#45464c',
  motorway: '#6b5b30',
  path: '#313237',
  rail: '#424349',
  boundary: '#55505a',
  label: '#d8d8dc',
  minorLabel: '#98989e',
  area: '#85858b',
  special: '#2a2b2f',
}

/** The little of a MapLibre style this needs (both apps' StyleSpecification fit it) */
type StyleLike = { layers: readonly { id: string; type: string }[] }

/**
 * Layers left out: our stops and vehicles are the points of interest; streets have no borders (`casing`); road numbers are
 * black and white pictures, too loud and not made for the dark
 */
export const isDroppedLayer = (id: string) => /^poi|^airport$|^building-3d$|one_way_arrow|hatching$|^natural_earth$|casing$|shield|^park_outline$|^road_area_pattern$/.test(id)

/** Liberty, recoloured with the light or dark palette. Unknown layers keep their own colours. */
export function recolourStyle<S extends StyleLike>(style: S, dark: boolean): S {
  const p = dark ? DARK_PALETTE : LIGHT_PALETTE
  const layers = style.layers
    .filter((l) => !isDroppedLayer(l.id))
    .map((l) => {
      const from = l as { paint?: Record<string, unknown>; layout?: Record<string, unknown>; filter?: unknown }
      const paint = { ...(from.paint ?? {}) }, layout = { ...(from.layout ?? {}) }
      const more: Record<string, unknown> = {}
      const id = l.id
      const set = (key: string, value: unknown) => (paint[key] = value)
      if (l.type === 'background') set('background-color', p.land)
      else if (l.type === 'fill') {
        const fill = (color: string) => {
          set('fill-color', color)
          set('fill-opacity', 1)
          delete paint['fill-outline-color']
        }
        if (id === 'water') {
          fill(p.water)
          // (every garden's pool is in the data)
          more.filter = ['all', from.filter ?? true, ['!=', ['get', 'class'], 'swimming_pool']]
        } else if (id === 'park' || id === 'landuse_pitch' || id === 'landuse_cemetery' || id === 'landcover_grass') fill(p.park)
        else if (id === 'landcover_wood') fill(p.wood)
        else if (id === 'building') {
          // Only from close up
          fill(p.building)
          more.minzoom = 15.5
          more.maxzoom = 24
        } else if (id === 'landuse_residential') fill(p.land)
        else if (/^landuse_|^aeroway|landcover_(sand|ice|wetland)/.test(id)) fill(p.special)
      } else if (l.type === 'line') {
        if (/waterway/.test(id)) set('line-color', p.water)
        else if (/rail/.test(id)) set('line-color', p.rail)
        else if (/motorway/.test(id)) set('line-color', p.motorway)
        else if (/path_pedestrian/.test(id)) {
          // Thin and unbroken
          set('line-color', p.path)
          set('line-width', ['interpolate', ['exponential', 1.2], ['zoom'], 14, 0.6, 20, 7])
          delete paint['line-dasharray']
        } else if (/secondary|trunk|primary|link/.test(id)) set('line-color', p.major)
        else if (/minor|street|service|track/.test(id)) set('line-color', p.street)
        else if (/^aeroway/.test(id)) set('line-color', p.street)
        else if (/^boundary/.test(id)) set('line-color', p.boundary)
        if (/^tunnel/.test(id)) set('line-opacity', 0.5)
      } else if (l.type === 'symbol') {
        if (/water/.test(id)) set('text-color', p.waterLabel)
        else if (/highway-name|road/.test(id)) set('text-color', p.minorLabel)
        else if (id === 'label_other') {
          set('text-color', p.area)
          layout['text-font'] = [BASEMAP_FONT_BOLD]
          layout['text-letter-spacing'] = 0.05
        } else {
          set('text-color', p.label)
          // (a town's dot is a black picture)
          delete layout['icon-image']
        }
        // The names stand on the land's own colour
        set('text-halo-color', p.land)
      }
      return { ...l, ...more, paint, layout }
    })
  return { ...style, layers }
}
