import { useState } from 'react'
import AlertDescription from './AlertDescription'
import Dialog from './Dialog'
import type { Alert } from '@gone/shared/api'
import { alertCardMeta, alertSheetMeta, splitAlerts, useAlerts } from '@gone/shared/alerts'
import { useT } from '@gone/shared/i18n'
import { ChevronIcon } from './Icons'
import RouteBadge from './RouteBadge'
import { alertPageUrl } from '@gone/shared/alertUrl'

const Sign = () => (
  <span className="w-5 shrink-0 text-center text-section leading-none" aria-hidden>
    ⚠︎
  </span>
)

/** One alert as a yellow card; tap opens it. */
export function AlertCard({ alert: a, onOpen }: { alert: Alert; onOpen: () => void }) {
  const t = useT()
  return (
    <button type="button" onClick={onOpen} className="alert-card flex w-full items-start gap-2 rounded-card px-gutter list-row text-left hover:opacity-90 active:opacity-80">
      <span className="mt-1">
        <Sign />
      </span>
      <span className="min-w-0 flex-1">
        {a.routes.length > 0 && (
          <span className="mb-1 flex flex-wrap gap-1">
            {a.routes.slice(0, 6).map((r) => (
              <RouteBadge key={r.routeId} route={r} fit />
            ))}
          </span>
        )}
        <span className="line-clamp-2 block text-body font-semibold">{a.header}</span>
        <span className="block text-note opacity-70">{alertCardMeta(a, t)}</span>
      </span>
      <ChevronIcon className="mt-1 h-4 w-4 shrink-0 opacity-50" />
    </button>
  )
}

/** Opens an alert over the page: `open(alert)`, and render `dialog` somewhere on it */
export function useAlertDialog() {
  const [open, setOpen] = useState<Alert | null>(null)
  return { open: setOpen, dialog: open && <AlertDialog alert={open} onClose={() => setOpen(null)} /> }
}

/**
 * The service changes of these lines / stops as one row, right under the card of what the page is about (nothing when there
 * are none), so the stops and times under it stay where they are. A single one is named and opens at once; more are counted
 * and open in place. As on Android.
 */
export default function Alerts({ routeIds, stopIds = [] }: { routeIds: string[]; stopIds?: string[] }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const query = useAlerts(routeIds, stopIds)
  const { open, dialog } = useAlertDialog()
  const alerts = query.data?.alerts ?? []
  if (alerts.length === 0) return null
  const { ongoing, planned } = splitAlerts(alerts)
  const only = alerts.length === 1 ? alerts[0] : null
  // Which lines it is about
  const lines = [...new Map(alerts.flatMap((a) => a.routes).map((r) => [r.routeId, r])).values()]
  const both = ongoing.length > 0 && planned.length > 0
  // How many of each kind; no sum beside them (owner, 2026-12-25)
  const counts = only
    ? planned.length > 0 && t('alerts.planned')
    : [ongoing.length > 0 && t('alerts.countOngoing', { n: ongoing.length }), planned.length > 0 && t('alerts.morePlanned', { n: planned.length })].filter(Boolean).join(' · ')
  return (
    <section className="space-y-2">
      <button
        type="button"
        aria-expanded={only ? undefined : expanded}
        onClick={() => (only ? open(only) : setExpanded((e) => !e))}
        className="alert-card flex min-h-11 w-full items-center gap-2 rounded-card px-gutter list-row text-left hover:opacity-90 active:opacity-80"
      >
        <Sign />
        {/* (at a big stop they would push the title out) */}
        {lines.length > 0 && lines.length <= 3 && (
          <span className="flex shrink-0 items-center gap-1">
            {lines.map((r) => (
              <RouteBadge key={r.routeId} route={r} fit />
            ))}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-semibold">{only ? only.header : t('alerts.title')}</span>
          {/* (both kinds: beside it they cut the title short) */}
          {both && <span className="block truncate text-note opacity-70">{counts}</span>}
        </span>
        {counts && !both && <span className="shrink-0 text-note opacity-70">{counts}</span>}
        <ChevronIcon className={`h-4 w-4 shrink-0 opacity-50 transition-transform ${only ? '' : expanded ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      {expanded && [...ongoing, ...planned].map((a) => <AlertCard key={a.id} alert={a} onOpen={() => open(a)} />)}
      {dialog}
    </section>
  )
}

/** The change itself: its lines, title, period and full text, with a link out to BKK's official page for it. */
function AlertDialog({ alert: a, onClose }: { alert: Alert; onClose: () => void }) {
  const t = useT()
  const url = alertPageUrl(a.url, t.locale)
  return (
    <Dialog
      label={a.header}
      wide
      onClose={onClose}
      title={
        <>
          {a.routes.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1">
              {a.routes.slice(0, 10).map((r) => (
                <RouteBadge key={r.routeId} route={r} fit onCanvas />
              ))}
            </div>
          )}
          <h2>{a.header}</h2>
          <p className="mt-1 text-note font-normal text-secondary">{alertSheetMeta(a, t)}</p>
        </>
      }
    >
      <div className="px-2 pt-1">
        <AlertDescription text={a.description || t('alerts.noDetails')} />
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="mt-4 inline-block text-row font-semibold text-accent hover:underline">
            {t('alerts.openInBrowser')} ↗
          </a>
        )}
      </div>
    </Dialog>
  )
}
