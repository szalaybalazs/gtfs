// Run from web/: npx esbuild scripts/check-favorites-read.ts --bundle --platform=node --format=esm --outfile=/tmp/fav.mjs && for s in none busy damaged late; do node /tmp/fav.mjs $s || break; done
// Data-level test of "a failed read of the favourites must not end in an empty list being stored" (shared/src/favorites.ts).
// One scenario per run: the module keeps its list in memory.
import { installPlatform } from '@gone/shared/platform'
import { favoriteActions } from '@gone/shared/favorites'

const scenario = process.argv[2]
const KEY = 'favorites-v2'
const stop = (n: number) => ({ kind: 'stop', id: `stop:S${n}`, stopId: `S${n}`, stationId: `G${n}`, name: `Stop ${n}`, headsigns: [], routes: [] })
const held = new Map<string, string>([[KEY, JSON.stringify([stop(1), stop(2)])]])
if (scenario === 'none') held.clear()
if (scenario === 'damaged') held.set(KEY, '[{"kind":"stop","id":"stop:S1"')
// busy: the first reads fail; late: they fail until the clock passes 500 ms
const t0 = Date.now()
let failing = scenario === 'busy' ? 2 : 0
const fails = () => (scenario === 'late' ? Date.now() - t0 < 500 : failing-- > 0)

installPlatform({
  storage: {
    getItem: (k: string) => {
      if (fails()) throw new Error('storage busy')
      return held.get(k) ?? null
    },
    setItem: (k: string, v: string) => void held.set(k, v),
    removeItem: (k: string) => void held.delete(k),
  },
  track: () => {},
} as any)

const assert = (c: boolean, m: string) => {
  if (!c) {
    console.log('FAIL', `[${scenario}]`, m)
    process.exit(1)
  } else console.log('ok  ', `[${scenario}]`, m)
}
const ids = () => (JSON.parse(held.get(KEY) ?? '[]') as { id: string }[]).map((f) => f.id).join(',')
const add = () => favoriteActions.toggle({ kind: 'stop', stopId: 'S3', stationId: 'G3', name: 'Stop 3', headsigns: [], routes: [] })

if (scenario === 'none') {
  assert(favoriteActions.state().favorites.length === 0, 'nothing stored reads as an empty list')
  add()
  assert(ids() === 'stop:S3', 'and the first favourite is stored')
} else if (scenario === 'busy') {
  assert(favoriteActions.state().favorites.length === 0, 'a failed read shows an empty list')
  add()
  assert(ids() === 'stop:S1,stop:S2,stop:S3', `the change joins what the device holds (${ids()})`)
  assert(favoriteActions.state().favorites.length === 3, 'and the list in memory has all three')
} else if (scenario === 'damaged') {
  assert(favoriteActions.state().favorites.length === 0, 'text that is not JSON shows an empty list')
  const raw = held.get(KEY)!
  add()
  assert(held.get(`${KEY}-damaged`) === raw, 'the damaged text is kept aside before it is replaced')
  assert(ids() === 'stop:S3', 'and the new list is stored')
} else if (scenario === 'late') {
  assert(favoriteActions.state().favorites.length === 0, 'a failed read shows an empty list')
  await new Promise((r) => setTimeout(r, 1300))
  assert(favoriteActions.state().favorites.length === 2, 'storage is asked again and the list appears')
  assert(ids() === 'stop:S1,stop:S2', 'nothing was written meanwhile')
} else {
  console.log('scenario: none | busy | damaged | late')
  process.exit(1)
}
