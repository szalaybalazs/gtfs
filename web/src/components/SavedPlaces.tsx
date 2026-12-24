import { useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useT } from '@gone/shared/i18n'
import { HOME, planTo, removePlace, renamePlace, useSavedPlaces, type SavedPlace } from '@gone/shared/planner/places'
import Dialog from './Dialog'
import { HomeIcon, PinIcon, PlusIcon } from './Icons'

const PILL = 'flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-surface px-3 text-body font-medium select-none [-webkit-touch-callout:none] hover:bg-fill active:opacity-60'
const HOLD_MS = 450

/**
 * Home and the places you saved, as pills under the planner's form while there is nowhere to go yet (T-94): a tap plans the way there from where you are, a hold (or a right
 * click) changes one, the plus adds another: its address (/plan/to?save=new), then its name. As on Android.
 */
export default function SavedPlaces() {
  const t = useT()
  const navigate = useNavigate()
  const saved = useSavedPlaces()
  const [options, setOptions] = useState<SavedPlace | null>(null)
  const nameOf = (s: SavedPlace) => (s.id === HOME ? t('place.home') : s.name)
  const ask = (id: string, more = '') => navigate(`/plan/to?save=${encodeURIComponent(id)}${more}`)
  const rename = (s: SavedPlace) => {
    const name = window.prompt(t('place.name'), s.name)?.trim()
    if (name) renamePlace(s.id, name)
  }
  const action = (label: string, run: () => void, tone = '') => (
    <li>
      <button type="button" onClick={() => (setOptions(null), run())} className={`w-full px-gutter list-row text-left text-row hover:bg-fill/60 active:bg-fill ${tone}`}>
        {label}
      </button>
    </li>
  )
  return (
    <div className="flex flex-wrap gap-2">
      {!saved.some((s) => s.id === HOME) && (
        <button type="button" onClick={() => ask(HOME, '&go=1')} className={PILL}>
          <HomeIcon className="h-4 w-4 text-accent" />
          {t('place.setHome')}
        </button>
      )}
      {saved.map((s) => (
        <Pill key={s.id} onTap={() => planTo(s, t('place.home'))} onHold={() => setOptions(s)}>
          {s.id === HOME ? <HomeIcon className="h-4 w-4 shrink-0 text-accent" /> : <PinIcon className="h-4 w-4 shrink-0 text-accent" />}
          <span className="max-w-44 truncate">{nameOf(s)}</span>
        </Pill>
      ))}
      <button type="button" onClick={() => ask('new', '&go=1')} aria-label={t('place.add')} className={PILL}>
        <PlusIcon className="h-4 w-4 text-accent" />
      </button>
      {options && (
        <Dialog label={t('place.options')} title={<h2>{nameOf(options)}</h2>} onClose={() => setOptions(null)}>
          <ul className="divide-y divide-separator overflow-hidden rounded-card bg-surface">
            {action(t('place.change'), () => ask(options.id))}
            {options.id !== HOME && action(t('home.tab.rename'), () => rename(options))}
            {action(t('fav.remove'), () => removePlace(options.id), 'text-late')}
          </ul>
        </Dialog>
      )}
    </div>
  )
}

function Pill({ onTap, onHold, children }: { onTap: () => void; onHold: () => void; children: ReactNode }) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const held = useRef(false)
  const stop = () => clearTimeout(timer.current)
  const hold = () => {
    stop()
    if (held.current) return
    held.current = true
    onHold()
  }
  return (
    <button
      type="button"
      className={PILL}
      onPointerDown={(e) => {
        held.current = false
        if (e.button === 0) timer.current = setTimeout(hold, HOLD_MS)
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      // (the row is being scrolled)
      onPointerCancel={stop}
      onContextMenu={(e) => (e.preventDefault(), hold())}
      onClick={() => !held.current && onTap()}
    >
      {children}
    </button>
  )
}
