import { canvasEdge } from '../lib/canvasEdge'
import type { CSSProperties } from 'react'
import type { RouteSummary } from '@gone/shared/api'
import { hex } from '@gone/shared/geo'
import { hasSnow, SNOW_PATH, withoutSnow } from '@gone/shared/snow'

const widths = new Map<string, number>()
/** How wide a line's standard badge is (px): 2 × its height, long names (133E❄) as they measure, once each */
export function badgeWidth(route: Pick<RouteSummary, 'shortName' | 'routeId'>) {
  const full = route.shortName ?? route.routeId
  const snow = hasSnow(full), label = snow ? withoutSnow(full) : full
  if (label.length + (snow ? 1 : 0) < 5) return SIZES.sm * 2
  let width = widths.get(full)
  if (width === undefined) {
    const s = SIZES.sm, probe = document.createElement('span')
    probe.textContent = label
    probe.className = 'font-sans whitespace-nowrap tabular-nums'
    probe.style.cssText = `position:absolute;visibility:hidden;font-size:${s * 0.58}px;font-weight:700;letter-spacing:${label.length > 3 ? '-0.02em' : 'normal'}`
    document.body.appendChild(probe)
    width = Math.max(s * 2, Math.ceil(probe.getBoundingClientRect().width + (snow ? s * 0.58 * 1.05 : 0) + s * 0.5))
    probe.remove()
    widths.set(full, width)
  }
  return width
}

/** Badge height in px; BKK's "vh-size". */
const SIZES = { sm: 24, lg: 32 } as const

/**
 * Line badge with BKK's proportions (bkk.hu .bkk-grid-vh-num): a 2s × s
 * rounded rectangle with a 5px radius at s = 24px. Always rectangular; round
 * shapes are for vehicle-type pictograms, not line numbers.
 * Uses the app's system font (BKK's Open Sans looked worse here).
 */
export default function RouteBadge({
  route,
  size = 'sm',
  fit = false,
  paint,
  onCanvas,
}: {
  /** It stands on the page itself, not on a card (`canvasEdge`) */
  onCanvas?: boolean
  /** Raw CSS colours instead of the route's own (the timetable's theme-following variants) */
  paint?: { background: string; color: string }
  /** Hug the label instead of the fixed 2:1 width (for dense rows) */
  fit?: boolean
  route: Pick<RouteSummary, 'shortName' | 'routeId' | 'color' | 'textColor'> & { type?: RouteSummary['type'] }
  size?: 'sm' | 'lg'
}) {
  const s = SIZES[size]
  const full = route.shortName ?? route.routeId
  const snow = hasSnow(full)
  const label = snow ? withoutSnow(full) : full
  // Shrink long labels so they fit the 2s width
  const base = s * 0.58
  // A long name (133E❄) keeps its full size and the badge grows wider instead of shrinking the text
  const long = label.length + (snow ? 1 : 0) >= 5
  const wide = fit || long
  const fontSize = wide ? base : Math.min(base, (s * 1.75) / (label.length * 0.62))
  const style: CSSProperties = {
    backgroundColor: paint?.background ?? hex(route.color, '#000000'),
    color: paint?.color ?? hex(route.textColor, '#ffffff'),
    boxShadow: canvasEdge(route.color, onCanvas),
    height: s,
    lineHeight: `${s}px`,
    width: wide ? undefined : s * 2,
    minWidth: fit ? s * 1.25 : long ? s * 2 : undefined,
    paddingInline: wide ? s * 0.25 : undefined,
    borderRadius: (5 * s) / 24,
    fontSize,
    fontWeight: 700,
    letterSpacing: label.length > 3 ? '-0.02em' : undefined,
  }
  return (
    <span className="inline-flex shrink-0 items-center justify-center font-sans whitespace-nowrap tabular-nums" style={style}>
      {label}
      {snow && (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ width: '0.95em', height: '0.95em', marginLeft: '0.1em' }}>
          <path d={SNOW_PATH} />
        </svg>
      )}
    </span>
  )
}
