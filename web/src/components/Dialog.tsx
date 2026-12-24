import { useEffect, useRef, type ReactNode } from 'react'
import { useT } from '@gone/shared/i18n'

/**
 * What belongs to the page you are on, over it: the browser's own `<dialog>`, which brings Escape (Android's Back too), the focus and
 * the backdrop. In the middle on a wide screen, along the bottom on a phone; nothing to drag. Mount it to open; `onClose`
 * is called once it has closed, however it was.
 */
export default function Dialog({ label, title, wide, onClose, children }: {
  label: string
  title: ReactNode
  /** For texts to read */
  wide?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const closed = useRef(onClose)
  useEffect(() => {
    closed.current = onClose
  })
  useEffect(() => {
    const el = ref.current!
    // (the event comes a moment later: opened again by then, it is an old one)
    const done = () => el.open || closed.current()
    el.showModal()
    el.addEventListener('close', done)
    return () => {
      el.removeEventListener('close', done)
      el.close()
    }
  }, [])
  const close = () => ref.current?.close()
  // A press that began inside (selecting text) and ended on the backdrop isn't a click on it
  const outside = useRef(false)
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onPointerDown={(e) => (outside.current = e.target === e.currentTarget)}
      onClick={(e) => e.target === e.currentTarget && outside.current && close()}
      // (flex, not open:flex: laid out from the start, so what is in it can scroll to its place as it mounts)
      className={`dialog m-auto max-h-[85dvh] flex w-full flex-col overflow-hidden rounded-sheet border border-edge bg-canvas text-label shadow-2xl max-md:mb-0 max-md:max-w-none max-md:rounded-b-none ${wide ? 'max-w-xl' : 'max-w-md'}`}
    >
      <div className="flex shrink-0 items-start justify-between gap-3 px-5 pt-5 pb-3">
        <div className="min-w-0 flex-1 text-title font-bold">{title}</div>
        <button type="button" onClick={close} className="-m-2 shrink-0 rounded-control p-2 text-row leading-[26px] font-semibold text-accent hover:bg-fill active:opacity-60">
          {t('common.done')}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-gutter pb-[calc(env(safe-area-inset-bottom)+1rem)]">{children}</div>
    </dialog>
  )
}
