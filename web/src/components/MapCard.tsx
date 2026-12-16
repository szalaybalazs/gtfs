import { Suspense, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useT } from '@gone/shared/i18n'
import { CloseIcon } from './Icons'

const phone = () => window.matchMedia('(max-width: 767px)').matches
/** A quick short swipe counts like a long drag */
const flicked = (moved: number, since: number) => Math.abs(moved) > 20 && Math.abs(moved) / Math.max(1, performance.now() - since) > 0.5
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
/** How far the full-screen sheet was scrolled, for coming back to it */
let scrolled = 0

/**
 * The map's card for a vehicle or a stop: its page's header card, then a full-width button into that page.
 * Wide screens: a floating card linking to the page. Phones: a bottom sheet; the button or a swipe up pulls it to full screen
 * with the rest of the page under the same header (never remounted). Back or a drag down lowers it again, another drag
 * down closes it; ✕ closes it from either. A new selection updates the same card.
 */
export default function MapCard({ restored, onClose, action, children }: { restored?: boolean; onClose: () => void; action: { to: string; label: string; page: ReactNode; /** Wide screens, instead of following `to` */ open?: () => void } | null; children: ReactNode }) {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const pulled = !!(location.state as { sheet?: boolean } | null)?.sheet
  // A new card never starts full screen: a history entry left over from an earlier one is dropped. Coming Back to it does.
  const [leftover, setLeftover] = useState(pulled && !restored)
  if (leftover && !pulled) setLeftover(false)
  const open = !!action && pulled && !leftover && phone()
  useEffect(() => {
    if (leftover) navigate(location.pathname + location.search, { replace: true, state: { card: true } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftover])
  const card = useRef<HTMLDivElement>(null)
  const [dy, setDy] = useState(0)
  const start = useRef<number | null>(null)
  const dragged = useRef(false)
  const startedAt = useRef(0)
  // The slide-up belongs to appearing only: lowering from full screen must not replay it
  const [entered, setEntered] = useState(!!restored && pulled)
  // Where the card was before the last switch between sheet and full screen, to animate from there
  const before = useRef<DOMRect | null>(null)
  const wasOpen = useRef(open)

  // Back on a full-screen sheet: to where it was scrolled, once the page is tall enough again
  const [returning] = useState(!!restored && pulled)
  useEffect(() => {
    const el = card.current
    if (!returning || !el) return
    const to = scrolled
    const observer = new MutationObserver(() => apply())
    const apply = () => {
      el.scrollTop = to
      if (el.scrollTop >= to) observer.disconnect()
    }
    observer.observe(el, { childList: true, subtree: true })
    apply()
    return () => observer.disconnect()
  }, [returning])

  const expand = () => {
    if (!action || open) return
    before.current = card.current?.getBoundingClientRect() ?? null
    setEntered(true)
    navigate(location.pathname + location.search, { state: { ...(location.state as object | null), sheet: true } })
  }
  const shrink = () => {
    before.current = card.current?.getBoundingClientRect() ?? null
    navigate(-1)
  }

  useLayoutEffect(() => {
    const el = card.current
    const from = before.current
    // Back (the browser's) skips shrink(): then the full screen is where it was
    before.current = el?.getBoundingClientRect() ?? null
    // Only a real switch animates, never a card that has just appeared
    const switched = wasOpen.current !== open
    wasOpen.current = open
    if (!el || !from || !switched || still()) return
    // The drag's own transition would otherwise be measured halfway
    el.getAnimations().forEach((a) => a.finish())
    const to = el.getBoundingClientRect()
    if (from.height === to.height && from.top === to.top) return
    const box = (r: DOMRect) => ({ zIndex: 1100, position: 'fixed', margin: '0', right: 'auto', bottom: 'auto', maxWidth: 'none', top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` })
    el.animate([box(from), box(to)], { duration: 340, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }, [open])

  const release = () => {
    const moved = start.current == null ? 0 : dy
    start.current = null
    setDy(0)
    const flick = flicked(moved, startedAt.current)
    const down = moved > 70 || (flick && moved > 0)
    if (open) {
      if (down) shrink()
    } else if (down) onClose()
    else if (moved < -50 || (flick && moved < 0)) expand()
  }
  // Full screen and scrolled to the top, pulling the content down lowers the sheet too. Touch events: only they can
  // take the gesture from the scroll
  const lower = useRef(shrink)
  useEffect(() => {
    lower.current = shrink
  })
  useEffect(() => {
    const el = card.current
    if (!open || !el) return
    let from: { x: number; y: number; at: number } | null = null
    let moved = 0
    const down = (e: TouchEvent) => {
      moved = 0
      const target = e.target as Element
      // The handle drags by itself
      from = e.touches.length === 1 && el.scrollTop <= 0 && !target.closest('[data-handle]') ? { x: e.touches[0].clientX, y: e.touches[0].clientY, at: performance.now() } : null
    }
    const move = (e: TouchEvent) => {
      if (!from) return
      const x = e.touches[0].clientX - from.x
      const y = e.touches[0].clientY - from.y
      // Scrolling up or sideways: not ours, for the rest of this touch
      if (!moved && (y <= 0 || Math.abs(x) > y)) return void (from = null)
      e.preventDefault()
      moved = Math.max(0, y)
      setDy(moved)
    }
    const up = (e: TouchEvent) => {
      if (from && e.type === 'touchend' && (moved > 70 || flicked(moved, from.at))) lower.current()
      from = null
      setDy(0)
    }
    el.addEventListener('touchstart', down, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', up)
    el.addEventListener('touchcancel', up)
    return () => {
      el.removeEventListener('touchstart', down)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', up)
      el.removeEventListener('touchcancel', up)
    }
  }, [open])

  // Pulled up, the sheet gets taller; pulled down, it moves away
  const pull = Math.max(-120, dy)
  const shift = Math.max(0, pull)
  const stretch = open ? 0 : Math.max(0, -pull)
  const drag = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest('a,button')) return
      start.current = e.clientY
      dragged.current = false
      startedAt.current = performance.now()
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (start.current == null) return
      const moved = e.clientY - start.current
      if (Math.abs(moved) > 6) dragged.current = true
      // Only a phone's sheet with a page behind it can be pulled up
      setDy(!open && phone() && action ? moved : Math.max(0, moved))
    },
    onPointerUp: release,
    onPointerCancel: () => {
      start.current = null
      setDy(0)
    },
  }
  const handle = <span aria-hidden className="absolute top-2 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-secondary/30 md:hidden" />

  return (
    <div
      ref={card}
      data-map-card
      onScroll={(e) => {
        if (open) scrolled = e.currentTarget.scrollTop
      }}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) setEntered(true)
      }}
      className={
        open
          ? 'fixed inset-0 left-[var(--sidebar)] z-[1100] overflow-y-auto overscroll-contain bg-canvas px-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]'
          : `${entered ? '' : 'map-card'} absolute inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-20 mx-auto max-w-md touch-none select-none rounded-2xl bg-surface p-gutter shadow-xl max-md:inset-x-0 max-md:bottom-0 max-md:max-w-none max-md:rounded-t-3xl max-md:rounded-b-none max-md:pt-6`
      }
      style={{
        transform: shift ? `translateY(${shift}px)` : undefined,
        paddingBottom: stretch ? `calc(var(--spacing-gutter) + ${stretch}px)` : undefined,
        transition: dy ? undefined : 'transform 180ms ease-out, padding 180ms ease-out',
        // Fades only on the way to closing
        opacity: pull > 0 && !open ? Math.max(0.3, 1 - pull / 200) : undefined,
      }}
      {...(open ? {} : drag)}
    >
      {/* Full screen, only this strip drags: the rest scrolls */}
      <div
        {...(open ? drag : {})}
        data-handle
        className={open ? 'sticky top-0 z-10 -mx-gutter h-[calc(env(safe-area-inset-top)+3rem)] touch-none bg-canvas pt-[env(safe-area-inset-top)]' : ''}
      >
        <div className={open ? 'relative h-full' : ''}>
          {handle}
          <button type="button" onClick={onClose} aria-label={t('card.close')} className="absolute top-3 right-3 rounded-full bg-fill p-1.5 active:opacity-60">
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className={open ? 'mx-auto max-w-2xl' : ''}>
        {/* The header card: the same element as a sheet and on top of the page */}
        {/* The same inner width in both (a phone's sheet is inset like the page's card), so nothing reflows between them */}
        <div className={open ? 'rounded-2xl bg-surface p-gutter [&_.pr-10]:pr-0' : 'max-md:px-gutter'}>{children}</div>
        {open && <Suspense fallback={null}>{action.page}</Suspense>}
      </div>
      {action && !open && (
        <Link
          to={action.to}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || (!phone() && !action.open)) return
            e.preventDefault()
            if (phone()) expand()
            else action.open!()
          }}
          className="mt-3 block rounded-[14px] max-md:mx-gutter bg-accent py-[14px] text-center text-[17px] font-semibold text-white active:opacity-60"
        >
          {action.label}
        </Link>
      )}
    </div>
  )
}
