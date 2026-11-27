import { useEffect, useRef, useState } from 'react'

/**
 * Drag a bottom sheet down to dismiss it, with the map card's thresholds: a long drag or a short quick flick.
 * Starts on the `[data-handle]` strip (touch or mouse), or anywhere by touch once the content is scrolled to its top.
 */
export function useDragDown(onDismiss: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const [dy, setDy] = useState(0)
  const dismiss = useRef(onDismiss)
  useEffect(() => {
    dismiss.current = onDismiss
  })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let from: { x: number; y: number; at: number } | null = null
    let moved = 0
    const down = (e: PointerEvent) => {
      const target = e.target as Element
      if (e.pointerType === 'touch' || !target.closest('[data-handle]') || target.closest('a,button')) return
      start(e.clientX, e.clientY)
    }
    const touchStart = (e: TouchEvent) => {
      const target = e.target as Element
      if (e.touches.length !== 1 || target.closest('a,button')) return
      const scroller = target.closest('[data-scroll]')
      if (scroller && scroller.scrollTop > 0) return
      start(e.touches[0].clientX, e.touches[0].clientY)
    }
    const start = (x: number, y: number) => {
      from = { x, y, at: performance.now() }
      moved = 0
    }
    const move = (x: number, y: number) => {
      if (!from) return false
      const dx = x - from.x
      const down = y - from.y
      // Scrolling up or sideways: not ours, for the rest of this gesture
      if (!moved && (down <= 0 || Math.abs(dx) > down)) {
        from = null
        return false
      }
      moved = Math.max(0, down)
      setDy(moved)
      return true
    }
    const touchMove = (e: TouchEvent) => {
      if (move(e.touches[0].clientX, e.touches[0].clientY)) e.preventDefault()
    }
    const pointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') move(e.clientX, e.clientY)
    }
    const end = () => {
      if (from && (moved > 70 || (moved > 20 && moved / Math.max(1, performance.now() - from.at) > 0.5))) dismiss.current()
      from = null
      setDy(0)
    }
    const pointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') end()
    }
    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', pointerMove)
    window.addEventListener('pointerup', pointerUp)
    el.addEventListener('touchstart', touchStart, { passive: true })
    el.addEventListener('touchmove', touchMove, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', pointerMove)
      window.removeEventListener('pointerup', pointerUp)
      el.removeEventListener('touchstart', touchStart)
      el.removeEventListener('touchmove', touchMove)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [])
  return { ref, style: { transform: dy ? `translateY(${dy}px)` : undefined, transition: dy ? undefined : 'transform 180ms ease-out' } }
}
