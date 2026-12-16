// First: the shared code's storage (this file can run before the app's layout)
import '../platform'
import { activeJourney } from '@gone/shared/planner/activeJourney'
import { openJourney } from '../lib/openJourney'

/**
 * Rewrites incoming links before Expo Router sees them (https://docs.expo.dev/router/advanced/native-intent/).
 * The widget's link, as on iOS: budapestgone://station?id=<stationId>&from=<stopId>&lines=a,b → /station/<id>?from=…&lines=…
 * Everything else passes through unchanged.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    // The started journey's notification: the app as it was left, then the journey's page on top (at a cold start: over Home)
    if (/^(?:[a-z][\w+.-]*:\/\/)?\/?active-journey\b/i.test(path)) {
      setTimeout(() => activeJourney() && openJourney(), initial ? 500 : 0)
      return initial ? '/' : null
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
