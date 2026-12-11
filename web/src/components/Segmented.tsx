import type { ReactNode } from 'react'

/** Tabs inside a card or sheet: pills sharing the width, the picked one in the accent colour (iOS: PillTab.swift). */
export default function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: { value: T; label: ReactNode; ariaLabel?: string }[]
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.ariaLabel}
          onClick={() => onChange(o.value)}
          className={`flex min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-2 py-2.5 text-[15px] font-semibold transition-colors ${
            value === o.value ? 'bg-accent text-white' : 'bg-fill'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
