/**
 * Numeric check of the timetable's line colour variants (src/lib/lineVariants.ts), over many base colours:
 * every variant reaches 4.5:1 on the card in its theme, and the variants of one colour stay apart (OKLab deltaE)
 * for normal vision and under simulated deuteranopia and protanopia (Machado et al. 2009, severity 1).
 * Run: node --experimental-strip-types scripts/check-line-variants.ts [--dump]
 * --dump prints base -> variants as JSON lines, for comparing with the iOS port.
 */
import { colorVariants, contrast, hexToRgb, MIN_CONTRAST, rgbToOklab, SURFACE } from '../src/lib/lineVariants.ts'

type RGB = [number, number, number]
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)
const MACHADO: Record<string, number[][]> = {
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
}
const simulate = (c: RGB, m: number[][] | null): RGB => {
  if (!m) return c
  const l = c.map(lin)
  return m.map((row) => gam(Math.min(1, Math.max(0, row[0] * l[0] + row[1] * l[1] + row[2] * l[2])))) as RGB
}
const deltaE = (a: RGB, b: RGB) => {
  const [x, y] = [rgbToOklab(a), rgbToOklab(b)]
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}

// A grid over sRGB plus the edge cases and BKK's own colours
const bases: string[] = ['#000000', '#FFFFFF', '#808080', '#FFFF00', '#FFD800', '#009EE3', '#E41F18', '#1E1E1E', '#5E2D91', '#00FF00', '#00FFFF', '#FF00FF']
const steps = [0, 51, 102, 153, 204, 255]
for (const r of steps) for (const g of steps) for (const b of steps) bases.push('#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase())

if (process.argv.includes('--dump')) {
  for (const b of bases) console.log(JSON.stringify([b, colorVariants(b, false), colorVariants(b, true)]))
  process.exit(0)
}

let worstContrast = Infinity
const worstDelta: Record<string, { d: number; base: string }> = {}
let failures = 0
for (const base of bases) {
  for (const dark of [false, true]) {
    const vs = colorVariants(base, dark).map(hexToRgb)
    const bg = hexToRgb(dark ? SURFACE.dark : SURFACE.light)
    for (const v of vs) {
      const c = contrast(v, bg)
      worstContrast = Math.min(worstContrast, c)
      if (c < MIN_CONTRAST - 1e-9) failures++
    }
    for (const [name, m] of [['normal', null], ['deuteranopia', MACHADO.deuteranopia], ['protanopia', MACHADO.protanopia]] as const) {
      const sim = vs.map((v) => simulate(v, m))
      for (let i = 0; i < sim.length; i++)
        for (let j = i + 1; j < sim.length; j++) {
          const d = deltaE(sim[i], sim[j])
          const key = `${name} ${dark ? 'dark' : 'light'}`
          if (!worstDelta[key] || d < worstDelta[key].d) worstDelta[key] = { d, base }
        }
    }
  }
}
console.log(`${bases.length} base colours x 2 themes`)
console.log(`lowest contrast on the card: ${worstContrast.toFixed(2)}:1 (target ${MIN_CONTRAST}), failures: ${failures}`)
for (const [k, v] of Object.entries(worstDelta)) console.log(`min pairwise OKLab deltaE, ${k}: ${v.d.toFixed(3)} (base ${v.base})`)
const MIN_DELTA = 0.04
const bad = Object.values(worstDelta).filter((v) => v.d < MIN_DELTA).length
if (failures || bad) {
  console.log(`FAIL (deltaE target ${MIN_DELTA})`)
  process.exit(1)
}
console.log(`OK (deltaE target ${MIN_DELTA})`)
