// First: the shared code's storage (this file can run before the app's layout)
import '../platform'
import { openJourneySheet } from '@gone/shared/planner/activeJourney'

/**
 * Rewrites incoming links before Expo Router sees them (https://docs.expo.dev/router/advanced/native-intent/).
 * The widget's link, as on iOS: budapestgone://station?id=<stationId>&from=<stopId>&lines=a,b → /station/<id>?from=…&lines=…
 * Everything else passes through unchanged.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    // The started journey's notification: its sheet, over the home page
    if (/^(?:[a-z][\w+.-]*:\/\/)?\/?active-journey\b/i.test(path)) {
      // (after the page has changed: the sheet makes way for any new page)
      setTimeout(() => openJourneySheet(true), 500)
      return '/'
    }
    // `path` may be the whole URL (scheme included) or just the path part
    const m = /^(?:[a-z][\w+.-]*:\/\/)?\/?station\/?\?(.*)$/i.exec(path)
    if (!m) return path
    const params = new Map<string, string>()
    for (const part of m[1].split('#')[0].split('&')) {
      const [k, v = ''] = part.split('=')
      if (k) params.set(decodeURIComponent(k), decodeURIComponent(v.replace(/\+/g, ' ')))
    }
    const id = params.get('id')
    if (!id) return path
    const query = (['from', 'lines'] as const).flatMap((k) => (params.get(k) ? [`${k}=${encodeURIComponent(params.get(k)!)}`] : []))
    return `/station/${encodeURIComponent(id)}${query.length ? `?${query.join('&')}` : ''}`
  } catch {
    return path
  }
}
