import type { RouteType } from './api'

/** `routeId` and `shortName` tell Volán buses and HÉV lines apart; `kind` is the map's line-shape mark (server routeLines.ts) */
type Routeish = { type?: RouteType | null; color?: string | null; routeId?: string | null; shortName?: string | null; kind?: string | null }

/** Volán (interurban) buses: their own group, not BKK's buses */
const isRegional = (r: Routeish) => r.kind === 'regional' || (!r.kind && /^hkir_V/.test(r.routeId ?? ''))
/** HÉV lines are H5 … H9; any other rail is a MÁV / GYSEV train */
const isHev = (r: Routeish) => r.kind === 'hev' || (!r.kind && r.type === 'RAIL' && /^H/.test(r.shortName ?? ''))
const isTrain = (r: Routeish) => r.kind === 'train' || (!r.kind && r.type === 'RAIL' && !isHev(r))

/**
 * Line categories in BKK's order, with BKK's colour coding.
 * `label` is the English name; the UI shows t(`category.${key}`) (lib/i18n.ts).
 */
// Pictogram colours: BKK's palette, but tram a darker yellow than its badges (#FFD800) so the pictogram keeps contrast on white;
// highlights (e.g. the selected type chip) use the lines' own badge colour instead
export const CATEGORIES = [
  { key: 'metro', label: 'Metro', color: '#000000', test: (r: Routeish) => r.type === 'SUBWAY' },
  { key: 'tram', label: 'Tram', color: '#e8b800', test: (r: Routeish) => r.type === 'TRAM' },
  { key: 'trolley', label: 'Trolleybus', color: '#e41f18', test: (r: Routeish) => r.type === 'TROLLEYBUS' },
  { key: 'bus', label: 'Bus', color: '#009EE3', test: (r: Routeish) => r.type === 'BUS' && !isRegional(r) && !isNight(r) },
  { key: 'night', label: 'Night', color: '#000000', test: (r: Routeish) => r.type === 'BUS' && !isRegional(r) && isNight(r) },
  { key: 'boat', label: 'Boat', color: '#2b5ba8', test: (r: Routeish) => r.type === 'FERRY' },
  // HÉV is white in BKK's set: black here (white would vanish on a light card)
  { key: 'hev', label: 'HÉV', color: '#000000', test: isHev },
  // BKK has no train pictogram: its tram one, in the train blue
  { key: 'train', label: 'Train', color: '#1C4281', test: isTrain },
  { key: 'regional', label: 'Volán bus', color: '#F6AC00', test: isRegional },
] as const


export type Category = (typeof CATEGORIES)[number]

/** BKK night buses are the black ones. */
function isNight(r: Routeish) {
  const c = (r.color ?? '').replace('#', '').toLowerCase()
  return c === '000000' || c === '1e1e1e' || c === '231f20'
}

export function categoryOf(r: Routeish): Category {
  // Every line has a category: a type the feed doesn't have yet (funicular, chairlift) counts as a bus
  return CATEGORIES.find((c) => c.test(r)) ?? CATEGORIES.find((c) => c.key === 'bus')!
}

/**
 * Replacement buses ("pótlóbusz") and the rail category they stand in for.
 * BKK marks them only by route id: VP… = villamospótló (tram), MP… = metró-
 * pótló. They stay buses (blue badges); this just lets lists group them with
 * the line they replace. (TP… exists too but is used by a night bus, so it's
 * not treated as a trolleybus replacement.)
 */
export function replacesCategory(r: { routeId: string }): Category['key'] | null {
  if (/^VP/i.test(r.routeId)) return 'tram'
  if (/^MP/i.test(r.routeId)) return 'metro'
  return null
}

type Lineish = Routeish & { shortName?: string | null }

/** Sort key for a line: its category in BKK order (metro, tram, trolleybus, bus, …) */
export const categoryRank = (r: Routeish) => CATEGORIES.indexOf(categoryOf(r))

// One for every comparison: `localeCompare` makes its own each time, slow on Android
const lineNames = new Intl.Collator('hu', { numeric: true })

/** Metro first, then tram, trolleybus, bus, …; by line number within each */
export function compareLines(a: Lineish, b: Lineish) {
  return categoryRank(a) - categoryRank(b) || compareNames(a.shortName ?? '', b.shortName ?? '')
}

/** "7", "133E": nearly every name. Compared as numbers: the collator is slow on Android, and a list of all lines asks thousands of times */
const plain = new Map<string, [number, string] | null>()
function plainName(name: string) {
  let p = plain.get(name)
  if (p === undefined) {
    const m = /^(\d{1,6})([A-Z]?)$/.exec(name)
    plain.set(name, (p = m ? [Number(m[1]), m[2]] : null))
  }
  return p
}
function compareNames(a: string, b: string) {
  const x = plainName(a), y = plainName(b)
  return x && y ? x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) : lineNames.compare(a, b)
}

/**
 * Platforms in the same order, by the most important line stopping there
 * (a metro platform before a tram stop before a bus stop).
 */
export function comparePlatforms(a: { routes?: (Lineish | null)[] | null }, b: { routes?: (Lineish | null)[] | null }) {
  const best = (s: { routes?: (Lineish | null)[] | null }) => (s.routes ?? []).filter((r): r is Lineish => !!r).sort(compareLines)[0]
  const x = best(a)
  const y = best(b)
  if (!x || !y) return x ? -1 : y ? 1 : 0
  return compareLines(x, y)
}

/** A platform where lines only end (no departures): it lists lines but no "towards" directions */
export const isTerminusPlatform = (s: { headsigns?: string[] | null; routes?: unknown[] | null }) =>
  (s.headsigns ?? []).length === 0 && (s.routes ?? []).some(Boolean)
