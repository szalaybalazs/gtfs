import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '@gone/shared/i18n'

/**
 * A vertical list whose items can be put in a new order by their handle: drag it (mouse, pen or finger), or focus it and
 * press the up / down arrows.
 *
 * While dragging, the elements keep their places in the document and only move by transforms: the dragged one follows the
 * pointer, the ones it passes step aside. Nothing is reordered until it is dropped, so no element is taken out and put back
 * mid-drag (that loses the pointer and draws a frame at the old place: the flicker when two cards swap).
 */
export default function ReorderList({
  ids,
  onMove,
  children,
  className = '',
}: {
  ids: string[]
  /** Put `id` before `before` (null: last) */
  onMove: (id: string, before: string | null) => void
  /** One item's content; `handle` is its drag handle, to be placed in it */
  children: (id: string, handle: ReactNode) => ReactNode
  className?: string
}) {
  const t = useT()
  const list = useRef<HTMLUListElement>(null)
  const items = useRef(new Map<string, HTMLLIElement>())
  const [dragging, setDragging] = useState<string | null>(null)
  /** The drag in progress: where in the item it was grabbed, the pointer's last place, and where it would land */
  const drag = useRef<{ id: string; grab: number; clientY: number; target: number } | null>(null)
  const refocus = useRef<string | null>(null)
  const order = useRef(ids)
  useLayoutEffect(() => {
    order.current = ids
  })

  /** Moves the dragged item under the pointer and the others out of its way */
  const place = () => {
    const d = drag.current
    const ul = list.current
    const el = d && items.current.get(d.id)
    if (!d || !ul || !el) return
    const y = d.clientY - ul.getBoundingClientRect().top
    const top = y - d.grab
    el.style.transform = `translateY(${top - el.offsetTop}px)`
    const from = order.current.indexOf(d.id)
    const next = items.current.get(order.current[from + 1])
    const prev = items.current.get(order.current[from - 1])
    // What the others move by: the dragged item's height and the gap between items
    const step = next ? next.offsetTop - el.offsetTop : prev ? el.offsetTop + el.offsetHeight - (prev.offsetTop + prev.offsetHeight) : 0
    let target = from
    order.current.forEach((id, i) => {
      const other = items.current.get(id)
      if (!other || i === from) return
      const middle = other.offsetTop + other.offsetHeight / 2
      // Passed when the dragged item's leading edge is over the other's middle
      const shift = i < from ? (top < middle ? step : 0) : top + el.offsetHeight > middle ? -step : 0
      if (shift) target += i < from ? -1 : 1
      other.style.transform = shift ? `translateY(${shift}px)` : ''
    })
    d.target = target
  }

  const finish = (drop: boolean) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    if (drop) {
      const rest = order.current.filter((id) => id !== d.id)
      if (d.target !== order.current.indexOf(d.id)) onMove(d.id, rest[d.target] ?? null)
    }
    setDragging(null)
  }

  useEffect(() => {
    if (!dragging) return
    // On the window: the pointer leaves the handle as soon as the item lags or the page scrolls
    const move = (e: PointerEvent) => {
      if (!drag.current) return
      drag.current.clientY = e.clientY
      // Near the top or bottom edge the page scrolls along
      const edge = e.clientY < 70 ? -12 : e.clientY > window.innerHeight - 70 ? 12 : 0
      if (edge) window.scrollBy(0, edge)
      place()
    }
    const up = () => finish(true)
    const cancel = () => finish(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && finish(false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('scroll', place, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('keydown', key)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging])

  // Dropped (the new order is already rendered) or cancelled: everything back to its own place, before the next paint
  useLayoutEffect(() => {
    if (dragging) return
    for (const el of items.current.values()) {
      el.style.transition = 'none'
      el.style.transform = ''
    }
    const id = requestAnimationFrame(() => {
      for (const el of items.current.values()) el.style.transition = ''
    })
    return () => cancelAnimationFrame(id)
  }, [dragging])

  // A keyboard move may take the focused handle out and put it back: focus follows it
  useLayoutEffect(() => {
    if (!refocus.current) return
    items.current.get(refocus.current)?.querySelector<HTMLElement>('[data-handle]')?.focus()
    refocus.current = null
  })

  const step = (id: string, by: -1 | 1) => {
    const from = ids.indexOf(id)
    const to = from + by
    if (to < 0 || to >= ids.length) return
    const rest = ids.filter((x) => x !== id)
    refocus.current = id
    onMove(id, rest[to] ?? null)
  }

  return (
    <ul ref={list} className={`relative ${className}`}>
      {ids.map((id) => (
        <li
          key={id}
          ref={(el) => void (el ? items.current.set(id, el) : items.current.delete(id))}
          className={dragging === id ? 'relative z-10 opacity-95 drop-shadow-xl' : dragging ? 'transition-transform duration-150 ease-out' : ''}
        >
          {children(
            id,
            <button
              type="button"
              data-handle
              aria-label={t('fav.reorder')}
              title={t('fav.reorder')}
              // touch-none: a finger on the handle drags the item, anywhere else it scrolls the page
              className={`flex h-11 w-9 shrink-0 touch-none items-center justify-center rounded-small text-secondary select-none ${dragging === id ? 'cursor-grabbing' : 'cursor-grab'}`}
              onPointerDown={(e) => {
                const el = items.current.get(id)
                const ul = list.current
                if (!el || !ul || e.button > 0 || drag.current) return
                e.preventDefault()
                e.currentTarget.focus()
                drag.current = { id, grab: e.clientY - ul.getBoundingClientRect().top - el.offsetTop, clientY: e.clientY, target: ids.indexOf(id) }
                setDragging(id)
              }}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                e.preventDefault()
                step(id, e.key === 'ArrowUp' ? -1 : 1)
              }}
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                <path d="M5 8h14M5 12h14M5 16h14" />
              </svg>
            </button>,
          )}
        </li>
      ))}
    </ul>
  )
}
