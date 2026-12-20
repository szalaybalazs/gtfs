import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import NavBar from '../components/NavBar'
import CategoryIcon from '../components/CategoryIcon'
import CategoryChips from '../components/CategoryChips'
import SearchInput from '../components/SearchInput'
import { type RouteSummary } from '@gone/shared/api'
import RouteBadge from '../components/RouteBadge'
import { CATEGORIES } from '@gone/shared/categories'
import { BEST_MATCHES, linesUrl, useRoutesList } from '@gone/shared/routesList'
import RouteTile from '../components/RouteTile'
import { useT } from '@gone/shared/i18n'


export default function RoutesPage() {
  const t = useT()
  const [params, setParams] = useSearchParams()
  const search = params.get('q') ?? ''
  const category = CATEGORIES.find((c) => c.key === params.get('type')) ?? null
  const navigate = useNavigate()
  // Long-press a line to start picking several, then see their shared stops
  const [selected, setSelected] = useState<RouteSummary[]>([])
  const selecting = selected.length > 0
  const isSelected = (id: string) => selected.some((r) => r.routeId === id)
  const toggle = (route: RouteSummary) =>
    setSelected((list) => (list.some((r) => r.routeId === route.routeId) ? list.filter((r) => r.routeId !== route.routeId) : [...list, route]))
  const tile = (route: RouteSummary) => (
    <RouteTile route={route} selecting={selecting} selected={isSelected(route.routeId)} onSelect={() => toggle(route)} />
  )

  const setParam = (key: string, value: string | null) =>
    setParams(
      (p) => {
        if (value) p.set(key, value)
        else p.delete(key)
        return p
      },
      { replace: true },
    )

  // Every line, cut to the chosen type and the search, and grouped in BKK's order: shared routesList.ts
  const { all: allRoutes, query, pending, error, routes, groups, searching } = useRoutesList(search, category?.key ?? null)

  return (
    <div className="min-h-dvh">
      <NavBar
        title={t('nav.routes')}
        menu
      >
        <div className="pb-2">
          <SearchInput scope="lines" value={search} onChange={(v) => setParam('q', v || null)} />
        </div>
        <CategoryChips routes={allRoutes} value={category?.key ?? null} keep={category?.key ?? null} onChange={(k) => setParam('type', k)} />
      </NavBar>

      <main className="mx-auto max-w-2xl pb-[env(safe-area-inset-bottom)]">
        {error && (
          <p className="p-6 text-center text-secondary">
            {t('routes.loadError')}{' '}
            <button type="button" className="text-accent" onClick={() => query.refetch()}>
              {t('common.retry')}
            </button>
          </p>
        )}

        {searching && (
          <section className="px-gutter pt-section">
            <h2 className="pb-2 text-xl font-bold">{t('routes.bestMatches')}</h2>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
              {routes.slice(0, BEST_MATCHES).map((route) => (
                <li key={route.routeId}>{tile(route)}</li>
              ))}
            </ul>
          </section>
        )}
        {!searching && groups.map(({ category: c, routes: list, replacements }) => (
          <section key={c.key} className="px-gutter pt-section">
            <h2 className="flex items-center gap-2 pb-2 text-xl font-bold">
              <CategoryIcon category={c} className="h-7 w-7" />
              {t(`category.${c.key}`)}
              <span className="text-[15px] font-normal text-secondary">{list.length}</span>
            </h2>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
              {list.map((route) => (
                <li key={route.routeId}>{tile(route)}</li>
              ))}
            </ul>
            {replacements.length > 0 && (
              <>
                {/* Pótlóbuszok: blue bus tiles, under the tram/metro lines they stand in for */}
                <h3 className="pt-4 pb-2 text-[15px] font-semibold text-secondary">
                  {t('routes.replacements')} <span className="font-normal">{replacements.length}</span>
                </h3>
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
                  {replacements.map((route) => (
                    <li key={route.routeId}>{tile(route)}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        ))}

        {pending ? (
          // Tile-shaped placeholder: the grid appears in one go when the lines arrive
          <section className="px-gutter pt-section">
            <div className="mb-3 h-7 w-32 animate-pulse rounded-md bg-fill" />
            <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
              {Array.from({ length: 24 }, (_, i) => (
                <div key={i} className="aspect-[2/1] animate-pulse rounded-[10.4167%/20.8333%] bg-fill" />
              ))}
            </div>
          </section>
        ) : (
          routes.length === 0 &&
          !error && <p className="p-6 text-center text-secondary">{t('routes.none')}</p>
        )}
        {!selecting && allRoutes.length > 0 && (
          <p className="px-gutter pt-2 pb-6 text-center text-[13px] text-secondary">{t('routes.tip')}</p>
        )}
        {selecting && <div className="h-28" />}
      </main>

      {selecting && (
        <div className="fixed right-0 left-[var(--sidebar)] bottom-[var(--tabbar-total,0px)] z-30 border-t border-separator bg-canvas/95 px-gutter pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur">
          <div className="mx-auto flex max-w-2xl items-center gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
              {selected.map((r) => (
                <button key={r.routeId} type="button" onClick={() => toggle(r)} aria-label={t('routes.remove', { line: r.shortName ?? r.routeId })} className="shrink-0">
                  <RouteBadge route={r} fit />
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setSelected([])} className="shrink-0 px-1 text-[15px] font-medium text-accent">
              {t('common.clear')}
            </button>
            <button
              type="button"
              disabled={selected.length < 2}
              onClick={() => navigate(linesUrl(selected.map((r) => r.routeId)))}
              className="shrink-0 rounded-full bg-accent px-gutter py-2 text-[15px] font-semibold text-white disabled:opacity-40"
            >
              {selected.length < 2 ? t('routes.pickOneMore') : t('lines.title')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}


