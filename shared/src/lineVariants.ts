/**
 * Colour variants of a line colour (colorVariants, checked by a script); timetables now use TIMETABLE_PALETTE below.
 * Works from any route colour, not a table: in OKLCH, variants are spread mainly in lightness (which survives
 * colour-blindness), with small hue shifts, gamut-mapped to sRGB by lowering chroma, and kept at 4.5:1 or more
 * against the card background of each theme. Greys, black and white give grey steps; very light colours
 * (yellow) give their darker shades in light mode.
 *
 * The iOS app has the same algorithm (app/timetable/Views/LineVariants.swift) and gives the same hex values:
 * keep the two in step. Checked numerically by web/scripts/check-line-variants.ts.
 */

/** How many distinguishable variants one colour gives; more lines of one colour cycle (with a non-colour cue). */
export const VARIANT_COUNT = 5
/** Where each variant sits in the theme's lightness range (0 = darkest), and its hue shift in degrees. */
const POSITIONS = [0.5, 0, 1, 0.25, 0.75]
const HUE_SHIFT = [0, -12, 12, -6, 6]
/** OKLab lightness range per theme: light mode needs dark text on white, dark mode light text on #1c1c1e. */
const RANGE = { light: [0.28, 0.56], dark: [0.66, 0.94] } as const
/** The card backgrounds the timetable sits on (web --color-surface, iOS secondarySystemGroupedBackground). */
export const SURFACE = { light: '#ffffff', dark: '#1c1c1e' } as const
export const MIN_CONTRAST = 4.5

type RGB = [number, number, number]

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)

export function hexToRgb(hex: string): RGB {
  let h = hex.replace('#', '').trim()
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return [0, 0, 0]
  const v = parseInt(h, 16)
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}

export function rgbToHex([r, g, b]: RGB): string {
  const c = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase()
}

/** sRGB (0..1, gamma) to OKLab. */
export function rgbToOklab([r, g, b]: RGB): RGB {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)]
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/** OKLab to linear sRGB (may be out of gamut). */
function oklabToLinear([L, a, b]: RGB): RGB {
  const cube = (x: number) => x * x * x
  const l = cube(L + 0.3963377774 * a + 0.2158037573 * b)
  const m = cube(L - 0.1055613458 * a - 0.0638541728 * b)
  const s = cube(L - 0.0894841775 * a - 1.291485548 * b)
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

const inGamut = (c: RGB) => c.every((x) => x >= -1e-7 && x <= 1 + 1e-7)

/** OKLCH to sRGB, lowering chroma (keeping lightness and hue) until it fits. */
function oklchToRgb(L: number, C: number, hDeg: number): RGB {
  const h = (hDeg * Math.PI) / 180
  const at = (c: number) => oklabToLinear([L, c * Math.cos(h), c * Math.sin(h)])
  let lin = at(C)
  if (!inGamut(lin)) {
    let lo = 0
    let hi = C
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      if (inGamut(at(mid))) lo = mid
      else hi = mid
    }
    lin = at(lo)
  }
  return lin.map((x) => toGamma(Math.min(1, Math.max(0, x)))) as RGB
}

/** WCAG relative luminance and contrast ratio. */
export function luminance(c: RGB): number {
  const [r, g, b] = c.map(toLinear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** The variants of one colour for one theme, as hex, index 0 first. */
export function colorVariants(baseHex: string, dark: boolean): string[] {
  const [, a0, b0] = rgbToOklab(hexToRgb(baseHex))
  const C0 = Math.hypot(a0, b0)
  // Greys (black, white, grey) have no hue to keep: plain grey steps
  const grey = C0 < 0.03
  const hue = grey ? 0 : (Math.atan2(b0, a0) * 180) / Math.PI
  const C = grey ? 0 : Math.max(C0, 0.08)
  const [lo, hi] = dark ? RANGE.dark : RANGE.light
  const bg = hexToRgb(dark ? SURFACE.dark : SURFACE.light)
  return POSITIONS.map((p, i) => {
    let L = lo + (hi - lo) * p
    let rgb = oklchToRgb(L, C, hue + (grey ? 0 : HUE_SHIFT[i]))
    // Keep readable on the card: step away from the background until 4.5:1
    // (checked on the colour as it will be written, after rounding to hex)
    for (let k = 0; k < 60 && contrast(hexToRgb(rgbToHex(rgb)), bg) < MIN_CONTRAST; k++) {
      L += dark ? 0.005 : -0.005
      rgb = oklchToRgb(L, C, hue + (grey ? 0 : HUE_SHIFT[i]))
    }
    return rgbToHex(rgb)
  })
}

/** The line's base number: trailing letters or snowflake dropped ("22A" -> "22"), as lineBase in timetableModifier. */
const baseOf = (shortName: string | null | undefined) => (shortName ?? '').replace(/(\p{L}+|[❄❅❆])$/u, '')

/** Bases in a stable order: by their leading number, then as text. Same order as iOS. */
export function compareBases(a: string, b: string): number {
  const na = /^\d+/.exec(a)
  const nb = /^\d+/.exec(b)
  const x = na ? parseInt(na[0], 10) : Number.MAX_SAFE_INTEGER
  const y = nb ? parseInt(nb[0], 10) : Number.MAX_SAFE_INTEGER
  if (x !== y) return x < y ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

export type LineVariant = { light: string; dark: string; cycle: number }

/**
 * The timetable's own palette: 7 hues far apart, not taken from the lines' colours (BKK colours are too close to each
 * other to tell apart as minute text). Each pair is (light, dark); every one is at least 4.5:1 on its card. Same as iOS
 * (LineVariants.palette).
 */
export const TIMETABLE_PALETTE: readonly { light: string; dark: string }[] = [
  { light: '#0B5FD6', dark: '#6BA6FF' }, // blue
  { light: '#B45309', dark: '#FFB04A' }, // orange
  { light: '#1B7F3B', dark: '#5BD17E' }, // green
  { light: '#C62828', dark: '#FF7A70' }, // red
  { light: '#7B3FC4', dark: '#C49BFF' }, // purple
  { light: '#0E7490', dark: '#4FD1E0' }, // teal
  { light: '#BE185D', dark: '#FF7EB6' }, // pink
]

/**
 * A colour for each line of a timetable, keyed by base number (22 and 22A share one): palette colours in base-number
 * order; past 7 lines they cycle and `cycle` > 0 asks for a non-colour cue.
 */
export function timetableVariants(routes: { shortName?: string | null; color?: string | null }[]): Map<string, LineVariant> {
  const bases = [...new Set(routes.map((r) => baseOf(r.shortName)))].sort(compareBases)
  const out = new Map<string, LineVariant>()
  bases.forEach((base, i) => {
    const c = TIMETABLE_PALETTE[i % TIMETABLE_PALETTE.length]
    out.set(base, { light: c.light, dark: c.dark, cycle: Math.floor(i / TIMETABLE_PALETTE.length) })
  })
  return out
}

/** The variant of this line in a map from timetableVariants. */
export const variantOf = (map: Map<string, LineVariant>, shortName: string | null | undefined) => map.get(baseOf(shortName))

/** A CSS colour following the theme (the root sets color-scheme, so light-dark() picks the right one). */
export const variantCss = (v: LineVariant) => `light-dark(${v.light}, ${v.dark})`

/** Black or white text on a variant used as a badge background, whichever contrasts more. */
export function textOn(hex: string): string {
  const c = hexToRgb(hex)
  return contrast(c, [1, 1, 1]) >= contrast(c, [0, 0, 0]) ? '#FFFFFF' : '#000000'
}

/** A badge in the variant's colour, with black or white text per theme. */
export const variantPaint = (v: LineVariant) => ({ background: variantCss(v), color: `light-dark(${textOn(v.light)}, ${textOn(v.dark)})` })
