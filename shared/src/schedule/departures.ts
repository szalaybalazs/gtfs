import { DEPARTURES_QUERY, gql, type Departure, type Departures } from '../api'
import { cleanHeadsign, covers, scheduleDepartures } from './engine'
import { KEEP_MS, realtimeNow } from './realtime'
import { scheduleEngine, storedScheduleLoaded } from './store'

export type DeparturesVars = {
  stopIds: string[]
  routeIds?: string[] | null
  limit?: number
  hours?: number
  atLeast?: number
  after?: string | null
  arrivals?: boolean
  perLine?: number | null
}

/** The engine's own look-ahead for `atLeast` */
const LOOK_AHEAD_H = 36
/** What the stop and line pages ask for at least */
const PAGE_AT_LEAST = 10

export const departuresViaApi = (v: DeparturesVars) => gql<Departures>(DEPARTURES_QUERY, v)

/**
 * The requested stops split by who answers them: `covered` from the offline schedule, `rest` (stops it lacks or has only
 * some departures of: Volán away from Budapest) from the API. Null while the schedule isn't loaded (everything from the API).
 */
export function splitStops(stopIds: string[], after?: string | null): { covered: string[]; rest: string[] } | null {
  const engine = scheduleEngine()
  if (!engine) return null
  // Only stops the schedule has whole, and while its calendar lasts (one that has run out would answer "no departures")
  const covered = covers(engine.data, stopIds, after ? Date.parse(after) : Date.now())
  return { covered, rest: stopIds.filter((s) => !covered.includes(s)) }
}

/**
 * The part of a request the device answers itself, at once: the offline schedule for the stops it has, with whatever
 * /realtime deltas are at hand (see realtimeNow). Null when the API must answer the whole request (no schedule loaded, or
 * no stop of the request in it). `pending` settles when newer deltas have been asked for: read again then (with
 * `ask` false, so that read doesn't send another request). A failing /realtime never sends the request to the API.
 */
export function offlinePartNow(v: DeparturesVars, ask = true): { data: Departures; pending: Promise<void> | null } | null {
  const engine = scheduleEngine()
  const split = splitStops(v.stopIds, v.after)
  if (!engine || !split?.covered.length) return null
  const { rt, pending, updated } = realtimeNow(split.covered, ask, KEEP_MS)
  const look = (after = v.after) => scheduleDepartures(engine.data, engine.book, rt, { ...v, after, stopIds: split.covered }, engine.stopName)
  let local = look()
  // Nothing in the 36 hours the engine looks ahead (a line resting over a holiday): a page's list goes on to the first day with
  // departures, up to a week away, rather than say there are none. Not a favourite's row, which has no room for a date
  const start = v.after ? Date.parse(v.after) : Date.now()
  for (let h = LOOK_AHEAD_H; !local.length && (v.atLeast ?? 0) >= PAGE_AT_LEAST && h < 7 * 24; h += LOOK_AHEAD_H) local = look(new Date(start + h * 3_600_000).toISOString())
  return { data: { departures: local, updated }, pending }
}

/** The offline part now (without waiting for /realtime), or the whole request from the API when the schedule can't answer. */
export async function fetchOfflinePart(v: DeparturesVars): Promise<Departures> {
  await storedScheduleLoaded()
  return offlinePartNow(v)?.data ?? departuresViaApi(v)
}

/**
 * Both parts in one answer (for one-off lookups such as "Earlier"): the offline part, plus the API part for stops of other
 * operators. If the API part fails, the offline part alone.
 */
export async function fetchDepartures(v: DeparturesVars): Promise<Departures> {
  await storedScheduleLoaded()
  const split = splitStops(v.stopIds, v.after)
  const rest = split?.covered.length ? split.rest : []
  const [local, other] = await Promise.all([
    fetchOfflinePart(v),
    rest.length ? departuresViaApi({ ...v, stopIds: rest }).catch(() => null) : Promise.resolve(null),
  ])
  return other ? { departures: mergeDepartures([local.departures, other.departures], v) } : local
}

/**
 * Merges lists cut by the same rules (each is a superset of its share of the combined answer, so cutting the union again by
 * `limit` / `perLine` gives what one query would). Rows both lists have (the offline part fell back to the API) count once.
 * Ties are ordered by trip, the same as the engine, so rows keep their places from one refresh to the next.
 */
export function mergeDepartures(lists: Departure[][], v: DeparturesVars): Departure[] {
  const byId = new Map<string, Departure>()
  for (const list of lists) for (const d of list) {
    // By scheduled time too: a trip that calls at the stop twice (a loop) has two rows
    const id = `${d.tripId}|${d.serviceDate}|${d.stopId}|${new Date(d.departure).getTime() - (d.departureDelay ?? 0) * 1000}`
    if (!byId.has(id)) byId.set(id, d)
  }
  const all = [...byId.values()].sort(
    (a, b) => new Date(a.departure).getTime() - new Date(b.departure).getTime() || (a.tripId < b.tripId ? -1 : a.tripId > b.tripId ? 1 : 0),
  )
  const perLine = v.perLine ? Math.min(Math.max(1, v.perLine), 10) : null
  const limit = Math.min(Math.max(1, v.limit ?? 30), perLine ? 400 : 200)
  const seen = new Map<string, number>()
  const out: Departure[] = []
  for (const d of all) {
    if (out.length >= limit) break
    if (perLine) {
      const key = `${d.route?.routeId}|${cleanHeadsign(d.headsign)}`
      const n = (seen.get(key) ?? 0) + 1
      seen.set(key, n)
      if (n > perLine) continue
    }
    out.push(d)
  }
  return out
}
