import { useEffect, useRef, useState } from 'react'
import type { Stop } from '@gone/shared/api'
import { useSearchTracking } from '../lib/analytics'
import { useT } from '@gone/shared/i18n'
import { score } from '@gone/shared/search'
import Dialog from './Dialog'
import { CheckIcon, SearchIcon, UpDownIcon } from './Icons'

/**
 * App-styled stop selector: a "From" row that opens a dialog listing the
 * direction's stops on the line colour, with search. Replaces a native select.
 */
export default function StopPicker({
  stops,
  value,
  color,
  onChange,
}: {
  stops: Stop[]
  value: Stop
  color: string
  onChange: (stopId: string) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  useSearchTracking(q, 'stop_picker')
  const selectedRef = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (!open) return
    selectedRef.current?.scrollIntoView({ block: 'center' })
  }, [open])

  const shown = q.trim() ? stops.filter((s) => score(q, s.name ?? '') > 0) : stops

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setQ('')
          setOpen(true)
        }}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-card bg-surface px-gutter list-row text-left hover:bg-fill/60 active:bg-fill"
      >
        <span className="w-[4.5rem] shrink-0 text-secondary">{t('picker.from')}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{value.name}</span>
        <UpDownIcon className="h-4 w-4 shrink-0 text-secondary" />
      </button>

      {open && (
        <Dialog label={t('picker.choose')} title={<h2>{t('picker.from')}</h2>} onClose={() => setOpen(false)}>
            <div className="sticky top-0 z-10 bg-canvas pb-3">
              <div className="flex h-9 items-center gap-1.5 rounded-control bg-fill px-2 text-secondary">
                <SearchIcon className="h-4 w-4 shrink-0" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t('search.stops')}
                  className="w-full bg-transparent text-row text-label outline-none placeholder:text-secondary"
                />
              </div>
            </div>
            <ol className="overflow-hidden rounded-card bg-surface">
              {shown.map((s, i) => {
                const selected = s.stopId === value.stopId
                return (
                  <li key={s.stopId} ref={selected ? selectedRef : undefined}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(s.stopId)
                        setOpen(false)
                      }}
                      className={`flex w-full items-center gap-3 pr-4 text-left hover:bg-fill/60 active:bg-fill ${selected ? 'bg-fill' : ''}`}
                    >
                      <span className="relative flex h-11 w-10 shrink-0 justify-center" aria-hidden>
                        {!q.trim() && (
                          <span
                            className={`absolute w-1.5 ${i === 0 ? 'top-1/2' : 'top-0'} ${i === shown.length - 1 ? 'bottom-1/2' : 'bottom-0'}`}
                            style={{ backgroundColor: color }}
                          />
                        )}
                        <span className="relative h-2.5 w-2.5 self-center rounded-full border-2 bg-surface" style={{ borderColor: color }} />
                      </span>
                      <span className={`min-w-0 flex-1 truncate text-row ${selected ? 'font-semibold' : ''}`}>{s.name ?? s.stopId}</span>
                      {selected && <CheckIcon className="h-5 w-5 shrink-0 text-accent" />}
                    </button>
                  </li>
                )
              })}
              {shown.length === 0 && <li className="p-5 text-center text-secondary">{t('search.noStopMatch', { q })}</li>}
            </ol>
        </Dialog>
      )}
    </>
  )
}
