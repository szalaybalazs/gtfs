import { useEffect, useRef, useState, type ReactNode } from 'react'

export type Action = { title: string; onSelect: () => void; destructive?: boolean; disabled?: boolean } | { heading: string }

/**
 * A button that opens a small card of actions under it (rename, move, delete …). Closes on a choice, an outside tap or
 * Escape. For picking one of several values use `Menu`.
 */
export default function ActionMenu({ label, actions, children, align = 'right', className = '' }: { label: string; actions: Action[]; children: ReactNode; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={className}>
        {children}
      </button>
      {open && (
        <div role="menu" className={`absolute top-full z-[1200] mt-1 w-60 overflow-hidden rounded-card bg-surface py-1 shadow-xl ring-1 ring-separator ${align === 'right' ? 'right-0' : 'left-0'}`}>
          {actions.map((a, i) =>
            'heading' in a ? (
              <p key={i} className="mt-1 border-t border-separator px-gutter pt-2.5 pb-1 text-note font-semibold text-secondary uppercase">
                {a.heading}
              </p>
            ) : (
              <button
                key={i}
                type="button"
                role="menuitem"
                disabled={a.disabled}
                onClick={() => {
                  setOpen(false)
                  a.onSelect()
                }}
                className={`block w-full truncate px-gutter py-2.5 text-left text-row font-medium hover:bg-fill/60 active:bg-fill disabled:opacity-40 ${a.destructive ? 'text-late' : ''}`}
              >
                {a.title}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  )
}
