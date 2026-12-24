import { useEffect, useRef, type ReactNode } from 'react'
import { useT } from '@gone/shared/i18n'

/**
 * What belongs to the page you are on, over it: the browser's own `<dialog>`, which brings Escape (Android's Back too), the focus and
 * the backdrop. In the middle, on a phone too (owner, 2026-12-24); nothing to drag. Mount it to open; `onClose`
 * is called once it has closed, however it was.
 */
export default function Dialog({ label, title, wide, onClose, children }: {
  label: string
  /** None: `children` fill it, as large as there is room for (a map), and close it themselves */
  title?: ReactNode
  /** For texts to read */
  wide?: boolean
  onClose: () => void
  children: ReactNode | ((close: () => void) => ReactNode)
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
  const content = typeof children === 'function' ? children(close) : children
  // A press that began inside (selecting text) and ended on the backdrop isn't a click on it
  const outside = useRef(false)
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onPointerDown={(e) => (outside.current = e.target === e.currentTarget)}
      onClick={(e) => e.target === e.currentTarget && outside.current && close()}
      // (flex, not open:flex: laid out from the start, so what is in it can scroll to its place as it mounts)
      className={`dialog m-auto flex w-full flex-col overflow-hidden rounded-sheet border border-edge bg-canvas text-label shadow-2xl ${title == null ? 'h-[min(56rem,calc(100dvh-4rem-env(safe-area-inset-top)-env(safe-area-inset-bottom)))] max-h-none max-w-[min(80rem,calc(100vw-1.5rem))] md:max-w-[min(80rem,calc(100vw-4rem))]' : `max-h-[min(85dvh,calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom)))] ${wide ? 'max-w-[min(36rem,calc(100vw-1.5rem))]' : 'max-w-[min(28rem,calc(100vw-1.5rem))]'}`}`}
    >
      {title == null ? (
        content
      ) : (
        <>
      <div className="flex shrink-0 items-start justify-between gap-3 px-5 pt-5 pb-3">
        <div className="min-w-0 flex-1 text-title font-bold">{title}</div>
        <button type="button" onClick={close} className="-m-2 shrink-0 rounded-control p-2 text-row leading-[26px] font-semibold text-accent hover:bg-fill active:opacity-60">
          {t('common.done')}
        </button>
      </div>
      {/* As tall as what is in it, less only when that is too much (flex-initial, not flex-1: iOS 18 takes its 0 % as no height at all, and
          the dialog closed up to its title; owner's iPhone, 2026-12-24) */}
      <div className="min-h-0 flex-initial overflow-y-auto overscroll-contain px-gutter pb-4">{content}</div>
        </>
      )}
    </dialog>
  )
}
