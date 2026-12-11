import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '@gone/shared/i18n'

type Props = {
  /** The transit map in its compact form */
  preview: ReactNode
  height?: number
  /** Tap opens this full screen (the transit map); it gets a close callback. */
  expand: (close: () => void) => ReactNode
}

/** A snippet of the transit map that opens it in full. */
export default function MiniMap({ preview, height = 260, expand }: Props) {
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
      <div className="relative overflow-hidden rounded-2xl" style={{ height }}>
        {preview}
        <button type="button" onClick={() => setFull(true)} aria-label={t('map.openFullScreen')} className="absolute inset-0 z-10 cursor-zoom-in">
          <span className="absolute right-2 bottom-2 rounded-full bg-surface/90 px-3 py-1 text-[13px] font-semibold shadow">{t('map.tapToExplore')}</span>
        </button>
      </div>
      {full && createPortal(<div className="fixed inset-0 left-[var(--sidebar)] z-[1150] bg-canvas">{expand(() => setFull(false))}</div>, document.body)}
    </>
  )
}
