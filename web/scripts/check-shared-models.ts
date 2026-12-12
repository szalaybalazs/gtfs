// Run from web/: npx esbuild scripts/check-shared-models.ts --bundle --platform=node --format=esm --outfile=/tmp/models.mjs && node /tmp/models.mjs
// Data-level test of the logic web and Android share (shared/src): a favourite's request and link (against what each app's own
// copy gave before they were merged), departure row keys and readings, the Routes page's chips, moving a tab.
import { installPlatform } from '@gone/shared/platform'
import { favoriteActions } from '@gone/shared/favorites'
import { favoritePath, favoriteRequest, type DepartureFavorite } from '@gone/shared/favoriteCard'
import { departureKey, departureReading, sameReading } from '@gone/shared/departureRows'
import { categoryChips, linesUrl, onColor, stationLinesUrl } from '@gone/shared/routesList'

const held = new Map<string, string>()
installPlatform({ storage: { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v), removeItem: (k: string) => void held.delete(k) }, track: () => {} } as any)
let failed = 0
const eq = (got: unknown, want: unknown, m: string) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(ok ? 'ok  ' : 'FAIL', m, ok ? '' : `\n   got  ${JSON.stringify(got)}\n   want ${JSON.stringify(want)}`)
}
const route = (id: string, shortName: string, type = 'BUS', color = '009EE3') => ({ routeId: id, shortName, type, color, textColor: 'FFFFFF' }) as any

// ---- favourite -> request and link: the old code of each copy, written out
const favs: DepartureFavorite[] = [
  { kind: 'lineStop', stopId: 'BKK_F01', stationId: 'G1', stopName: 'Astoria M', headsign: 'Újpest', route: route('BKK_3 0/40', '47') } as any,
  { kind: 'stop', stopId: 'BKK_F02', stationId: 'G 2', name: 'Deák', headsigns: ['A', 'B'], routes: [route('R1', '9')] } as any,
  { kind: 'lines', stationId: 'G3', name: 'Kálvin', stopIds: ['S1', 'S2'], headsigns: [], routes: [route('R1', '9'), route('R,2', '15')], from: 'S 1' } as any,
  { kind: 'lines', stationId: 'G3', name: 'Kálvin', stopIds: ['S1', 'S2'], headsigns: ['X'], routes: [route('R1', '9')] } as any,
  { kind: 'station', stationId: 'G4', name: 'Keleti', stopIds: ['S7'], headsigns: [], routes: [route('R3', '7')] } as any,
]
const id = encodeURIComponent
/** web's four cards (git HEAD) */
const oldWeb = (f: any) =>
  f.kind === 'lineStop'
    ? `/routes/${id(f.route.routeId)}?stop=${id(f.stopId)}`
    : f.kind === 'stop'
      ? `/stations/${id(f.stationId)}?from=${id(f.stopId)}`
      : f.kind === 'lines'
        ? `/stations/${id(f.stationId)}?${new URLSearchParams({ lines: f.routes.map((r: any) => r.routeId).join(','), ...(f.from ? { from: f.from } : {}) })}`
        : `/stations/${id(f.stationId)}`
/** Android's pathOf (git HEAD) */
const oldAndroid = (f: any) => {
  if (f.kind === 'lineStop') return `/route/${id(f.route.routeId)}?stop=${id(f.stopId)}`
  const station = `/station/${id(f.stationId)}`
  if (f.kind === 'stop') return `${station}?from=${id(f.stopId)}`
  if (f.kind === 'lines') return `${station}?lines=${id(f.routes.map((r: any) => r.routeId).join(','))}${f.from ? `&from=${id(f.from)}` : ''}`
  return station
}
/** The widget's request (git HEAD) */
const oldWidget = (f: any) => {
  const query = new URLSearchParams()
  if (f.kind === 'stop') query.set('from', f.stopId)
  if (f.kind === 'lines') {
    query.set('lines', f.routes.map((r: any) => r.routeId).join(','))
    if (f.from) query.set('from', f.from)
  }
  const qs = query.toString()
  return f.kind === 'lineStop' ? `budapestgone://route/${id(f.route.routeId)}?stop=${id(f.stopId)}` : `budapestgone://station/${id(f.stationId)}${qs ? `?${qs}` : ''}`
}
// The query's values, however a copy escaped them (URLSearchParams writes a space as +, encodeURIComponent as %20)
const parsed = (u: string) => [u.split('?')[0], [...new URLSearchParams(u.split('?')[1] ?? '')]]
for (const f of favs) {
  const r = favoriteRequest(f)
  eq(favoritePath(r.link, { route: '/route', station: '/station' }), oldAndroid(f), `${f.kind}: Android path as before`)
  eq(parsed(favoritePath(r.link, { route: '/routes', station: '/stations' })), parsed(oldWeb(f)), `${f.kind}: web link reads as before`)
  eq(parsed(favoritePath(r.link, { route: 'budapestgone://route', station: 'budapestgone://station' })), parsed(oldWidget(f)), `${f.kind}: widget link reads as before`)
}
eq(favs.map((f) => { const r = favoriteRequest(f); return [r.stopIds, r.routeIds, r.limit, r.title, r.towards] }), [
  [['BKK_F01'], ['BKK_3 0/40'], 8, 'Astoria M', 'Újpest'],
  [['BKK_F02'], null, 40, 'Deák', 'A / B'],
  [['S1', 'S2'], ['R1', 'R,2'], 30, 'Kálvin', null],
  [['S1', 'S2'], ['R1'], 30, 'Kálvin', 'X'],
  [['S7'], null, 40, 'Keleti', null],
], 'stops, lines, rows, title and direction per kind')

// ---- row keys: a loop line's two calls differ, a delay doesn't change the key
const dep = (over: object) => ({ tripId: 'T1', serviceDate: '20261211', stopId: 'S1', departure: '2026-12-11T10:00:00+01:00', arrival: '2026-12-11T10:00:00+01:00', departureDelay: null, ...over }) as any
eq(departureKey(dep({})) !== departureKey(dep({ departure: '2026-12-11T10:21:00+01:00' })), true, 'two calls of one trip at one stop: two keys')
eq(departureKey(dep({})), departureKey(dep({ departure: '2026-12-11T10:02:30+01:00', departureDelay: 150 })), 'a delayed row keeps its key')

// ---- the reading: the old web row and the old Android reading() agree with it
const now = new Date('2026-12-11T10:00:00+01:00')
const at = (s: number, o = {}) => departureReading(dep({ departure: new Date(now.getTime() + s * 1000).toISOString() }), now, o)
eq([at(125).value, at(125).unit, at(-3).unit, at(-3).justLeft, at(-9).last, at(-10).over, at(-10.5).over, at(-90).unit, at(-90, { fixed: true }).unit], ['2', 'unit.min', 'unit.sec', true, true, false, true, 'unit.minAgo', 'unit.minBefore'], 'countdown, just left, last second, over, left, before a chosen time')
eq([sameReading(at(125), at(124.2)), sameReading(at(125), at(119)), sameReading(at(-9.5), at(-10.5)), at(3700).far, at(3500).far], [true, false, false, 61, null], 'a tick redraws only when the text or state changes')

// ---- Routes: chips
const lines = [route('M1', 'M1', 'SUBWAY', 'FFD800'), route('M2', 'M2', 'SUBWAY', 'E41F18'), route('T4', '4', 'TRAM', 'FFD800'), route('T6', '6', 'TRAM', 'FFD800'), route('B7', '7'), route('B8', '8', 'BUS', '111111'), route('B9', '9', 'BUS', '222222')]
const chips = categoryChips(lines, 'boat')
eq(chips.map((c) => [c.category.key, c.color, c.stripes]), [['metro', '#000000', ['#FFD800', '#E41F18']], ['tram', '#FFD800', null], ['bus', '#009EE3', null], ['boat', '#2b5ba8', null]], 'chips: metro striped, tram its lines\' yellow, mixed buses the pictogram colour, the kept type offered')
eq([onColor('#FFD800'), onColor('#1C4281')], ['#000000', '#ffffff'], 'text on a chip')
eq([linesUrl(['A 1', 'B']), stationLinesUrl('/stations', 'G 1', ['A', 'B'])], ['/lines?ids=A%201,B', '/stations/G%201?lines=A,B'], 'lines links')

// ---- moveTab
held.set('favorite-tabs-v1', JSON.stringify([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }]))
held.set('favorites-v2', JSON.stringify([{ kind: 'stop', id: 'stop:S1', stopId: 'S1', stationId: 'G1', name: 'Stop', headsigns: [], routes: [] }]))
const order = () => favoriteActions.state().tabs.map((t) => t.id).join('')
const first = order()
favoriteActions.moveTab('a', { before: 'd' }); const m1 = order()
favoriteActions.moveTab('d', { before: 'b' }); const m2 = order()
favoriteActions.moveTab('b', { before: null }); const m3 = order()
favoriteActions.moveTab('c', { before: 'c' }); const m4 = order()
favoriteActions.moveTab('c', 1); const m5 = order()
favoriteActions.moveTab('d', -1); const m6 = order()
favoriteActions.moveTab('x', { before: 'a' }); const m7 = order()
eq([first, m1, m2, m3, m4, m5, m6, m7], ['abcd', 'bcad', 'dbca', 'dcab', 'dcab', 'dacb', 'dacb', 'dacb'], 'tabs: before another, last, onto itself, one step, past the end, unknown')
eq(favoriteActions.state().favorites[0].tab, 'a', 'a favourite without a tab stays on the one that was first')
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
