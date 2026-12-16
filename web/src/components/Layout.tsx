import { historyIdx, setPageTitle } from '../lib/pageTitles'
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router'
import { CATEGORIES } from '@gone/shared/categories'
import { useT, type MessageKey } from '@gone/shared/i18n'
import { preloadMap } from '../lib/lazyPages'
import { standalone, TAB_SWITCH, useTabLink } from '../lib/tabNav'
import { useActiveJourney } from '@gone/shared/planner/activeJourney'
import CategoryIcon from './CategoryIcon'
import JourneyBar from './JourneyBar'
import { BusIcon, GearIcon, HomeIcon, MapIcon, PinIcon, PlanIcon, RangeIcon } from './Icons'

/** The side menu, in the order of the phone's tabs */
const LINKS: { to: string; label: MessageKey; icon: ReactNode; also?: string[] }[] = [
  { to: '/', label: 'nav.home', icon: <HomeIcon className="h-5 w-5" /> },
  { to: '/stops', label: 'tab.stops', icon: <PinIcon className="h-5 w-5" />, also: ['/stations'] },
  { to: '/departures', label: 'tab.nearby', icon: <RangeIcon className="h-5 w-5" /> },
  { to: '/routes', label: 'nav.routes', icon: <BusIcon className="h-5 w-5" />, also: ['/lines'] },
  { to: '/map', label: 'nav.map', icon: <MapIcon className="h-5 w-5" /> },
  { to: '/plan', label: 'nav.plan', icon: <PlanIcon className="h-5 w-5" /> },
  { to: '/settings', label: 'nav.settings', icon: <GearIcon className="h-5 w-5" /> },
]

/** The five tabs along the bottom on phones. `also` are other paths that belong to the same tab. */
const TABS: { to: string; label: MessageKey; icon: ReactNode; also?: string[] }[] = [
  { to: '/', label: 'nav.home', icon: <HomeIcon className="h-6 w-6" /> },
  // "Nearby" (/departures) opens from the button at the top of the Stops page
  { to: '/stops', label: 'tab.stops', icon: <PinIcon className="h-6 w-6" />, also: ['/stations', '/departures'] },
  { to: '/routes', label: 'nav.routes', icon: <BusIcon className="h-6 w-6" />, also: ['/lines'] },
  { to: '/map', label: 'nav.map', icon: <MapIcon className="h-6 w-6" /> },
  { to: '/plan', label: 'nav.plan', icon: <PlanIcon className="h-6 w-6" /> },
]

/** App shell: the page, with tabs along the bottom on phones and a side menu that is always there from 768 px. */
export default function Layout() {
  const t = useT()
  const tabLink = useTabLink()
  const journey = !!useActiveJourney()
  const location = useLocation()
  const activeType = location.pathname === '/routes' ? new URLSearchParams(location.search).get('type') : null
  // Pages slide in from the right when opened and from the left when going
  // back; switching tabs (tab bar, side menu) doesn't slide either way. Replace-navigations (search typing, filters, time picker) keep the
  // page as is, so inputs keep focus.
  const navType = useNavigationType()
  const slides = standalone()
  // Remember this page's heading under its history position, for the Back button's hint
  useEffect(() => {
    const idx = historyIdx()
    let frame = 0
    const read = () => {
      // The next page can be on screen before this stops watching: its heading isn't this page's
      if (historyIdx() !== idx) return
      const text = document.querySelector('header h1')?.textContent?.trim() || document.querySelector('main h1')?.textContent?.trim()
      if (text) setPageTitle(idx, text)
    }
    read()
    const obs = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(read)
    })
    obs.observe(document.body, { childList: true, subtree: true, characterData: true })
    return () => {
      cancelAnimationFrame(frame)
      obs.disconnect()
    }
  }, [location.key])

  // Opening a map sheet, pulling it to full screen and back push history on the same page: not a new page, so nothing remounts
  const state = location.state as { sheet?: boolean; card?: boolean; journey?: boolean } | null
  const sheet = !!(state?.sheet || state?.card || state?.journey)
  const here = { seen: location.key, path: location.pathname, sheet, tab: !!(location.state as { tab?: boolean } | null)?.tab, idx: historyIdx() }
  const [page, setPage] = useState({ ...here, key: location.key, dir: 'none' as 'none' | 'forward' | 'back', top: false })
  if ((navType !== 'REPLACE' || here.tab) && page.seen !== location.key) {
    const back = navType === 'POP' && here.idx < page.idx
    // Was the step being taken, or undone, a tab switch?
    const switched = back ? page.tab : here.tab
    setPage(
      page.path === location.pathname && (sheet || page.sheet)
        ? { ...page, ...here }
        : { ...here, key: location.key, dir: switched ? 'none' : back ? 'back' : 'forward', top: navType !== 'POP' },
    )
  }
  useLayoutEffect(() => {
    if (page.top) window.scrollTo(0, 0)
  }, [page.key, page.top])

  // Left-edge swipe: goes back, like iOS. Only in the home screen app: in a browser tab the browser's own back swipe does this.
  const navigate = useNavigate()
  const swipe = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0]
      if (e.touches.length === 1 && t.clientX < 24 && standalone()) swipe.current = { x: t.clientX, y: t.clientY }
    }
    const onMove = (e: TouchEvent) => {
      const s = swipe.current
      if (!s) return
      const dx = e.touches[0].clientX - s.x
      const dy = e.touches[0].clientY - s.y
      if (Math.abs(dy) > 30 && Math.abs(dy) > Math.abs(dx)) swipe.current = null
      else if (dx > 50) {
        swipe.current = null
        // A main page has nothing to go back to
        if (TABS.some((tab) => tab.to === location.pathname)) return
        if (historyIdx() > 0) navigate(-1)
        else navigate('/')
      }
    }
    const onEnd = () => (swipe.current = null)
    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('touchend', onEnd)
    window.addEventListener('touchcancel', onEnd)
    return () => {
      window.removeEventListener('touchcancel', onEnd)
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
    }
  }, [navigate, location.pathname])

  return (
    <>
      {/* On phones the tab bar sits after the page and sticks to the bottom of the screen; --tabbar-total is its height (0 on wide screens), with the started journey's bar over it.
          Pages that fill the screen use it, and --sidebar (index.css): the side menu's width, 0 on phones. */}
      <div className={`flex min-h-dvh flex-col pl-[var(--sidebar)] ${journey ? '[--tabbar-total:calc(7rem+1px+env(safe-area-inset-bottom))] md:[--tabbar-total:3.75rem]' : '[--tabbar-total:calc(3.25rem+1px+env(safe-area-inset-bottom))] md:[--tabbar-total:0px]'}`}>
      {/* Slide transitions only in the installed app: a browser tab already animates its own back swipe */}
      <div key={page.key} className={`flex-1 ${!slides ? '' : page.dir === 'forward' ? 'page-forward' : page.dir === 'back' ? 'page-back' : ''}`}>
        <Suspense fallback={<div className="min-h-dvh bg-canvas" />}>
          <Outlet />
        </Suspense>
      </div>
      <div className="sticky bottom-0 z-[1000]">
      <JourneyBar />
      <nav
        aria-label={t('nav.mainMenu')}
        className="border-t border-separator bg-canvas/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
      >
        <ul className="mx-auto flex max-w-2xl">
          {TABS.map((tab) => (
            <li key={tab.to} className="flex-1">
              <NavLink
                to={tab.to}
                state={TAB_SWITCH}
                end={tab.to === '/'}
                onClick={(e) => tabLink(e, tab.to)}
                onPointerDown={tab.to === '/map' ? preloadMap : undefined}
                onPointerEnter={tab.to === '/map' ? preloadMap : undefined}
                className={({ isActive }) => {
                  const on = isActive || (tab.also ?? []).some((p) => location.pathname.startsWith(p))
                  return `flex h-[3.25rem] flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:opacity-60 ${on ? 'text-accent' : 'text-secondary'}`
                }}
              >
                {tab.icon}
                {t(tab.label)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      </div>
      </div>
      <nav
        aria-label={t('nav.mainMenu')}
        className="fixed inset-y-0 left-0 z-20 hidden w-[var(--sidebar)] flex-col overflow-y-auto overscroll-contain border-r border-separator bg-surface pt-[env(safe-area-inset-top)] pb-6 md:flex"
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-4">
          <img src="/icon-192.png" alt="" className="h-10 w-10 rounded-xl" />
          <div className="min-w-0">
            <div className="truncate text-[17px] leading-tight font-bold">{t('app.name')}</div>
            <div className="text-[13px] text-secondary">{t('app.city')}</div>
          </div>
        </div>
        <ul className="space-y-0.5 px-3">
          {LINKS.map((link) => (
            <li key={link.to}>
              <NavLink
                to={link.to}
                state={TAB_SWITCH}
                end={link.to === '/'}
                onClick={(e) => tabLink(e, link.to)}
                onPointerDown={link.to === '/map' ? preloadMap : undefined}
                onPointerEnter={link.to === '/map' ? preloadMap : undefined}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-3 py-2 text-[15px] hover:bg-fill active:bg-fill ${
                    isActive || (link.also ?? []).some((p) => location.pathname.startsWith(p)) ? 'bg-fill font-semibold text-accent' : ''
                  }`
                }
              >
                {link.icon}
                {t(link.label)}
              </NavLink>
              {link.to === '/routes' && (
                // Vehicle types, with BKK's round pictograms
                <ul className="mt-0.5 mb-1 ml-5 border-l border-separator pl-2">
                  {CATEGORIES.map((c) => (
                    <li key={c.key}>
                      <Link
                        to={`/routes?type=${c.key}`}
                        state={TAB_SWITCH}
                        onClick={(e) => tabLink(e, `/routes?type=${c.key}`)}
                        className={`flex items-center gap-2.5 rounded-xl px-2 py-1 text-[14px] hover:bg-fill active:bg-fill ${
                          activeType === c.key ? 'bg-fill font-semibold' : ''
                        }`}
                      >
                        <CategoryIcon category={c} className="h-5 w-5" />
                        {t(`category.${c.key}`)}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </nav>
    </>
  )
}
