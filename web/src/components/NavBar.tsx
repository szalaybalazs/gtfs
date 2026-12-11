import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import BackButton from './BackButton'

export default function NavBar({
  title,
  leading,
  trailing,
  children,
}: {
  /** Unused (kept for call sites) */
  menu?: boolean
  title?: ReactNode
  /** Unused (kept for call sites): Back shows on every page but Home */
  back?: { to?: string; label: string }
  leading?: ReactNode
  trailing?: ReactNode
  children?: ReactNode
}) {
  const { pathname } = useLocation()
  return (
    <header className="sticky top-0 z-10 border-b border-separator bg-canvas/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="mx-auto max-w-2xl px-gutter">
        <div className="flex h-11 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center">
            {/* Every page but Home has Back */}
            {pathname !== '/' && <BackButton />}
            {leading}
          </div>
          <div className="flex flex-1 items-center justify-end gap-1">
            {trailing}
          </div>
        </div>
        {/* Breathing room between the top bar and the big title */}
        {title && <h1 className="line-clamp-2 pt-2 pb-3 text-[30px] leading-tight font-bold tracking-tight">{title}</h1>}
        {children}
      </div>
    </header>
  )
}
