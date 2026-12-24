import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CheckIcon } from './Icons'

/**
 * App-styled dropdown (no native <select>): an icon button that opens a small
 * card of options under it. Closes on outside tap or Escape.
 */
export default function Menu<T extends string>({
  icon,
  label,
  hint,
  value,
  options,
  onChange,
  more,
  align = 'right',
}: {
  icon: ReactNode
  label: string
  /** Explanation under the menu title */
  hint?: ReactNode
  value: T
  options: { value: T; title: string; detail?: ReactNode; example?: ReactNode }[]
  onChange: (value: T) => void
  /** A second, separate choice under the first */
  /** Which edge of the button the card lines up with */
  align?: 'left' | 'right'
  more?: { label: string; value: string; options: { value: string; title: string }[]; onChange: (value: string) => void }
}) {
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
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="rounded-small p-2 active:opacity-50"
      >
        {icon}
      </button>
      {open && (
        <div role="menu" className={`absolute top-full z-[1200] mt-1 max-h-[70dvh] w-64 overflow-y-auto rounded-card bg-surface shadow-xl ring-1 ring-separator ${align === 'left' ? 'left-0' : 'right-0'}`}>
          <p className="px-gutter pt-3 text-note font-semibold text-secondary uppercase">{label}</p>
          {hint && <p className="px-gutter pb-1 text-note text-secondary">{hint}</p>}
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={o.value === value}
              onClick={() => {
                onChange(o.value)
                setOpen(false)
              }}
              className="flex w-full items-center gap-3 px-gutter py-2.5 text-left hover:bg-fill/60 active:bg-fill"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-row font-medium">{o.title}</span>
                {o.detail && <span className="block text-note text-secondary">{o.detail}</span>}
              </span>
              {o.example != null && (
                <span className="rounded-control bg-fill px-2 py-0.5 text-body font-semibold tabular-nums">{o.example}</span>
              )}
              <CheckIcon className={`h-5 w-5 shrink-0 text-accent ${o.value === value ? '' : 'invisible'}`} />
            </button>
          ))}
          {more && (
            <div role="group" aria-label={more.label} className="border-t border-separator">
              <p className="px-gutter pt-3 text-note font-semibold text-secondary uppercase">{more.label}</p>
              {more.options.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={o.value === more.value}
                  onClick={() => {
                    more.onChange(o.value)
                    setOpen(false)
                  }}
                  className="flex w-full items-center gap-3 px-gutter py-2.5 text-left hover:bg-fill/60 active:bg-fill"
                >
                  <span className="min-w-0 flex-1 text-row font-medium">{o.title}</span>
                  <CheckIcon className={`h-5 w-5 shrink-0 text-accent ${o.value === more.value ? '' : 'invisible'}`} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
