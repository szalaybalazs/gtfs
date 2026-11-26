/**
 * Pull to refresh in the browser reloads the page. After a reload, each kind of request asks the server for fresh realtime
 * data (`fresh=1`) for a few seconds from its first one, however late that comes on a slow load.
 */
const FRESH_FOR_MS = 5_000
/** Later than this after the reload, a first request is no longer part of it */
const LATEST_MS = 60_000
const reloaded = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload'
const first = new Map<string, number>()

export function wantsFresh(kind: 'graphql' | 'realtime') {
  const now = performance.now()
  if (!reloaded || now > LATEST_MS) return false
  if (!first.has(kind)) first.set(kind, now)
  return now - first.get(kind)! < FRESH_FOR_MS
}
