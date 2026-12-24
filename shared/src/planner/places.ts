import { useSyncExternalStore } from 'react'
import type { RouteRef } from '../api'
import { storage } from '../platform'

/**
 * What the journey planner's form holds (shared by web and Android): the two ends, the time, the walking speed setting and
 * the places picked lately. No DOM.
 */

/** `detail`: the street or town under an address or a place found by name (see placeSearch.ts) */
export type PlanPlace = { name: string; detail?: string; lat: number; lon: number; stationId?: string }
/** 'here' = the device's position, resolved by the app when planning */
export type PlanEnd = PlanPlace | 'here' | null
export type PlanMode = 'now' | 'depart' | 'arrive'
/** The vehicle you are on, as a journey's start (T-81) */
export type PlanVehicle = { tripId: string; /** YYYY-MM-DD */ serviceDate: string; route: RouteRef; headsign: string | null }
export type PlanForm = { /** in place of `from`, and always now (Android; iOS has its own) */ vehicle: PlanVehicle | null; /** the place to go is still to be asked for: the page opens its picker */ asksTo: boolean;  from: PlanEnd; to: PlanEnd; mode: PlanMode; /** ms, for 'depart' and 'arrive' */ at: number | null }

const makeStore = <T,>(initial: () => T) => {
  let value: T | undefined
  const listeners = new Set<() => void>()
  const get = () => (value === undefined ? (value = initial()) : value)
  return {
    get,
    set: (v: T) => {
      value = v
      listeners.forEach((l) => l())
    },
    use: () =>
      useSyncExternalStore(
        (l) => {
          listeners.add(l)
          return () => listeners.delete(l)
        },
        get,
        get,
      ),
  }
}

// ---- The form: kept for the visit, so coming back from a journey finds it as it was

const form = makeStore<PlanForm>(() => ({ vehicle: null, asksTo: false, from: 'here', to: null, mode: 'now', at: null }))
export const setPlanForm = (patch: Partial<PlanForm>) => form.set({ ...form.get(), ...patch })
export const usePlanForm = () => form.use()
/** From the vehicle you are on: now, to where the form already says, if that is a place */
export function planFrom(vehicle: PlanVehicle) {
  const to = form.get().to === 'here' ? null : form.get().to
  setPlanForm({ vehicle, mode: 'now', at: null, to, asksTo: !to })
}

// ---- Walking speed (setting `walk-kmh`)

export const WALK_SPEEDS = [4, 5, 6, 7] as const
export type WalkKmh = (typeof WALK_SPEEDS)[number]
const WALK_KEY = 'walk-kmh'
const walk = makeStore<WalkKmh>(() => {
  const v = Number(storage.getItem(WALK_KEY))
  return (WALK_SPEEDS as readonly number[]).includes(v) ? (v as WalkKmh) : 5
})
export function setWalkKmh(v: WalkKmh) {
  try {
    storage.setItem(WALK_KEY, String(v))
  } catch {
    // Storage unavailable: kept for this visit only
  }
  walk.set(v)
}
export const useWalkKmh = () => walk.use()
export const walkKmhNow = () => walk.get()

// ---- Places picked lately (`plan-recent`, newest first)

const RECENT_KEY = 'plan-recent'
const RECENT_MAX = 8
const recent = makeStore<PlanPlace[]>(() => {
  try {
    const list = JSON.parse(storage.getItem(RECENT_KEY) ?? '[]') as PlanPlace[]
    return Array.isArray(list) ? list.filter((p) => p && typeof p.name === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lon)).slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
})
export const samePlace = (a: PlanPlace, b: PlanPlace) => (a.stationId && b.stationId ? a.stationId === b.stationId : a.name === b.name && a.lat === b.lat && a.lon === b.lon)
export function addRecentPlace(p: PlanPlace) {
  const list = [p, ...recent.get().filter((o) => !samePlace(o, p))].slice(0, RECENT_MAX)
  try {
    storage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    // Storage unavailable
  }
  recent.set(list)
}
export const useRecentPlaces = () => recent.use()

// ---- Saved places (`plan-saved`, T-94): Home, there from the start and empty until it is given an address, and any others you name

export const HOME = 'home'
/** `name`: '' for Home, which is called so in each language */
export type SavedPlace = { id: string; name: string; place: PlanPlace }
const SAVED_KEY = 'plan-saved'
const saved = makeStore<SavedPlace[]>(() => {
  try {
    const list = JSON.parse(storage.getItem(SAVED_KEY) ?? '[]') as SavedPlace[]
    return Array.isArray(list) ? list.filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && typeof s.place?.name === 'string' && Number.isFinite(s.place.lat) && Number.isFinite(s.place.lon)) : []
  } catch {
    return []
  }
})
function putSaved(list: SavedPlace[]) {
  // Home first, the others as they were added
  const sorted = [...list.filter((s) => s.id === HOME), ...list.filter((s) => s.id !== HOME)]
  try {
    storage.setItem(SAVED_KEY, JSON.stringify(sorted))
  } catch {
    // Storage unavailable: kept for this visit only
  }
  saved.set(sorted)
}
export const useSavedPlaces = () => saved.use()
export const savedPlaces = () => saved.get()
export const savedPlace = (id: string) => saved.get().find((s) => s.id === id)
/** `id` null: a new one. Of one already there the address changes. Returns it */
export function savePlace(id: string | null, name: string, place: PlanPlace): SavedPlace {
  const old = id && savedPlace(id)
  const now: SavedPlace = { id: id ?? `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, name: old ? old.name : name, place }
  putSaved(old ? saved.get().map((s) => (s.id === now.id ? now : s)) : [...saved.get(), now])
  return now
}
export const renamePlace = (id: string, name: string) => putSaved(saved.get().map((s) => (s.id === id ? { ...s, name } : s)))
export const removePlace = (id: string) => putSaved(saved.get().filter((s) => s.id !== id))
/** As an end of a journey: under its own name, the address beside it. `home`: what Home is called */
export const savedEnd = (s: SavedPlace, home: string): PlanPlace => ({ ...s.place, name: s.id === HOME ? home : s.name, detail: s.place.name })
/** The way there at once: now, from where you are (or the vehicle you are on) */
export const planTo = (s: SavedPlace, home: string) => setPlanForm({ from: 'here', to: savedEnd(s, home), mode: 'now', at: null, asksTo: false })
