import { useSearchParams } from 'react-router'
import { AlertCard, useAlertDialog } from '../components/Alerts'
import { splitAlerts, useAlerts, useAllAlerts } from '@gone/shared/alerts'
import NavBar from '../components/NavBar'
import SideColumn from '../components/SideColumn'
import { useT } from '@gone/shared/i18n'

/**
 * Every service change for a line / stop: what's happening now under
 * "Ongoing", then what's coming under "Planned". Opened from the
 * "N more ongoing · M planned" banner; from Settings, with no line or stop, it lists them all.
 */
export default function AlertsPage() {
  const t = useT()
  const [params] = useSearchParams()
  const list = (k: string) => (params.get(k) ?? '').split(',').filter(Boolean).slice(0, 60)
  const routes = list('routes')
  const stops = list('stops')
  const everything = routes.length + stops.length === 0
  const some = useAlerts(routes, stops)
  const all = useAllAlerts(everything)
  const query = everything ? all : some
  const { open, dialog } = useAlertDialog()
  const { ongoing, planned } = splitAlerts(query.data?.alerts ?? [])

  return (
    <div className="min-h-dvh">
      <NavBar back={{ label: t('common.back') }} title={t('alerts.title')} />
      <main className="page space-y-section pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        {query.isPending && (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-card bg-surface" />
            ))}
          </div>
        )}
        {query.isError && ongoing.length + planned.length === 0 && (
          <p className="p-5 text-center text-secondary">
            {t('alerts.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={() => query.refetch()}>
              {t('common.retry')}
            </button>
          </p>
        )}
        {query.isSuccess && ongoing.length + planned.length === 0 && <p className="p-5 text-center text-secondary">{t('alerts.none')}</p>}
        <div className={ongoing.length && planned.length ? 'two-col xl:grid-cols-2' : ''}>
        {ongoing.length > 0 && (
          <section>
            <h2 className="flex items-baseline gap-2 px-1 pb-heading text-section font-bold">
              {t('alerts.sectionOngoing')}
              <span className="text-body font-normal text-secondary">{ongoing.length}</span>
            </h2>
            <div className="space-y-2">
              {ongoing.map((a) => (
                <AlertCard key={a.id} alert={a} onOpen={() => open(a)} />
              ))}
            </div>
          </section>
        )}
        {planned.length > 0 && (
          <SideColumn>
            <h2 className="flex items-baseline gap-2 px-1 pb-heading text-section font-bold">
              {t('alerts.sectionPlanned')}
              <span className="text-body font-normal text-secondary">{planned.length}</span>
            </h2>
            <div className="space-y-2">
              {planned.map((a) => (
                <AlertCard key={a.id} alert={a} onOpen={() => open(a)} />
              ))}
            </div>
          </SideColumn>
        )}
        </div>
      </main>
      {dialog}
    </div>
  )
}
