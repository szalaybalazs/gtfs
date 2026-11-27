import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import AlertDescription from './AlertDescription'
import { useDragDown } from '../lib/useDragDown'
import { ALERTS_QUERY, gql, type Alert } from '@gone/shared/api'
import { useT, type TFunction } from '@gone/shared/i18n'
import { formatShortDate, formatTime, localParts } from '@gone/shared/time'
import { ChevronIcon, CloseIcon } from './Icons'
import RouteBadge from './RouteBadge'
import { alertPageUrl } from '@gone/shared/alertUrl'

/** Alerts (works, diversions, replacement buses) for these lines/stops, from BKK. */
export function useAlerts(routeIds: string[], stopIds: string[] = []) {
  const { locale: lang } = useT()
  const ids = { routeIds: [...routeIds].sort(), stopIds: [...stopIds].sort() }
  return useQuery({
    queryKey: ['alerts', ids, lang],
    queryFn: () => gql<{ alerts: Alert[] }>(ALERTS_QUERY, { ...ids, lang }),
    enabled: ids.routeIds.length + ids.stopIds.length > 0,
    staleTime: 5 * 60_000,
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
function period(a: Alert, t: TFunction) {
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
function updated(a: Alert, t: TFunction) {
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

const isPlanned = (a: Alert, now = Date.now()) => !!a.start && new Date(a.start).getTime() > now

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

/** URL of the page listing every alert for these lines/stops. */
export const alertsUrl = (routeIds: string[], stopIds: string[] = []) => {
  const p = new URLSearchParams()
  if (routeIds.length) p.set('routes', routeIds.join(','))
  if (stopIds.length) p.set('stops', stopIds.join(','))
  return `/alerts?${p}`
}

/** One alert as a yellow banner; tap opens it. */
export function AlertCard({ alert: a, onOpen }: { alert: Alert; onOpen: () => void }) {
  const t = useT()
  return (
    <button
      type="button"
      onClick={onOpen}
      className="alert-card flex w-full items-start gap-3 rounded-2xl px-gutter py-row text-left active:opacity-80"
    >
      <span className="mt-0.5 text-lg leading-none" aria-hidden>
        ⚠︎
      </span>
      <span className="min-w-0 flex-1">
        {a.routes.length > 0 && (
          <span className="mb-1 flex flex-wrap gap-1">
            {a.routes.slice(0, 6).map((r) => (
              <RouteBadge key={r.routeId} route={r} fit />
            ))}
          </span>
        )}
        <span className="line-clamp-2 block text-[15px] leading-snug font-semibold">{a.header}</span>
        <span className="mt-0.5 block text-[13px] opacity-70">
          {[isPlanned(a) ? t('alerts.planned') : null, period(a, t), a.updated ? updated(a, t) : null].filter(Boolean).join(' · ')}
        </span>
      </span>
      <ChevronIcon className="mt-1 h-4 w-4 shrink-0 opacity-50" />
    </button>
  )
}

/** Opens an alert in the bottom sheet. */
export function useAlertSheet() {
  const [open, setOpen] = useState<Alert | null>(null)
  const sheet = open ? createPortal(<AlertSheet alert={open} onClose={() => setOpen(null)} />, document.body) : null
  return { open: setOpen, sheet }
}

/**
 * Alerts on a page: the ones `shownAlerts` picks, and a banner with how many more are ongoing / planned
 * that opens all of them in place.
 */
export default function Alerts({ routeIds, stopIds = [] }: { routeIds: string[]; stopIds?: string[] }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const query = useAlerts(routeIds, stopIds)
  const { open, sheet } = useAlertSheet()
  const alerts = query.data?.alerts ?? []
  if (alerts.length === 0) return null
  const { ongoing, planned } = splitAlerts(alerts)
  const shown = shownAlerts(ongoing, planned)
  const shownIds = new Set(shown.map((a) => a.id))
  const moreOngoing = ongoing.filter((a) => !shownIds.has(a.id)).length
  const morePlanned = planned.filter((a) => !shownIds.has(a.id)).length
  return (
    <section className="space-y-2">
      {(expanded ? [...ongoing, ...planned] : shown).map((a) => (
        <AlertCard key={a.id} alert={a} onOpen={() => open(a)} />
      ))}
      {moreOngoing + morePlanned > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
          className="alert-card flex w-full items-center gap-3 rounded-2xl px-gutter py-row text-left active:opacity-80"
        >
          <span className="min-w-0 flex-1 text-[15px] font-semibold">
            {expanded
              ? t('alerts.showLess')
              : [moreOngoing > 0 && t('alerts.moreOngoing', { n: moreOngoing }), morePlanned > 0 && t('alerts.morePlanned', { n: morePlanned })]
                  .filter(Boolean)
                  .join(' · ')}
          </span>
          <ChevronIcon className={`h-4 w-4 shrink-0 opacity-50 transition-transform ${expanded ? '-rotate-90' : 'rotate-90'}`} />
        </button>
      )}
      {sheet}
    </section>
  )
}

/**
 * The change itself, in a sheet from the bottom: its lines, title, period and
 * full text, with a link out to BKK's official page for it.
 */
function AlertSheet({ alert: a, onClose }: { alert: Alert; onClose: () => void }) {
  const t = useT()
  const { locale } = useT()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [onClose])
  const url = alertPageUrl(a.url, locale)
  const { ref, style } = useDragDown(onClose)
  return (
    <div className="fixed inset-0 z-[1150] flex items-end justify-center bg-black/30" onClick={onClose}>
      <div
        ref={ref}
        style={style}
        role="dialog"
        aria-modal="true"
        aria-label={a.header}
        className="sheet-up flex h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-canvas shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div data-handle className="relative flex touch-none items-start gap-3 border-b border-separator px-gutter pt-6 pb-3 select-none">
          <div className="absolute top-2 left-1/2 h-1.5 w-10 -translate-x-1/2 rounded-full bg-separator" aria-hidden />
          <div className="min-w-0 flex-1">
            {a.routes.length > 0 && (
              <div className="mb-1 flex flex-wrap gap-1">
                {a.routes.slice(0, 10).map((r) => (
                  <RouteBadge key={r.routeId} route={r} size="lg" fit />
                ))}
              </div>
            )}
            <h2 className="mt-2 text-2xl leading-tight font-bold">{a.header}</h2>
            <p className="mt-1 text-[15px] text-secondary">{[period(a, t), a.updated ? updated(a, t) : null].filter(Boolean).join(' · ')}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="rounded-full bg-fill p-2 active:opacity-60">
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
        {/* A plain page like the app's: the notice's own text, and a link to BKK's official page */}
        <div data-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-gutter py-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <AlertDescription text={a.description || t('alerts.noDetails')} />
          {url && (
            <a href={url} target="_blank" rel="noreferrer" className="mt-5 inline-block text-[17px] font-semibold text-accent">
              {t('alerts.openInBrowser')} ↗
            </a>
          )}
        </div>
      </div>
    </div>
  )
}
