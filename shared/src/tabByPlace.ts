import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { favoriteActions, favoritesOn, useFavorites, type Favorite, type FavoriteTab } from './favorites'
import { distance } from './geo'
import { platform, storage, useActive, type Coords } from './platform'
import { snapshotStation, useStopsSnapshot } from './stopsSnapshot'

/**
 * "Switch Home tabs by place" (a setting, off by default): as the app opens or comes back to the front, Home goes to the tab
 * with the saved stop nearest to you. Mirrored by iOS (`Models/TabByPlace.swift`; keep them in step).
 * - Only stops within `TAB_NEAR_M` count; with none, Home stays where it was.
 * - A tab you picked yourself stays for `KEEP_MS`.
 * - The position must come within `WAIT_MS` of opening, so the tab never changes under you later.
 */
const KEY = 'home-tab-by-place'
export const TAB_NEAR_M = 1000
const KEEP_MS = 30 * 60_000
const WAIT_MS = 15_000

/** Where a favourite is: its stop group, or one of its stops if the group got another id since (it is the lowest stop id) */
const placeIds = (f: Favorite): string[] =>
  f.kind === 'badges' ? [] : [f.stationId, ...(f.kind === 'lines' || f.kind === 'station' ? f.stopIds : [f.stopId])]

/** The tab with the saved stop nearest to `here`, null when none is near. Equally near (the same stop on two tabs): the current one. */
export function tabNear(favorites: Favorite[], tabs: FavoriteTab[], current: string, here: Coords, at: (stopOrStationId: string) => Coords | null): string | null {
  let best: string | null = null
  let nearest = TAB_NEAR_M
  for (const tab of [...tabs].sort((a, b) => +(b.id === current) - +(a.id === current))) {
    for (const f of favoritesOn(favorites, tabs, tab.id)) {
      const p = placeIds(f).reduce<Coords | null>((found, id) => found ?? at(id), null)
      const d = p ? distance(here, p) : Infinity
      if (d < nearest || (d === nearest && !best)) [best, nearest] = [tab.id, d]
    }
  }
  return best
}

const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
const read = () => storage.getItem(KEY) === '1'

export function useTabByPlace() {
  const on = useSyncExternalStore(subscribe, read, () => false)
  const set = useCallback((next: boolean) => {
    storage.setItem(KEY, next ? '1' : '0')
    listeners.forEach((l) => l())
  }, [])
  return [on, set] as const
}

/** When the app last came to the front (opening it included) */
let opened = Date.now()
let watching = false
const openings = new Set<() => void>()

/** For the Home page: switches the tab as described above. `paused`: while the tabs are being edited. */
export function useOpenTabByPlace(paused = false) {
  const [on] = useTabByPlace()
  const { favorites, tabs, tab } = useFavorites()
  const { ready } = useStopsSnapshot()
  const active = useActive()
  const wanted = on && tabs.length > 1
  const { coords, request } = platform().useGeolocation(wanted)
  const latest = useRef(coords)
  useEffect(() => {
    latest.current = coords
  }, [coords])
  /** The opening already dealt with, and the position known before it (too old to go by) */
  const done = useRef(0)
  const before = useRef<Coords | null>(null)

  useEffect(() => {
    if (!watching) {
      watching = true
      platform().onForeground(() => {
        opened = Date.now()
        openings.forEach((l) => l())
      })
    }
    if (!wanted) return
    const again = () => {
      before.current = latest.current
      request()
    }
    openings.add(again)
    return () => void openings.delete(again)
  }, [wanted, request])

  useEffect(() => {
    if (!wanted || !ready || !coords || coords === before.current || done.current === opened) return
    done.current = opened
    if (paused || !active || Date.now() - opened > WAIT_MS || Date.now() - favoriteActions.pickedAt() < KEEP_MS) return
    const next = tabNear(favorites, tabs, tab, coords, snapshotStation)
    if (next && next !== tab) favoriteActions.selectTab(next, false)
  }, [wanted, ready, coords, paused, active, favorites, tabs, tab])
}
