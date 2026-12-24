import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { useT } from '@gone/shared/i18n'
import { TimeOrderIcon, TimetableViewIcon } from './Icons'

export type View = 'departures' | 'timetable'

/** Departures vs timetable, kept in ?view=. */
export function useView(): [View, (v: View) => void] {
  const [params, setParams] = useSearchParams()
  const view: View = params.get('view') === 'timetable' ? 'timetable' : 'departures'
  const set = (v: View) =>
    setParams(
      (p) => {
        if (v === 'timetable') p.set('view', v)
        else p.delete('view')
        return p
      },
      { replace: true },
    )
  return [view, set]
}

/** Nav bar button: shows the icon of the view you'd switch to (grid = timetable, menu = departures). */
export default function ViewToggle() {
  const t = useT()
  const [view, setView] = useView()
  const next: View = view === 'departures' ? 'timetable' : 'departures'
  return (
    <button
      type="button"
      onClick={() => setView(next)}
      aria-label={next === 'timetable' ? t('view.showTimetable') : t('view.showDepartures')}
      className="rounded-small p-2 active:opacity-50"
    >
      {next === 'timetable' ? <TimetableViewIcon className="h-6 w-6" /> : <TimeOrderIcon className="h-6 w-6" />}
    </button>
  )
}

/**
 * The in-section switch (as on iOS): two icons, the chosen one accent-coloured, a dot under it that slides across.
 */
export function ViewSwitch({ value, onChange }: { value: View; onChange: (v: View) => void }) {
  const t = useT()
  const options: { view: View; label: string; icon: ReactNode }[] = [
    // Left to right as on iOS: timetable, then time order
    { view: 'timetable', label: t('view.showTimetable'), icon: <TimetableViewIcon className="h-5 w-5" /> },
    { view: 'departures', label: t('view.showDepartures'), icon: <TimeOrderIcon className="h-5 w-5" /> },
  ]
  const index = options.findIndex((o) => o.view === value)
  return (
    <div className="relative flex gap-1">
      {options.map((o) => (
        <button
          key={o.view}
          type="button"
          aria-label={o.label}
          aria-pressed={o.view === value}
          onClick={() => onChange(o.view)}
          className={`flex h-8 w-8 items-center justify-center ${o.view === value ? 'text-accent' : 'text-secondary/70'}`}
        >
          {o.icon}
        </button>
      ))}
      <span
        className="pointer-events-none absolute bottom-0 left-[14px] h-1 w-1 rounded-full bg-accent transition-transform duration-300"
        style={{ transform: `translateX(${index * 36}px)` }}
      />
    </div>
  )
}
