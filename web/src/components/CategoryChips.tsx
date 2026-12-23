import { nearBlack } from '@gone/shared/geo'
import { useMemo } from 'react'
import type { RouteRef } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { categoryChips, onColor, type CategoryKey } from '@gone/shared/routesList'
import CategoryIcon from './CategoryIcon'

type Key = CategoryKey

/**
 * "All · Metro · Tram · …" filter chips, one look everywhere (Routes page, a
 * stop's lines). The selected type takes its lines' own badge colour (the
 * bright BKK yellow for trams) when most of its lines share one; otherwise its
 * pictogram colour (metro: every line differs).
 */
export default function CategoryChips({
  routes,
  value,
  onChange,
  keep,
}: {
  /** The lines being filtered: which types to offer, and their colours */
  routes: RouteRef[]
  value: Key | null
  onChange: (key: Key | null) => void
  /** Always offer this type (e.g. the selected one even if empty) */
  keep?: Key | null
}) {
  const t = useT()
  // Which types to offer and each one's colour: shared routesList.ts
  const chips = useMemo(() => categoryChips(routes, keep), [routes, keep])

  return (
    // Wrap onto more lines rather than scrolling sideways, so every type is visible at once
    <div className="flex flex-wrap gap-2 pb-2.5">
      <button
        type="button"
        onClick={() => onChange(null)}
        className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium outline-none focus:outline-none ${!value ? 'bg-accent text-white' : 'bg-fill text-label'}`}
      >
        {t('routes.all')}
      </button>
      {chips.map(({ category: c, color: bg, stripes }) => {
        const on = value === c.key
        const gradient = stripes ? `linear-gradient(to right, ${stripes.join(', ')})` : null
        return (
          <button
            key={c.key}
            type="button"
            onClick={() => onChange(c.key)}
            className={`flex shrink-0 items-center gap-1.5 rounded-full py-1 pr-3 pl-1.5 text-sm font-medium outline-none focus:outline-none ${on ? '' : 'bg-fill text-label'}`}
            style={on ? (gradient ? { backgroundImage: gradient, color: '#ffffff' } : { backgroundColor: bg, color: onColor(bg), boxShadow: nearBlack(bg) ? 'inset 0 0 0 1px var(--line-edge)' : undefined }) : undefined}
          >
            <CategoryIcon category={c} className="h-5 w-5" color={on ? (gradient ? '#ffffff' : onColor(bg)) : undefined} />
            {t(`category.${c.key}`)}
          </button>
        )
      })}
    </div>
  )
}
