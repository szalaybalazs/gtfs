import type { RouteRef, Station } from '@gone/shared/api'
import { hex } from '@gone/shared/geo'
import { badgeRows, stopColor, vehicleLook } from '@gone/shared/mapData'
import { hasSnow, snowSvg, withoutSnow } from '@gone/shared/snow'
import type { HtmlMarker } from './glmap'

// Zoom levels and the pure marker logic (colours, badge rows) are shared with the Android map
export { BADGES_ZOOM, GROUPS_ZOOM, STOPS_ZOOM, baseLines, mainCategory } from '@gone/shared/mapData'

/** HTML for map markers: stop groups, single stops, vehicles. Shared by every map. */
const esc = (s: string) => s.replace(/[<>&"]/g, '')

/** Tiny badges (HTML, for map markers): one row up to four, else two even rows; a grey "…" badge when there are more than fit. */
function badgesHtml(allRoutes: RouteRef[], max = 8, justify = 'center') {
  const { rows: badgeRowsOf, more } = badgeRows(allRoutes, max)
  const badge = (r: RouteRef) =>
    `<span style="background:${hex(r.color, '#000')};color:${hex(r.textColor, '#fff')};font:700 10px/14px system-ui;padding:0 4px;min-width:14px;text-align:center;border-radius:3px">${esc(withoutSnow(r.shortName ?? ''))}${hasSnow(r.shortName) ? snowSvg(0.9) : ''}</span>`
  const ellipsis = `<span style="background:#6b7280;color:#fff;font:700 10px/14px system-ui;padding:0 4px;min-width:14px;text-align:center;border-radius:3px">…</span>`
  const rows = badgeRowsOf.map((r) => r.map(badge))
  if (more) rows[rows.length - 1].push(ellipsis)
  return `<div style="display:flex;flex-direction:column;gap:2px;align-items:${justify === 'center' ? 'center' : 'flex-start'};white-space:nowrap">${rows
    .map((r) => `<div style="display:flex;gap:2px">${r.join('')}</div>`)
    .join('')}</div>`
}

export type Icon = Pick<HtmlMarker, 'html' | 'size' | 'anchor' | 'badges'>

/**
 * Stop group or platform, like the iOS map: zoomed out just the dot; closer in a small dot with its first few
 * line badges under it (the name and direction are on the card once tapped). Coloured by the main kind of vehicle there.
 */
export function groupIcon(station: Pick<Station, 'name' | 'routes'>, withBadges: boolean, selected = false): Icon {
  // Coloured by the stop's first line (a metro platform is metro-coloured), else by the main kind of vehicle there
  const color = stopColor(station.routes)
  // Selection scales only the dot (glmap, through data-dot), so the dot grows and the labels stay put
  const d = 15
  void selected
  return {
    badges: withBadges,
    // Zoomed out the badges are left off: just the dot
    html:
      `<div data-dot="1" style="position:absolute;left:${-d / 2}px;top:${-d / 2}px;width:${d}px;height:${d}px;box-sizing:border-box;border-radius:50%;background:${color};border:2px solid #fff;transition:transform .2s cubic-bezier(.34,1.56,.64,1)"></div>` +
      // Always in the markup; glmap shows or hides it in place (data-badges), so zooming fades them instead of swapping the marker's HTML
      `<div data-badges="1" style="position:absolute;left:0;top:${d / 2 + 2}px;transform:translateX(-50%) scale(.6);transform-origin:top center;opacity:0;padding:4px;transition:opacity .2s ease,transform .2s ease">${badgesHtml(station.routes)}</div>`,
  }
}

/**
  * Vehicle: a round marker in the line's colour with its number and a heading arrow on the rim.
 * The markup is the same zoomed out or in: below the group zoom the map sets `compact` on the marker (glmap), which shrinks the
 * disc and fades the number and arrow, in place, so zooming animates instead of swapping one marker for another.
 */
export const VEHICLE_DOT = 18
/** `full`: always at full size with its number and heading arrow (a trip's own vehicle), whatever the zoom */
export function vehicleIcon(route: RouteRef | null, bearing: number | null, full = false): Icon {
  // No line assigned: a grey-slate of its own, so it doesn't read as one of the line colours
  const { bg, fg, label, snow } = vehicleLook(route)
  const size = label.length > 3 ? 34 : 28
  // The halo is always here (hidden); selecting it only changes its style (glmap), so it grows in instead of appearing.
  // It reaches a quarter of the disc past its rim, so it shrinks with it
  const html =
      // Only the disc takes taps (pointer-events), so of overlapping vehicles the one drawn on top gets the tap, not one whose
      // invisible box (or arrow) reaches over it; glmap turns the marker's own box off for markers with a data-disc
      `<div style="position:relative;width:${size}px;height:${size}px;pointer-events:none">` +
      // The heading arrow on the rim. Zoomed out it shrinks with the disc to a small one on the dot's rim (it is what tells a
      // vehicle from a stop there). A white edge (a larger white triangle behind) like the disc's rim: it points along the
      // trip's own line, in the same colour
      (bearing != null
        ? `<div data-arrow="1" style="position:absolute;inset:-7px;transform:rotate(${Math.round(bearing)}deg) scale(calc(.55 + .45 * var(--vl,1)));transition:transform .25s cubic-bezier(.4,0,.2,1)"><div style="position:relative;margin:0 auto;width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-bottom:10px solid #fff;top:-2px"><div style="position:absolute;left:-5px;top:2.5px;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:7px solid ${bg}"></div></div></div>`
        : '') +
      `<div data-halo="1" style="position:absolute;inset:calc(((${size} - var(--vd,28) - ${size - 28} * (var(--vd,28) - 14) / 14) / 2 - var(--vd,28) / 4) * 1px);border-radius:50%;background:${bg};opacity:0;transform:scale(0.6);transition:transform .25s cubic-bezier(.34,1.56,.64,1),opacity .2s ease,inset .25s cubic-bezier(.4,0,.2,1);pointer-events:none"></div>` +
      `<div data-disc="1" style="position:absolute;inset:calc((${size} - var(--vd,28) - ${size - 28} * (var(--vd,28) - 14) / 14) / 2 * 1px);box-sizing:border-box;border-radius:50%;background:${bg};color:${fg};border:2px solid #fff;display:flex;align-items:center;justify-content:center;overflow:hidden;pointer-events:auto;font:700 ${label.length > 3 ? 9 : 11}px system-ui;transition:inset .25s cubic-bezier(.4,0,.2,1)">` +
      `<span data-label="1" style="display:block;transform:scale(calc(.6 + .4 * var(--vl,1)));opacity:var(--vl,1);transition:opacity .2s ease,transform .2s ease">${label}${snow ? snowSvg(0.9) : ''}</span></div></div>`
  // The zoom-driven size (--vd, --vl) pinned at full: zoomed out a trip's vehicle would otherwise be a dot like its stops
  return { html: full ? html.replace(/var\(--vd,28\)/g, '28').replace(/var\(--vl,1\)/g, '1') : html, size: [size, size] }
}
