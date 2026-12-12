import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** A press becomes a drag after this much movement, so a tap still reaches the chip under it */
const START_PX = 6

type Press = {
  id: string
  pointerId: number
  /** Where the pointer went down, and where in the chip */
  x: number
  y: number
  grabX: number
  grabY: number
  /** The pointer's last place */
  clientX: number
  clientY: number
  started: boolean
}

/**
 * A wrapping row of chips that can be put in a new order by dragging one (mouse, pen or finger): press it and move. The
 * chip follows the pointer and the others take their new places as it passes; the order is only handed over when it is
 * dropped (Escape or a cancelled touch puts everything back).
 *
 * A press that doesn't move stays a click, so the chips keep their own actions, and the keyboard keeps whatever they offer
 * (Home's tabs: "Move left / right" in the tab's menu). `after` is drawn last and can't be dragged.
 */
export default function ReorderRow({
  ids,
  onMove,
  children,
  after,
  className = '',
  role,
}: {
  ids: string[]
  /** Put `id` before `before` (null: last) */
  onMove: (id: string, before: string | null) => void
  children: (id: string) => ReactNode
  after?: ReactNode
  className?: string
  role?: string
}) {
  const row = useRef<HTMLDivElement>(null)
  const items = useRef(new Map<string, HTMLDivElement>())
  /** The order shown while dragging */
  const [drag, setDrag] = useState<{ id: string; order: string[] } | null>(null)
  const press = useRef<Press | null>(null)
  const order = useRef(ids)
  const latest = useRef({ ids, onMove })
  /** Window listeners of the press in progress */
  const release = useRef<(() => void) | null>(null)
  /** The click that follows a drag's release isn't one */
  const dragged = useRef(false)
  const shown = drag?.order ?? ids
  useLayoutEffect(() => {
    latest.current = { ids, onMove }
    if (!drag) order.current = ids
  })

  /** Keeps the dragged chip under the pointer, wherever the layout has it now */
  const follow = () => {
    const p = press.current
    const box = row.current
    const el = p && items.current.get(p.id)
    if (!p?.started || !box || !el) return null
    const r = box.getBoundingClientRect()
    const at = { x: p.clientX - r.left, y: p.clientY - r.top }
    el.style.transform = `translate(${at.x - p.grabX - el.offsetLeft}px, ${at.y - p.grabY - el.offsetTop}px)`
    return at
  }

  /** Where it would land: after every chip the pointer has passed, in reading order (rows first) */
  const retarget = () => {
    const p = press.current
    const at = follow()
    if (!p || !at) return
    const others = order.current.flatMap((id) => (id === p.id ? [] : (items.current.get(id) ?? [])))
    // A pointer that has drifted above or below the chips still counts for the nearest row
    const y = Math.max(Math.min(...others.map((o) => o.offsetTop)), Math.min(at.y, Math.max(...others.map((o) => o.offsetTop + o.offsetHeight))))
    const passed = others.filter((o) => y > o.offsetTop + o.offsetHeight || (y >= o.offsetTop && at.x > o.offsetLeft + o.offsetWidth / 2)).length
    if (passed === order.current.indexOf(p.id)) return
    const next = order.current.filter((id) => id !== p.id)
    next.splice(passed, 0, p.id)
    order.current = next
    setDrag({ id: p.id, order: next })
  }

  // The others have moved: the dragged chip's own place changed with them. Only followed here, never retargeted, so a layout
  // that answers a new order with another target can't loop
  useLayoutEffect(() => {
    follow()
  })

  const finish = (drop: boolean) => {
    const p = press.current
    press.current = null
    release.current?.()
    release.current = null
    if (!p?.started) return
    dragged.current = true
    setTimeout(() => (dragged.current = false))
    const el = items.current.get(p.id)
    if (el) el.style.transform = ''
    const next = order.current
    order.current = latest.current.ids
    setDrag(null)
    if (drop && next.join('\n') !== latest.current.ids.join('\n')) latest.current.onMove(p.id, next[next.indexOf(p.id) + 1] ?? null)
  }

  const start = (id: string, e: React.PointerEvent<HTMLDivElement>) => {
    const el = items.current.get(id)
    // Not from a menu a chip has open: its rows are pressed, not dragged
    if (!el || e.button > 0 || press.current || ids.length < 2 || (e.target as Element).closest('[role="menu"]')) return
    const r = el.getBoundingClientRect()
    press.current = { id, pointerId: e.pointerId, x: e.clientX, y: e.clientY, grabX: e.clientX - r.left, grabY: e.clientY - r.top, clientX: e.clientX, clientY: e.clientY, started: false }
    // On the window: the pointer leaves the chip as soon as the chip lags behind it
    const move = (ev: PointerEvent) => {
      const p = press.current
      if (!p || ev.pointerId !== p.pointerId) return
      p.clientX = ev.clientX
      p.clientY = ev.clientY
      if (!p.started) {
        if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < START_PX) return
        p.started = true
        order.current = latest.current.ids
        setDrag({ id, order: order.current })
      }
      retarget()
    }
    const up = (ev: PointerEvent) => ev.pointerId === press.current?.pointerId && finish(true)
    const cancel = (ev: PointerEvent) => ev.pointerId === press.current?.pointerId && finish(false)
    const key = (ev: KeyboardEvent) => ev.key === 'Escape' && finish(false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    release.current = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
    }
  }

  // Taken away mid-press (edit mode left): nothing keeps listening
  useEffect(
    () => () => {
      release.current?.()
      release.current = null
      press.current = null
    },
    [],
  )

  return (
    <div
      ref={row}
      role={role}
      className={`relative ${className}`}
      onClickCapture={(e) => {
        if (!dragged.current) return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {shown.map((id) => (
        <div
          key={id}
          role="presentation"
          ref={(el) => void (el ? items.current.set(id, el) : items.current.delete(id))}
          onPointerDown={(e) => start(id, e)}
          // touch-none: a finger on a chip drags it instead of scrolling the page (as the list handles do)
          className={`shrink-0 touch-none select-none ${drag?.id === id ? 'relative z-10 opacity-90 drop-shadow-lg' : ''}`}
        >
          {children(id)}
        </div>
      ))}
      {after}
    </div>
  )
}
