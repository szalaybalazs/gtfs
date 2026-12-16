import { useLayoutEffect, useRef, useState } from 'react'
import type { RouteRef } from '@gone/shared/api'
import { badgeRows } from '@gone/shared/badgeRows'
import { useT } from '@gone/shared/i18n'
import { ChevronDownIcon, ChevronUpIcon } from './Icons'
import RouteBadge, { badgeWidth } from './RouteBadge'

const GAP = 4

/** Badges of several lines: as many as fit on two rows, then "+8". Where `expands`, a tap on that shows them all (as iOS's LineBadges). */
export default function LineBadges({ routes, paint, expands = false, corner = 0 }: {
  routes: RouteRef[]
  paint?: (r: RouteRef) => { background: string; color: string } | undefined
  /** Not inside a link or button: a tap there opens the row */
  expands?: boolean
  /** Room the last row leaves at its end (a header card's corner) */
  corner?: number
}) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  // A phone's card until it is measured (before the first paint)
  const [width, setWidth] = useState(311)
  const [all, setAll] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => el.clientWidth > 0 && setWidth(el.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const { rows, hidden, folds } = badgeRows(routes.map(badgeWidth), { width, gap: GAP, more: expands ? 50 : 32, last: corner, all })
  const toggle = 'flex h-6 items-center gap-0.5 px-1 text-[14px] font-semibold text-accent tabular-nums active:opacity-60'
  return (
    <div ref={ref} className="space-y-1">
      {rows.map(([from, to], i) => (
        <div key={i} className="flex gap-1">
          {routes.slice(from, to).map((r) => (
            <RouteBadge key={r.routeId} route={r} paint={paint?.(r)} />
          ))}
          {hidden > 0 && i === rows.length - 1 &&
            (expands ? (
              <button type="button" onClick={() => setAll(true)} aria-expanded={false} aria-label={`+${hidden}, ${t('stations.showAll')}`} className={toggle}>
                +{hidden}
                <ChevronDownIcon className="h-4 w-4" />
              </button>
            ) : (
              <span className="flex h-6 items-center px-1 text-[14px] font-semibold text-secondary tabular-nums">+{hidden}</span>
            ))}
        </div>
      ))}
      {folds && all && (
        <button type="button" onClick={() => setAll(false)} aria-expanded className={toggle}>
          {t('common.showLess')}
          <ChevronUpIcon className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
