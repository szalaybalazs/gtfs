import { useEffect, useRef } from 'react'
import type { Departure, RouteRef } from './api'
import { departureKey } from './departureRows'

/**
 * Names each run so it stays the same element while any of its departures does: when the first run leaves, a later run of
 * the same line keeps its own badge instead of taking over the one that left.
 */
export function useRunKeys(groups: { times: Departure[]; route: RouteRef }[]) {
  const known = useRef(new Map<string, string>())
  const taken = new Set<string>()
  const keys = groups.map((g) => {
    const first = `${g.route.routeId}#${departureKey(g.times[0])}`
    let k = g.times.map((d) => known.current.get(departureKey(d))).find((x) => x != null && !taken.has(x)) ?? first
    while (taken.has(k)) k += '+'
    taken.add(k)
    return k
  })
  useEffect(() => {
    if (groups.length) known.current = new Map(groups.flatMap((g, i) => g.times.map((d) => [departureKey(d), keys[i]] as const)))
  })
  return keys
}
