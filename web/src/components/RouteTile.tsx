import { useRef } from 'react'
import { Link } from 'react-router'
import type { RouteSummary } from '@gone/shared/api'
import { ALERT_DOT } from '@gone/shared/alerts'
import { hex } from '@gone/shared/geo'
import { getLocale, translate } from '@gone/shared/i18n'
import { canvasEdge } from '../lib/canvasEdge'
import { hasSnow, SNOW_PATH, withoutSnow } from '@gone/shared/snow'

type TileRoute = Pick<RouteSummary, 'routeId' | 'shortName' | 'color' | 'textColor'> &
  Partial<Pick<RouteSummary, 'desc' | 'longName'>>

const LONG_PRESS_MS = 450

/**
 * Big coloured line button with BKK badge proportions.
 * With `onSelect`: long-press selects the line; while `selecting`, a tap toggles it instead of opening it.
 */
export default function RouteTile({
  route,
  selected,
  selecting,
  onSelect,
  to,
  onCanvas,
  changed,
}: {
  route: TileRoute
  /** Where the tile goes (default: the line's page) */
  to?: string
  /** It stands on the page itself, not on a card */
  onCanvas?: boolean
  /** Marked with a dot: a service change on the line */
  changed?: boolean
  selected?: boolean
  selecting?: boolean
  onSelect?: () => void
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const pressed = useRef(false)
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  return (
    <Link
      to={to ?? `/routes/${encodeURIComponent(route.routeId)}`}
      title={route.desc ?? route.longName ?? undefined}
      aria-pressed={selecting ? !!selected : undefined}
      onPointerDown={(e) => {
        if (!onSelect) return
        pressed.current = false
        start.current = { x: e.clientX, y: e.clientY }
        cancel()
        timer.current = setTimeout(() => {
          pressed.current = true
          navigator.vibrate?.(15)
          onSelect()
        }, LONG_PRESS_MS)
      }}
      onPointerMove={(e) => {
        // A scroll is not a long-press
        if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) cancel()
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onContextMenu={(e) => onSelect && e.preventDefault()}
      onClick={(e) => {
        if (pressed.current) {
          // The long-press already selected it
          e.preventDefault()
          pressed.current = false
        } else if (selecting && onSelect) {
          e.preventDefault()
          onSelect()
        }
      }}
      // Same proportions as the badge (2:1, corners 5/24 of the height at any size: 10.42% of the width / 20.83% of the height), just larger
      className={`relative flex aspect-[2/1] w-full items-center justify-center rounded-[10.4167%/20.8333%] px-1 text-section font-bold select-none [-webkit-touch-callout:none] active:opacity-70 ${selected ? 'ring-[3px] ring-accent ring-offset-2 ring-offset-canvas' : ''} ${selecting && !selected ? 'opacity-60' : ''}`}
      style={{ backgroundColor: hex(route.color, '#000000'), color: hex(route.textColor, '#ffffff'), boxShadow: canvasEdge(route.color, onCanvas && !selected) }}
    >
      <span className="inline-flex items-center truncate">
        {withoutSnow(route.shortName ?? route.routeId)}
        {hasSnow(route.shortName) && (
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ width: '0.95em', height: '0.95em', marginLeft: '0.1em' }}>
            <path d={SNOW_PATH} />
          </svg>
        )}
      </span>
      {/* With an edge in the card's colour: most trams are as yellow */}
      {changed && (
        <span className="absolute -top-[5px] -right-[5px] h-3.5 w-3.5 rounded-full border-2 border-surface" style={{ backgroundColor: ALERT_DOT }}>
          <span className="sr-only">, {translate(getLocale(), 'alerts.title')}</span>
        </span>
      )}
      {selected && (
        <span className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-tag text-white ring-2 ring-canvas">
          ✓
        </span>
      )}
    </Link>
  )
}
