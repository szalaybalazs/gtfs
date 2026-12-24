import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useT } from '@gone/shared/i18n'
import { CloseIcon } from './Icons'

/** What was tapped on the map: a small fixed card at its bottom, with one button to its page (nothing to drag, no page inside). */
export default function MapCard({ onClose, action, children }: { onClose: () => void; action: { to: string; label: string } | null; children: ReactNode }) {
  const t = useT()
  return (
    <section data-map-card className="map-card absolute inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-20 rounded-card bg-surface p-gutter shadow-xl md:right-auto md:bottom-6 md:left-6 md:w-96">
      <button type="button" onClick={onClose} aria-label={t('card.close')} className="absolute top-2 right-2 rounded-full bg-fill p-2 hover:opacity-80 active:opacity-60">
        <CloseIcon className="h-4 w-4" />
      </button>
      {children}
      {action && (
        <Link to={action.to} className="mt-3 block rounded-control bg-accent py-3 text-center text-row font-semibold text-white hover:opacity-90 active:opacity-60">
          {action.label}
        </Link>
      )}
    </section>
  )
}
