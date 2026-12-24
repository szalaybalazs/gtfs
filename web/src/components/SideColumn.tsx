import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { historyIdx } from '../lib/pageTitles'

/** How far each page's side column was scrolled, by its place in the history: Back finds it as it was left */
const kept = new Map<string, number>()

/**
 * The narrower column of a page that has two (`two-col`, from 1280 px): it stays under the header and scrolls by itself, while the page's
 * own scrolling moves the main column (owner, 2026-12-24). On a narrower screen it is just the next part of the page.
 */
export default function SideColumn({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const key = `${historyIdx()}|${location.pathname}`
    const at = kept.get(key) ?? 0
    // What is in it may still be loading: it is put back as soon as there is enough of it, for a moment
    const back = () => {
      if (at && el.scrollTop !== at) el.scrollTop = at
    }
    back()
    const grown = new ResizeObserver(back)
    for (const c of el.children) grown.observe(c)
    const stop = () => grown.disconnect()
    const timer = setTimeout(stop, 1500)
    const keep = () => kept.set(key, el.scrollTop)
    el.addEventListener('scroll', keep, { passive: true })
    el.addEventListener('wheel', stop, { passive: true, once: true })
    return () => {
      clearTimeout(timer)
      stop()
      el.removeEventListener('scroll', keep)
      el.removeEventListener('wheel', stop)
    }
  }, [])
  return (
    <div ref={ref} className={`side-column ${className}`}>
      {children}
    </div>
  )
}
