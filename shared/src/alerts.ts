import { useQuery } from '@tanstack/react-query'
import { ALERTS_QUERY, gql, type Alert } from './api'
import { useT, type TFunction } from './i18n'
import { formatShortDate, formatTime, localParts } from './time'

/** Alerts (works, diversions, replacement buses) for these lines/stops, from BKK. */
export function useAlerts(routeIds: string[], stopIds: string[] = []) {
  const { locale: lang } = useT()
  const ids = { routeIds: [...routeIds].sort(), stopIds: [...stopIds].sort() }
  return useQuery({
    queryKey: ['alerts', ids, lang],
    queryFn: () => gql<{ alerts: Alert[] }>(ALERTS_QUERY, { ...ids, lang }),
    enabled: ids.routeIds.length + ids.stopIds.length > 0,
    staleTime: 5 * 60_000,
    // A page left open (Home) still learns of a new disruption; only while it is on screen
    refetchInterval: 10 * 60_000,
  })
}

function when(d: Date, t: TFunction) {
  const today = localParts(new Date()).date
  const tomorrow = localParts(new Date(Date.now() + 86_400_000)).date
  const day = localParts(d).date
  const label =
    day === today ? t('alerts.today') : day === tomorrow ? t('alerts.tomorrow') : formatShortDate(d)
  return `${label} ${formatTime(d)}`
}

/** "Nov 18 05:00 – Nov 23 00:35", "tomorrow 04:23 – …", "since …", "ongoing" */
export function alertPeriod(a: Alert, t: TFunction) {
  const now = Date.now()
  const w = (d: Date) => when(d, t)
  const start = a.start ? new Date(a.start) : null
  const end = a.end ? new Date(a.end) : null
  // Long-running notices (months/years) just read "ongoing"
  if (end && end.getTime() - now > 120 * 86_400_000)
    return start && start.getTime() > now ? t('alerts.from', { when: w(start) }) : t('alerts.ongoing')
  if (start && start.getTime() > now) return end ? `${w(start)} – ${w(end)}` : t('alerts.from', { when: w(start) })
  // Already running: show when it actually started, not "now"
  if (start) return end ? `${w(start)} – ${w(end)}` : t('alerts.since', { when: w(start) })
  return end ? t('alerts.until', { when: w(end) }) : t('alerts.ongoing')
}

/** "updated 5 min ago" within half an hour, then "updated at 12:04", "… yesterday at 12:04", "… Nov 23 at 12:04" */
export function alertUpdated(a: Alert, t: TFunction) {
  if (!a.updated) return null
  const at = new Date(a.updated)
  const minutes = Math.max(0, Math.floor((Date.now() - at.getTime()) / 60_000))
  if (minutes < 30) return minutes < 1 ? t('alerts.updatedNow') : t('alerts.updatedAgo', { n: minutes })
  const day = localParts(at).date
  const time = formatTime(at)
  if (day === localParts(new Date()).date) return t('alerts.updatedAt', { time })
  if (day === localParts(new Date(Date.now() - 86_400_000)).date) return t('alerts.updatedYesterday', { time })
  return t('alerts.updatedOn', { date: formatShortDate(at), time })
}

/** Whether any of these is in effect right now: started, and not yet over (favourites' "Disruption" tag) */
export const anyInEffect = (alerts: Alert[], now = Date.now()) =>
  alerts.some((a) => (!a.start || new Date(a.start).getTime() <= now) && (!a.end || new Date(a.end).getTime() > now))

export const isPlanned = (a: Alert, now = Date.now()) => !!a.start && new Date(a.start).getTime() > now

/** A card's second line: "planned · Nov 18 05:00 – Nov 23 00:35 · updated 5 min ago" */
export const alertCardMeta = (a: Alert, t: TFunction) =>
  [isPlanned(a) ? t('alerts.planned') : null, alertPeriod(a, t), a.updated ? alertUpdated(a, t) : null].filter(Boolean).join(' · ')

/** The detail sheet's line under the title: period and when it was updated */
export const alertSheetMeta = (a: Alert, t: TFunction) => [alertPeriod(a, t), a.updated ? alertUpdated(a, t) : null].filter(Boolean).join(' · ')

/** Ongoing first (most recently started on top), then planned (soonest first). */
export function splitAlerts(alerts: Alert[]) {
  const now = Date.now()
  const time = (a: Alert) => (a.start ? new Date(a.start).getTime() : 0)
  const ongoing = alerts.filter((a) => !isPlanned(a, now)).sort((a, b) => time(b) - time(a))
  const planned = alerts.filter((a) => isPlanned(a, now)).sort((a, b) => time(a) - time(b))
  return { ongoing, planned }
}

/**
 * Which alerts show on a page, the rest behind "more" (same rule as iOS `ServiceAlert.shown`): ongoing ones come
 * first: two show if they are all there is, otherwise only the first. Only planned ones: up to two show.
 */
export function shownAlerts(ongoing: Alert[], planned: Alert[]): Alert[] {
  if (ongoing.length === 0) return planned.length <= 2 ? planned : []
  return ongoing.length === 2 && planned.length === 0 ? ongoing : ongoing.slice(0, 1)
}

/** What a page shows of these alerts, and how many more are ongoing / planned behind the "more" banner */
export function alertsSummary(alerts: Alert[]) {
  const { ongoing, planned } = splitAlerts(alerts)
  const shown = shownAlerts(ongoing, planned)
  const shownIds = new Set(shown.map((a) => a.id))
  return {
    ongoing,
    planned,
    shown,
    moreOngoing: ongoing.filter((a) => !shownIds.has(a.id)).length,
    morePlanned: planned.filter((a) => !shownIds.has(a.id)).length,
  }
}

export type AlertBlock = { bullet: boolean; text: string }

/**
 * An alert's text as a notice (as iOS AlertDescription): paragraphs (lines joined until a blank line) and bullets
 * ("- ", "* ", "• ", "– "), each a block of its own.
 */
export function alertBlocks(text: string): AlertBlock[] {
  const blocks: AlertBlock[] = []
  let open = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const bullet = /^[-*•–] +(.*)$/.exec(line)
    if (!line) open = false
    else if (bullet) {
      blocks.push({ bullet: true, text: bullet[1] })
      open = false
    } else if (open) blocks[blocks.length - 1].text += ` ${line}`
    else {
      blocks.push({ bullet: false, text: line })
      open = true
    }
  }
  return blocks
}
