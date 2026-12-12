import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import ActionMenu, { type Action } from '../components/ActionMenu'
import { FavoriteCard } from '../components/FavoriteCards'
import { CloseIcon, GearIcon } from '../components/Icons'
import NavBar from '../components/NavBar'
import NearbyList from '../components/NearbyList'
import ReorderList from '../components/ReorderList'
import ReorderRow from '../components/ReorderRow'
import RouteBadge from '../components/RouteBadge'
import { TAB_SWITCH, useTabLink } from '../lib/tabNav'
import { useFavorites, type Favorite, type FavoriteTab } from '@gone/shared/favorites'
import { useHomeNearby } from '@gone/shared/homeNearby'
import { useOpenTabByPlace } from '@gone/shared/tabByPlace'
import { useT } from '@gone/shared/i18n'

const MoreIcon = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
    <circle cx="5" cy="12" r="1.8" />
    <circle cx="12" cy="12" r="1.8" />
    <circle cx="19" cy="12" r="1.8" />
  </svg>
)

/**
 * Home: the favourites of the chosen tab as one list of cards, in the order they were put in, then the nearby stops.
 * "Edit" turns the cards into ones that can be dragged into a new order, removed (after asking) or moved to another tab, and
 * shows the tab controls (new, rename, move, delete; the chips can also be dragged into a new order). The tab chips show
 * only with two or more tabs (always while editing).
 */
export default function HomePage() {
  const t = useT()
  const tabLink = useTabLink()
  const fav = useFavorites()
  const { favorites, tabs, tab, shown } = fav
  const [nearby] = useHomeNearby()
  const [editing, setEditing] = useState(false)
  useOpenTabByPlace(editing)
  /** The Lines card whose lines are being edited */
  const [linesOf, setLinesOf] = useState<string | null>(null)
  const linesCard = shown.find((f): f is Extract<Favorite, { kind: 'badges' }> => f.id === linesOf && f.kind === 'badges')
  const tabName = (x: FavoriteTab) => x.name || t('home.tab.main')

  const askName = (current = '') => window.prompt(t('home.tab.name'), current)?.trim() || null
  const tabActions = (x: FavoriteTab): Action[] => {
    const i = tabs.indexOf(x)
    return [
      { title: t('home.tab.rename'), onSelect: () => ((name) => name && fav.renameTab(x.id, name))(askName(x.name)) },
      { title: t('home.tab.left'), disabled: i === 0, onSelect: () => fav.moveTab(x.id, -1) },
      { title: t('home.tab.right'), disabled: i === tabs.length - 1, onSelect: () => fav.moveTab(x.id, 1) },
      {
        title: t('home.tab.delete'),
        destructive: true,
        disabled: tabs.length < 2,
        onSelect: () => {
          const first = tabs.find((o) => o.id !== x.id)!
          if (window.confirm(`${t('home.tab.delete')}: ${tabName(x)}\n${t('home.tab.deleteHint', { name: tabName(first) })}`)) fav.removeTab(x.id)
        },
      },
    ]
  }
  const cardTitle = (f: Favorite) => (f.kind === 'badges' ? t('home.lines') : f.kind === 'lineStop' ? f.stopName : f.name)
  const cardActions = (f: Favorite): Action[] => [
    ...(f.kind === 'badges' ? [{ title: t('home.editLines'), onSelect: () => setLinesOf(f.id) }] : []),
    // Asked first (as iOS): a card can't be brought back
    { title: t('fav.remove'), destructive: true, onSelect: () => window.confirm(`${t('fav.removeConfirm')}: ${cardTitle(f)}`) && fav.remove(f.id) },
    ...(tabs.length > 1 ? [{ heading: t('home.tab.moveTo') }, ...tabs.filter((x) => x.id !== tab).map((x) => ({ title: tabName(x), onSelect: () => fav.moveToTab(f.id, x.id) }))] : []),
  ]

  const chip = 'shrink-0 rounded-full px-3.5 py-1.5 text-[15px] font-semibold whitespace-nowrap'
  return (
    <div className="min-h-dvh">
      <NavBar
        title={t('nav.home')}
        menu
        trailing={
          <>
            <button type="button" onClick={() => setEditing((e) => !e)} aria-pressed={editing} className="rounded-md px-2 py-1.5 text-[17px] font-medium text-accent active:opacity-50">
              {editing ? t('common.done') : t('fav.edit')}
            </button>
            {/* Phones have no side menu and Settings isn't a tab: a gear here */}
            <Link to="/settings" aria-label={t('nav.settings')} className="rounded-md p-2 active:opacity-50 md:hidden">
              <GearIcon className="h-6 w-6" />
            </Link>
          </>
        }
      />
      <main className="mx-auto max-w-2xl space-y-section px-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        {editing ? (
          // Not a scroller while editing: the chip's menu must be able to hang out of the row, and the chips can be dragged
          // into a new order (the menu's "Move left / right" does the same from the keyboard)
          <ReorderRow
            role="tablist"
            ids={tabs.map((x) => x.id)}
            onMove={(id, before) => fav.moveTab(id, { before })}
            className="-mx-gutter flex flex-wrap gap-2 px-gutter"
            after={
              <button type="button" aria-label={t('home.tab.new')} title={t('home.tab.new')} onClick={() => ((name) => name && fav.addTab(name))(askName())} className={`${chip} bg-surface text-accent active:opacity-60`}>
                +
              </button>
            }
          >
            {(id) => {
              const x = tabs.find((o) => o.id === id)!
              return x.id === tab ? (
                <ActionMenu label={`${tabName(x)}: ${t('home.tab.options')}`} actions={tabActions(x)} align="left" className={`${chip} flex items-center gap-1.5 bg-accent text-white`}>
                  {tabName(x)}
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </ActionMenu>
              ) : (
                <button type="button" role="tab" aria-selected={false} onClick={() => fav.selectTab(x.id)} className={`${chip} bg-surface text-label active:opacity-60`}>
                  {tabName(x)}
                </button>
              )
            }}
          </ReorderRow>
        ) : (
          tabs.length > 1 && (
            <div role="tablist" className="-mx-gutter flex gap-2 overflow-x-auto px-gutter [scrollbar-width:none]">
              {tabs.map((x) => {
                const on = x.id === tab
                return (
                  <button key={x.id} type="button" role="tab" aria-selected={on} onClick={() => fav.selectTab(x.id)} className={`${chip} ${on ? 'bg-accent text-white' : 'bg-surface text-label'} active:opacity-60`}>
                    {tabName(x)}
                  </button>
                )
              })}
            </div>
          )
        )}

        {favorites.length === 0 ? (
          <p className="rounded-2xl bg-surface p-gutter text-secondary">
            {t('home.empty')}{' '}
            <Link to="/routes" className="font-medium text-accent">
              {t('home.browseLines')}
            </Link>
          </p>
        ) : shown.length === 0 ? (
          <p className="rounded-2xl bg-surface p-gutter text-secondary">{t('home.tab.empty')}</p>
        ) : editing ? (
          <ReorderList ids={shown.map((f) => f.id)} onMove={fav.move} className="space-y-2">
            {(id, handle) => {
              const f = shown.find((x) => x.id === id)!
              return (
                <div className="flex items-center rounded-2xl bg-surface pl-1">
                  {handle}
                  {/* The card brings its own side padding: the handle and the menu stand in for most of it */}
                  <div className="-mx-2 min-w-0 flex-1">
                    <FavoriteCard fav={f} link={false} />
                  </div>
                  <ActionMenu label={t('fav.edit')} actions={cardActions(f)} className="mr-1 flex h-11 w-10 items-center justify-center rounded-md text-secondary active:opacity-50">
                    <MoreIcon />
                  </ActionMenu>
                </div>
              )
            }}
          </ReorderList>
        ) : (
          <ul className="space-y-2">
            {shown.map((f) => (
              <li key={f.id} className="overflow-hidden rounded-2xl bg-surface">
                <FavoriteCard fav={f} />
              </li>
            ))}
          </ul>
        )}

        {nearby && (
          <section>
            <NearbyList
              limit={5}
              title={t('home.nearbyStops')}
              trailing={
                <Link to="/stops" state={TAB_SWITCH} onClick={(e) => tabLink(e, '/stops')} className="text-[15px] font-medium text-accent">
                  {t('home.seeAll')}
                </Link>
              }
            />
          </section>
        )}
      </main>
      {linesCard && <LinesSheet card={linesCard} onClose={() => setLinesOf(null)} />}
    </div>
  )
}

/** "Edit lines": the Lines card's lines as a plain list, to reorder by their handles or take out. Without lines the card goes. */
function LinesSheet({ card, onClose }: { card: Extract<Favorite, { kind: 'badges' }>; onClose: () => void }) {
  const t = useT()
  const { setLines } = useFavorites()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const { routes } = card
  const move = (id: string, before: string | null) => {
    const moved = routes.find((r) => r.routeId === id)
    if (!moved) return
    const rest = routes.filter((r) => r.routeId !== id)
    const at = before == null ? -1 : rest.findIndex((r) => r.routeId === before)
    rest.splice(at < 0 ? rest.length : at, 0, moved)
    setLines(card.id, rest)
  }
  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/30 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('home.editLines')}
        className="max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-canvas p-gutter pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-bold">{t('home.editLines')}</h2>
          <button type="button" onClick={onClose} className="text-[17px] font-medium text-accent">
            {t('common.done')}
          </button>
        </div>
        <ReorderList ids={routes.map((r) => r.routeId)} onMove={move} className="divide-y divide-separator overflow-hidden rounded-2xl bg-surface">
          {(id, handle) => {
            const r = routes.find((x) => x.routeId === id)!
            return (
              <div className="flex items-center gap-2 bg-surface py-1 pr-1 pl-1">
                {handle}
                <span className="flex min-w-0 flex-1 items-center">
                  <RouteBadge route={r} />
                </span>
                <button
                  type="button"
                  aria-label={`${t('fav.remove')}: ${r.shortName ?? ''}`}
                  onClick={() => setLines(card.id, routes.filter((x) => x.routeId !== id))}
                  className="flex h-11 w-10 items-center justify-center rounded-md text-late active:opacity-50"
                >
                  <CloseIcon className="h-5 w-5" />
                </button>
              </div>
            )
          }}
        </ReorderList>
      </div>
    </div>
  )
}
