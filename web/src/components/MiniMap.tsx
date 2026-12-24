import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '@gone/shared/i18n'

type Props = {
  /** The transit map in its compact form */
  preview: ReactNode
  /** Its height, as a class */
  height?: string
  /** Tap opens this full screen (the transit map); it gets a close callback. */
  expand: (close: () => void) => ReactNode
}

/** A snippet of the transit map that opens it in full. */
export default function MiniMap({ preview, height = 'h-60', expand }: Props) {
  const t = useT()
  const [full, setFull] = useState(false)
  useEffect(() => {
    if (!full) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [full])
  return (
    <>
      <div className={`relative overflow-hidden rounded-card ${height}`}>
        {preview}
        <button type="button" onClick={() => setFull(true)} aria-label={t('map.openFullScreen')} className="absolute inset-0 z-10 cursor-zoom-in">
          <span className="absolute right-2 bottom-2 rounded-full bg-surface/90 px-3 py-1 text-note font-semibold shadow">{t('map.tapToExplore')}</span>
        </button>
      </div>
      {full && createPortal(<div className="fixed inset-0 left-[var(--sidebar)] z-[1150] bg-canvas">{expand(() => setFull(false))}</div>, document.body)}
    </>
  )
}
