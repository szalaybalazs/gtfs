import { useState, type ReactNode } from 'react'
import { useT } from '@gone/shared/i18n'
import Dialog from './Dialog'

type Props = {
  /** The transit map in its compact form */
  preview: ReactNode
  /** Its height, as a class */
  height?: string
  /** Tap opens this (the transit map) in a dialog over the page: full screen it looked like the Map page (owner, 2026-12-24). It gets a close callback. */
  expand: (close: () => void) => ReactNode
}

/** A snippet of the transit map that opens it in full. */
export default function MiniMap({ preview, height = 'h-60', expand }: Props) {
  const t = useT()
  const [full, setFull] = useState(false)
  return (
    <>
      <div className={`relative overflow-hidden rounded-card ${height}`}>
        {preview}
        <button type="button" onClick={() => setFull(true)} aria-label={t('map.openFullScreen')} className="absolute inset-0 z-10 cursor-zoom-in">
          <span className="absolute right-2 bottom-2 rounded-full bg-surface/90 px-3 py-1 text-note font-semibold shadow">{t('map.tapToExplore')}</span>
        </button>
      </div>
      {full && (
        <Dialog label={t('common.map')} onClose={() => setFull(false)}>
          {expand}
        </Dialog>
      )}
    </>
  )
}
