import { useMemo } from 'react'
import { scheduleExits, useSchedule } from '../schedule/store'

/**
 * Which carriage and door of a metro train stops at the way out, or at the way to the next line (T-93): the `doors` of the schedule's
 * exits file (server/docs/schedule-format.md, "Doors"). Mirrored by iOS (Models/Planner/MetroDoors.swift).
 */

/** Counted from the front of the train as it goes. `place`: where it leads, when a station has several ways out */
export type DoorSpot = { car: number; door: number; place: string | null }
export type TrainPlan = {
  cars: number
  doors: number
  spots: DoorSpot[]
  /** Standing on the platform and facing the train, its front is on the right */
  frontRight: boolean
}
type Row = [stopId: string, cars: number, right: number, spots: [car: number, door: number, line: string, place?: string][]]
export type DoorsTable = { perCar: number; platforms: Map<string, Row> }

/** Null when the file has none */
export function decodeDoors(text: string): DoorsTable | null {
  const doc = JSON.parse(text) as { v: number; doors?: [number, Row[]] }
  return doc.v === 1 && doc.doors ? { perCar: doc.doors[0], platforms: new Map(doc.doors[1].map((r) => [r[0], r])) } : null
}

/** Where to stand on a metro train from one platform to another, getting off to change to the line `next` (null: to go out). Null: not known */
export function trainPlan(t: DoorsTable, from: string, to: string, next: string | null): TrainPlan | null {
  const a = t.platforms.get(from), b = t.platforms.get(to)
  if (!a || !b || a === b) return null
  const wanted = next && ['4', '6'].includes(next) ? '4-6' : next
  const change = wanted ? b[3].filter((s) => s[2] === wanted) : []
  // (at Nyugati the way to the trams is a way out too, of the other end)
  const list = change.length ? change : wanted?.startsWith('M') ? [] : b[3].filter((s) => !s[2] || s[2] === '4-6')
  if (!list.length) return null
  const several = new Set(list.map((s) => `${s[2]}|${s[3] ?? ''}`)).size > 1
  return { cars: b[1], doors: t.perCar, spots: list.map(([car, door, line, place]) => ({ car, door, place: several ? line || place || null : null })), frontRight: a[2] === 1 }
}

let held: { file: ArrayBuffer; table: DoorsTable | null } | null = null
function table(): DoorsTable | null {
  const file = scheduleExits()
  if (!file) return null
  if (held?.file !== file) {
    let table: DoorsTable | null = null
    try {
      table = decodeDoors(new TextDecoder().decode(file))
    } catch {
      // (unreadable: no doors shown)
    }
    held = { file, table }
  }
  return held.table
}

export function useTrainPlan(from: string, to: string, next: string | null): TrainPlan | null {
  const { version } = useSchedule()
  return useMemo(() => {
    const t = table()
    return t && trainPlan(t, from, to, next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, from, to, next])
}
/** What the marked doors are, in words: one line, or one per door */
export const trainWords = (p: TrainPlan, t: (key: 'plan.doorAny' | 'plan.door', vars?: Record<string, string | number>) => string): string[] =>
  p.spots.length > 2 && p.spots.every((s) => !s.place) ? [t('plan.doorAny')] : p.spots.map((s) => t('plan.door', { car: s.car, door: s.door }) + (s.place ? ` · ${s.place}` : ''))
/** The carriages or doors 1…n as drawn from left to right */
export const drawn = (n: number, p: TrainPlan) => Array.from({ length: n }, (_, i) => (p.frontRight ? n - i : i + 1))
