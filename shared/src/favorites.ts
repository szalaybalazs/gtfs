import { platform, storage, track } from './platform'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { RouteRef } from './api'

/**
 * Favourites, kept on this device only, in one list: the order Home shows them in. Kinds:
 * - badges: the "Lines" card, a set of line badges (at most one per Home tab)
 * - lineStop: one line from one stop (its next departures)
 * - stop: a stop with all its lines and departures
 * - lines: several lines from one stop group (or one of its stops), e.g. "4 or 6 from Blaha"
 * - station: a whole stop group, as itself (no line list): opens the plain stop group page; its card shows the group's
 *   current platforms and lines (stops snapshot), the saved ones only until that is loaded
 * `tab`: the Home tab it is on; absent or unknown means the first one (see `favoritesOn`).
 */
export type Favorite = { tab?: string } & (
  | { kind: 'badges'; id: string; routes: RouteRef[] }
  | { kind: 'lineStop'; id: string; route: RouteRef; stopId: string; stationId: string; stopName: string; headsign: string | null }
  | { kind: 'stop'; id: string; stopId: string; stationId: string; name: string; headsigns: string[]; routes: RouteRef[] }
  | { kind: 'lines'; id: string; routes: RouteRef[]; stationId: string; stopIds: string[]; from: string | null; name: string; headsigns: string[] }
  | { kind: 'station'; id: string; stationId: string; name: string; stopIds: string[]; routes: RouteRef[] }
)
/** A tab on Home. The first one always exists and may have no name of its own ('': shown as `home.tab.main`). */
export type FavoriteTab = { id: string; name: string }

type Draft<K extends Favorite['kind']> = Omit<Extract<Favorite, { kind: K }>, 'id' | 'tab'>
/** What a star button saves. A `line` goes into (or out of) the Lines card. */
export type FavoriteDraft = { kind: 'line'; route: RouteRef } | Draft<'lineStop'> | Draft<'stop'> | Draft<'lines'> | Draft<'station'>

export function favoriteId(f: FavoriteDraft): string {
  if (f.kind === 'line') return `line:${f.route.routeId}`
  if (f.kind === 'lineStop') return `lineStop:${f.route.routeId}:${f.stopId}`
  if (f.kind === 'station') return `station:${f.stationId}`
  if (f.kind === 'lines') return `lines:${f.routes.map((r) => r.routeId).sort().join(',')}:${f.from ?? f.stationId}`
  return `stop:${f.stopId}`
}

const KEY = 'favorites-v2'
const TABS_KEY = 'favorite-tabs-v1'
const TAB_KEY = 'home-tab'
/** When a tab was last picked by hand (ms): `tabByPlace.ts` leaves it alone for a while */
const PICKED_KEY = 'home-tab-picked'
const picked = () => {
  try {
    storage.setItem(PICKED_KEY, String(Date.now()))
  } catch {
    // Storage unavailable: the tab still changes for this session
  }
}
const MAIN_TAB: FavoriteTab = { id: 'main', name: '' }

type State = { favorites: Favorite[]; tabs: FavoriteTab[]; tab: string }
const EMPTY: State = { favorites: [], tabs: [MAIN_TAB], tab: MAIN_TAB.id }
const listeners = new Set<() => void>()
let cache: State | null = null

const onTab = (f: { tab?: string }, tabs: FavoriteTab[]) => (tabs.some((t) => t.id === f.tab) ? f.tab! : tabs[0].id)
/** The favourites on a tab, in Home's order */
export const favoritesOn = (favorites: Favorite[], tabs: FavoriteTab[], tab: string) => favorites.filter((f) => onTab(f, tabs) === tab)

/**
 * One Lines card per tab, with each line once: where single line favourites (how they were saved before) or a second Lines
 * card (moved from another tab, or imported) are found, their lines join the tab's first one. Empty ones go.
 */
function tidy(list: (Favorite | { kind: 'line'; id: string; route: RouteRef; tab?: string })[], tabs: FavoriteTab[]): Favorite[] {
  const out: Favorite[] = []
  const cards = new Map<string, Extract<Favorite, { kind: 'badges' }>>()
  for (const f of list) {
    if (f.kind !== 'line' && f.kind !== 'badges') {
      out.push(f)
      continue
    }
    const tab = onTab(f, tabs)
    let card = cards.get(tab)
    if (!card) {
      card = { kind: 'badges', id: `badges:${tab}`, tab, routes: [] }
      cards.set(tab, card)
      out.push(card)
    }
    for (const r of f.kind === 'line' ? [f.route] : f.routes) if (!card.routes.some((x) => x.routeId === r.routeId)) card.routes.push(r)
  }
  return out.filter((f) => f.kind !== 'badges' || f.routes.length > 0)
}

type Stored = Favorite | { kind: 'line'; id: string; route: RouteRef; tab?: string }
const isRoute = (r: unknown): r is RouteRef => !!r && typeof r === 'object' && typeof (r as RouteRef).routeId === 'string'
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
/**
 * A stored or pasted entry made whole (a missing list becomes an empty one), or null when it lacks what its card needs.
 * Home reads these fields without checking, and one bad entry would break it at every start.
 */
function sound(f: unknown): Stored | null {
  if (!f || typeof f !== 'object') return null
  const x = f as Record<string, unknown>
  if (typeof x.id !== 'string') return null
  const text = (k: string) => (typeof x[k] === 'string' ? (x[k] as string) : '')
  const routes = Array.isArray(x.routes) ? x.routes.filter(isRoute) : []
  const whole = (fields: Record<string, unknown>) => ({ ...x, ...fields, tab: typeof x.tab === 'string' ? x.tab : undefined }) as Stored
  switch (x.kind) {
    case 'line':
      return isRoute(x.route) ? whole({}) : null
    case 'badges':
      return whole({ routes })
    case 'lineStop':
      return isRoute(x.route) && text('stopId') && text('stationId') ? whole({ stopName: text('stopName'), headsign: typeof x.headsign === 'string' ? x.headsign : null }) : null
    case 'stop':
      return text('stopId') && text('stationId') ? whole({ name: text('name'), headsigns: strings(x.headsigns), routes }) : null
    case 'lines':
      return text('stationId') && routes.length
        ? whole({ name: text('name'), routes, stopIds: strings(x.stopIds), headsigns: strings(x.headsigns), from: typeof x.from === 'string' ? x.from : null })
        : null
    case 'station':
      return text('stationId') ? whole({ name: text('name'), stopIds: strings(x.stopIds), routes }) : null
    default:
      return null
  }
}
const soundTab = (t: unknown): t is FavoriteTab => !!t && typeof t === 'object' && typeof (t as FavoriteTab).id === 'string' && typeof (t as FavoriteTab).name === 'string'
const soundList = (list: unknown): Stored[] => (Array.isArray(list) ? list.flatMap((f) => sound(f) ?? []) : [])

/**
 * A stored list. `ok: false` when it couldn't be read (`raw` null: storage failed) or isn't JSON (`raw`: what is there),
 * which is not the same as nothing stored: the next change must not replace the list with an empty one.
 */
function load(key: string): { ok: boolean; value: unknown; raw: string | null } {
  let raw: string | null
  try {
    raw = platform().storage.getItem(key)
  } catch {
    return { ok: false, value: null, raw: null }
  }
  if (raw == null) return { ok: true, value: null, raw }
  try {
    return { ok: true, value: JSON.parse(raw), raw }
  } catch {
    return { ok: false, value: null, raw }
  }
}

/** Set while the stored favourites or tabs couldn't be read: the lists in memory are not what the device holds */
let unread = false
let retries = 0
const RETRY_MS = 1_000
const MAX_RETRIES = 5

function fromStorage(): { state: State; ok: boolean; damaged: [string, string][] } {
  const lists = [load(TABS_KEY), load(KEY)]
  const [savedTabs, saved] = lists
  const known = Array.isArray(savedTabs.value) ? savedTabs.value.filter(soundTab) : []
  const tabs = known.length ? known : [MAIN_TAB]
  const tab = storage.getItem(TAB_KEY) ?? ''
  return {
    state: { favorites: tidy(soundList(saved.value), tabs), tabs, tab: tabs.some((t) => t.id === tab) ? tab : tabs[0].id },
    ok: lists.every((l) => l.ok),
    damaged: [TABS_KEY, KEY].flatMap((k, i) => (!lists[i].ok && lists[i].raw != null ? [[k, lists[i].raw!] as [string, string]] : [])),
  }
}

function read(): State {
  if (cache) return cache
  const { state, ok, damaged } = fromStorage()
  cache = state
  unread = !ok
  // Storage that failed (busy at start) is asked again shortly; text that isn't JSON won't get better
  if (unread && !damaged.length && retries++ < MAX_RETRIES) setTimeout(reread, RETRY_MS)
  return cache
}

function reread() {
  if (!unread) return
  const { state, ok, damaged } = fromStorage()
  if (!ok) {
    if (!damaged.length && retries++ < MAX_RETRIES) setTimeout(reread, RETRY_MS)
    return
  }
  unread = false
  cache = state
  listeners.forEach((l) => l())
}

/**
 * Before the first change after a failed read: what the device holds is read once more and the change joins it (the lists in
 * memory were empty, so a change can only have added; `tidy` joins a second Lines card to the first). Text that isn't JSON is kept under `<key>-damaged` before it is replaced.
 */
function recover(next: Partial<State>): Partial<State> {
  const { state, ok, damaged } = fromStorage()
  unread = false
  for (const [key, raw] of damaged) {
    try {
      storage.setItem(`${key}-damaged`, raw)
    } catch {
      // Nothing more to do: the change still goes ahead
    }
  }
  if (!ok && !damaged.length) return next
  const tabs = next.tabs ? [...state.tabs, ...next.tabs.filter((t) => !state.tabs.some((x) => x.id === t.id))] : state.tabs
  const favorites = next.favorites ? [...state.favorites, ...next.favorites.filter((f) => f.kind === 'badges' || !state.favorites.some((x) => x.id === f.id))] : state.favorites
  cache = { ...state, tabs, favorites }
  return { ...next, ...(next.tabs ? { tabs } : {}), ...(next.favorites ? { favorites } : {}) }
}

function write(next: Partial<State>) {
  read()
  if (unread) next = recover(next)
  const s = { ...read(), ...next }
  if (next.favorites || next.tabs) s.favorites = tidy(s.favorites, s.tabs)
  if (!s.tabs.some((t) => t.id === s.tab)) s.tab = s.tabs[0].id
  cache = s
  try {
    storage.setItem(KEY, JSON.stringify(s.favorites))
    storage.setItem(TABS_KEY, JSON.stringify(s.tabs))
    storage.setItem(TAB_KEY, s.tab)
  } catch {
    // Storage unavailable (private mode): keep the in-memory copy for this session
  }
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const newId = () => Math.random().toString(36).slice(2, 10)
const update = (id: string, change: (f: Favorite) => Favorite) => write({ favorites: read().favorites.map((f) => (f.id === id ? change(f) : f)) })

/** Changes to the favourites and tabs; also usable outside React */
export const favoriteActions = {
  state: () => read(),
  /** Star on or off. New ones go to the tab Home is on: lines into its Lines card, the rest to the end. */
  toggle(draft: FavoriteDraft) {
    const { favorites, tabs, tab } = read()
    const id = favoriteId(draft)
    const had = isSaved(favorites, id)
    track(had ? 'favorite_removed' : 'favorite_added', { kind: draft.kind })
    if (draft.kind === 'line') {
      const { routeId } = draft.route
      if (had) {
        write({ favorites: favorites.map((f) => (f.kind === 'badges' ? { ...f, routes: f.routes.filter((r) => r.routeId !== routeId) } : f)) })
      } else {
        // Joins the tab's Lines card; a first one goes on top (`tidy` merges them)
        const card: Favorite = { kind: 'badges', id: 'new', tab, routes: [draft.route] }
        const hasCard = favoritesOn(favorites, tabs, tab).some((f) => f.kind === 'badges')
        write({ favorites: hasCard ? [...favorites, card] : [card, ...favorites] })
      }
    } else write({ favorites: had ? favorites.filter((f) => f.id !== id) : [...favorites, { ...draft, id, tab } as Favorite] })
  },
  clear() {
    write({ favorites: [] })
  },
  remove(id: string) {
    const gone = read().favorites.find((f) => f.id === id)
    if (!gone) return
    track('favorite_removed', { kind: gone.kind })
    write({ favorites: read().favorites.filter((f) => f.id !== id) })
  },
  /** Puts a favourite before another one of its tab (null: last) */
  move(id: string, before: string | null) {
    const list = [...read().favorites]
    const from = list.findIndex((f) => f.id === id)
    if (from < 0 || id === before) return
    const [f] = list.splice(from, 1)
    const to = before == null ? -1 : list.findIndex((x) => x.id === before)
    list.splice(to < 0 ? list.length : to, 0, f)
    write({ favorites: list })
  },
  /** Moves a favourite to the end of another tab (a Lines card joins the one there) */
  moveToTab(id: string, tab: string) {
    const f = read().favorites.find((x) => x.id === id)
    if (f) write({ favorites: [...read().favorites.filter((x) => x.id !== id), { ...f, tab }] })
  },
  /** The lines of a Lines card, reordered or with some taken out (none: the card goes) */
  setLines(id: string, routes: RouteRef[]) {
    update(id, (f) => (f.kind === 'badges' ? { ...f, routes } : f))
  },
  /** `byHand`: the user picked it, rather than `useOpenTabByPlace` */
  selectTab(tab: string, byHand = true) {
    if (byHand) picked()
    write({ tab })
  },
  pickedAt: () => Number(storage.getItem(PICKED_KEY)) || 0,
  /** Adds a tab and switches to it */
  addTab(name: string) {
    const tab = { id: newId(), name }
    picked()
    write({ tabs: [...read().tabs, tab], tab: tab.id })
  },
  renameTab(id: string, name: string) {
    write({ tabs: read().tabs.map((t) => (t.id === id ? { ...t, name } : t)) })
  },
  /** One place to the left (-1) or right (1), or to before another tab (`before: null`: last), as iOS's two moveTab */
  moveTab(id: string, to: -1 | 1 | { before: string | null }) {
    const { tabs, favorites } = read()
    const from = tabs.findIndex((t) => t.id === id)
    if (from < 0) return
    const next = [...tabs]
    const [tab] = next.splice(from, 1)
    if (typeof to === 'number') {
      if (from + to < 0 || from + to >= tabs.length) return
      next.splice(from + to, 0, tab)
    } else {
      if (to.before === id) return
      const at = to.before == null ? -1 : next.findIndex((t) => t.id === to.before)
      next.splice(at < 0 ? next.length : at, 0, tab)
    }
    // Nothing moved (dropped where it was): nothing to store
    if (next.every((t, i) => t === tabs[i])) return
    // Those without a tab of their own are on the first one: pinned there before the first one changes
    write({ tabs: next, favorites: favorites.map((f) => ({ ...f, tab: onTab(f, tabs) })) })
  },
  /** Deletes a tab (never the last one); its favourites go to the first one left */
  removeTab(id: string) {
    const { tabs, favorites } = read()
    if (tabs.length < 2) return
    const left = tabs.filter((t) => t.id !== id)
    write({ tabs: left, favorites: favorites.map((f) => (onTab(f, tabs) === id ? { ...f, tab: left[0].id } : { ...f, tab: onTab(f, tabs) })) })
  },
  /** All favourites and tabs as JSON (to copy to another device or browser) */
  exportJson: () => JSON.stringify({ app: 'budapestgone', version: 3, tabs: read().tabs, favorites: read().favorites }),
  /**
   * Adds favourites (and their tabs) from exported JSON (the object above, or a bare list); ones already here are skipped.
   * Returns how many were added, or null if it isn't valid.
   */
  importJson(text: string): number | null {
    let data: unknown
    try {
      data = JSON.parse(text.trim())
    } catch {
      return null
    }
    const list = Array.isArray(data) ? data : (data as { favorites?: unknown })?.favorites
    if (!Array.isArray(list)) return null
    const valid = soundList(list)
    if (valid.length === 0 && list.length > 0) return null
    const { favorites, tabs } = read()
    const given = (data as { tabs?: unknown })?.tabs
    const newTabs = (Array.isArray(given) ? given : []).filter(
      (t): t is FavoriteTab => soundTab(t) && !tabs.some((x) => x.id === t.id),
    )
    const known = new Set(favorites.map((f) => f.id))
    // A Lines card always goes in: its lines join the card that is here
    const added = valid.filter((f) => f.kind === 'line' || f.kind === 'badges' || (!known.has(f.id) && (known.add(f.id), true)))
    const count = (s: Favorite[]) => s.reduce((n, f) => n + (f.kind === 'badges' ? f.routes.length : 1), 0)
    const before = count(favorites)
    if (added.length || newTabs.length) write({ tabs: [...tabs, ...newTabs], favorites: [...favorites, ...added] as Favorite[] })
    return count(read().favorites) - before
  },
}

/** Whether a star is on: `id` from `favoriteId` (a line is saved when any Lines card has it) */
const isSaved = (favorites: Favorite[], id: string) =>
  id.startsWith('line:') ? favorites.some((f) => f.kind === 'badges' && f.routes.some((r) => `line:${r.routeId}` === id)) : favorites.some((f) => f.id === id)

export function useFavorites() {
  const { favorites, tabs, tab } = useSyncExternalStore(subscribe, read, () => EMPTY)
  const has = useCallback((id: string) => isSaved(favorites, id), [favorites])
  /** The favourites of the tab Home is on */
  const shown = useMemo(() => favoritesOn(favorites, tabs, tab), [favorites, tabs, tab])
  return { favorites, tabs, tab, shown, has, ...favoriteActions }
}

/** A platform's direction(s) as one label for a saved line-from-stop ("Széll Kálmán tér" or "A / B") */
export const towardsOf = (headsigns: string[] | null | undefined) => (headsigns?.length ? headsigns.join(' / ') : null)

/** The favourites now, outside React (the Android widget reads them headless) */
export const favoritesNow = (): Favorite[] => read().favorites
