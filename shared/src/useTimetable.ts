import { useQuery } from '@tanstack/react-query'
import { createContext, createElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useActive } from './platform'
import { gql, TIMETABLE_QUERY, type Timetable } from './api'

/** Departure lists work their rows out again this often (from the device's schedule and `/realtime`; as iOS) */
export const REFRESH_MS = 10_000
/** A trip's page asks the API (a Lambda) for its times this often */
export const TRIP_REFRESH_MS = 15_000

/** Timetable for one stop on one route. Shared cache, so several components can use it. */
export function useTimetable(routeId: string, stopId: string) {
  const active = useActive()
  return useQuery({
    subscribed: active,
    queryKey: ['timetable', routeId, stopId],
    queryFn: () => gql<Timetable>(TIMETABLE_QUERY, { routeId, stopId }),
    refetchInterval: REFRESH_MS,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === routeId ? prev : undefined),
  })
}

/** One clock for every list of countdowns, so all that changes in a second is drawn once: each draw costs a weak phone 60 ms or so, however little changed */
const looks = new Set<() => void>()
let clock: ReturnType<typeof setInterval> | undefined
function everySecond(look: () => void) {
  looks.add(look)
  clock ??= setInterval(() => looks.forEach((l) => l()), 1_000)
  return () => {
    looks.delete(look)
    if (looks.size) return
    clearInterval(clock)
    clock = undefined
  }
}

/** Whether the page of a list's countdowns is in front, told to them without drawing them again (`Clock`) */
type Front = { active: boolean; told: Set<() => void> }
const FrontContext = createContext<Front | null>(null)

/**
 * Around a list of countdowns: they stop and go on with its page. Each asking by itself, a page that was covered drew every one of its
 * rows again, just as the next page was being made.
 */
export function Clock({ children }: { children: ReactNode }) {
  const active = useActive()
  const [front] = useState<Front>(() => ({ active, told: new Set() }))
  useEffect(() => {
    front.active = active
    front.told.forEach((l) => l())
  }, [front, active])
  return createElement(FrontContext.Provider, { value: front }, children)
}

/**
 * The time now, for a countdown or a list of them: looked at every second, but the component is only drawn again when what it shows
 * (`shows`, any text that differs when the picture does) has changed.
 */
export function useNowShown(shows: (now: Date) => string) {
  const [, draw] = useState(0)
  const front = useContext(FrontContext)
  // (a component is inside a `Clock` for its whole life or never, so it always calls the same hooks)
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const active = front ? null : useActive()
  const now = new Date()
  const drawn = useRef({ shows, text: '' })
  useEffect(() => {
    drawn.current = { shows, text: shows(now) }
  })
  useEffect(() => {
    const look = () => {
      const { shows, text } = drawn.current
      if (shows(new Date()) !== text) draw((n) => n + 1)
    }
    let stop: (() => void) | undefined
    const follow = () => {
      const on = front ? front.active : active
      if (!on) {
        stop?.()
        stop = undefined
      } else if (!stop) {
        // At once too (back on a page that was covered), but not for nothing: every list used to be drawn twice as it appeared
        look()
        stop = everySecond(look)
      }
    }
    follow()
    front?.told.add(follow)
    return () => {
      front?.told.delete(follow)
      stop?.()
    }
  }, [front, active])
  return now
}

export function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => new Date())
  const active = useActive()
  useEffect(() => {
    if (!active) return
    // At once too: back on a page that was covered, its clock is current
    setNow(new Date())
    const id = setInterval(() => setNow(new Date()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs, active])
  return now
}
