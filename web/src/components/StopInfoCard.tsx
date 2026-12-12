import type { ReactNode } from 'react'
import { CATEGORIES, categoryOf } from '@gone/shared/categories'
import CategoryIcon from './CategoryIcon'
import type { RouteRef } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import RouteBadge from './RouteBadge'
import { variantPaint } from '@gone/shared/lineVariants'
import { useTimetableColours } from '@gone/shared/timetableView'

/**
 * Header card for a stop or stop group: name, direction, lines. The map's bottom card shows the same content (`bare`).
 * The line badges follow the timetable view's colours by themselves (shared timetableView.ts).
 * Direction matters most for telling platforms apart, so it gets its own line.
 */
export default function StopInfoCard({
  name,
  headsigns,
  routes,
  note,
  compact,
  bare,
  children,
}: {
  name: string
  headsigns?: string[]
  routes: RouteRef[]
  note?: string
  /** Many lines (a whole stop group): show the kinds of transport as pictograms instead of every badge */
  compact?: boolean
  /** Inside another card (the map's bottom card): no surface of its own, room for the close button */
  bare?: boolean
  children?: ReactNode
}) {
  const t = useT()
  // While the timetable of these lines is on screen (wherever: this page, or under the map's card), each badge takes the
  // colour its minutes have there
  const variant = useTimetableColours(routes)
  const paint = (r: RouteRef) => ((v) => v && variantPaint(v))(variant(r))
  return (
    <section className={bare ? '' : 'rounded-2xl bg-surface p-gutter'}>
      <div className={bare ? 'pr-10' : ''}>
      <h1 className="text-2xl leading-tight font-bold">{name}</h1>
      {headsigns && headsigns.length > 0 && (
        <p className="mt-1 text-[15px] text-secondary">
          {t.rich('common.towards', { to: <span className="font-medium text-label">{headsigns.join(' / ')}</span> })}
        </p>
      )}
      {/* A platform (headsigns given) where lines only arrive: say it's a terminus */}
      {headsigns && headsigns.length === 0 && routes.length > 0 && <p className="mt-1 text-[15px] text-secondary">{t('stop.terminus')}</p>}
      {note && <p className="mt-1 text-[13px] text-secondary">{note}</p>}
      </div>
      {compact && routes.length > 0 ? (
        <div className="mt-3 flex items-center gap-1.5">
          {CATEGORIES.filter((c) => routes.some((r) => categoryOf(r).key === c.key)).map((c) => (
            <CategoryIcon key={c.key} category={c} className="h-6 w-6" />
          ))}
          <span className="ml-1 text-[15px] text-secondary">{t('stop.lineCount', { n: routes.length })}</span>
        </div>
      ) : routes.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {routes.map((r) => (
            <RouteBadge key={r.routeId} route={r} paint={paint(r)} />
          ))}
        </div>
      )}
      {children}
    </section>
  )
}
