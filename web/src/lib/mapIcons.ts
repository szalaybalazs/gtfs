import type { RouteRef, Station } from '@gone/shared/api'
import { CATEGORIES, categoryOf, type Category } from '@gone/shared/categories'
import { hex } from '@gone/shared/geo'
import { hasSnow, snowSvg, withoutSnow } from '@gone/shared/snow'
import type { HtmlMarker } from './glmap'

/** Zoom levels (MapLibre, 512 px tiles): stop groups from GROUPS_ZOOM, single stops + outline from STOPS_ZOOM. */
export const GROUPS_ZOOM = 14
export const BADGES_ZOOM = 15
export const STOPS_ZOOM = 16

/** HTML for map markers: stop groups, single stops, vehicles. Shared by every map. */
/** The most prominent vehicle type at a stop decides its colour and pictogram. */
export function mainCategory(routes: RouteRef[]): Category {
  const keys = new Set(routes.map((r) => categoryOf(r).key))
  return CATEGORIES.find((c) => keys.has(c.key)) ?? CATEGORIES[CATEGORIES.length - 1]
}

const esc = (s: string) => s.replace(/[<>&"]/g, '')

/** Variants (56A, 56É…) are left out when the base line (56) is there too. */
export function baseLines(routes: RouteRef[]): RouteRef[] {
  const names = new Set(routes.map((r) => r.shortName))
  return routes.filter((r) => {
    const m = /^(\d+)\p{L}$/u.exec(r.shortName ?? '')
    return !(m && names.has(m[1]))
  })
}

/** Tiny badges (HTML, for map markers): one row up to four, else two even rows; a grey "…" badge when there are more than fit. */
function badgesHtml(allRoutes: RouteRef[], max = 8, justify = 'center') {
  const routes = baseLines(allRoutes)
  const shown = routes.slice(0, max)
  const more = routes.length - shown.length
  const badge = (r: RouteRef) =>
    `<span style="background:${hex(r.color, '#000')};color:${hex(r.textColor, '#fff')};font:700 10px/14px system-ui;padding:0 4px;min-width:14px;text-align:center;border-radius:3px">${esc(withoutSnow(r.shortName ?? ''))}${hasSnow(r.shortName) ? snowSvg(0.9) : ''}</span>`
  const ellipsis = `<span style="background:#6b7280;color:#fff;font:700 10px/14px system-ui;padding:0 4px;min-width:14px;text-align:center;border-radius:3px">…</span>`
  const perRow = shown.length > 4 ? Math.ceil(shown.length / 2) : Math.max(shown.length, 1)
  const rows: string[][] = []
  for (let i = 0; i < shown.length; i += perRow) rows.push(shown.slice(i, i + perRow).map(badge))
  if (more > 0 && rows.length) rows[rows.length - 1].push(ellipsis)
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
  const c = mainCategory(station.routes)
  // Coloured by the stop's first line (a metro platform is metro-coloured), else by the main kind of vehicle there
  const first = baseLines(station.routes)[0]
  const color = first ? hex(first.color, c.color) : c.color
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
const UNASSIGNED = '#6b727e'
export function vehicleIcon(route: RouteRef | null, bearing: number | null): Icon {
  const c = route ? categoryOf(route) : CATEGORIES[CATEGORIES.length - 1]
  // No line assigned: a grey-slate of its own, so it doesn't read as one of the line colours
  const bg = route ? hex(route.color, c.color) : UNASSIGNED
  const fg = hex(route?.textColor, '#ffffff')
  const label = esc(withoutSnow(route?.shortName ?? ''))
  const snow = hasSnow(route?.shortName)
  const size = label.length > 3 ? 34 : 28
  // The halo is always here (hidden); selecting it only changes its style (glmap), so it grows in instead of appearing
  return {
    html:
      // Only the disc takes taps (pointer-events), so of overlapping vehicles the one drawn on top gets the tap, not one whose
      // invisible box (or arrow) reaches over it; glmap turns the marker's own box off for markers with a data-disc
      `<div style="position:relative;width:${size}px;height:${size}px;pointer-events:none">` +
      // The heading arrow on the rim: only at full size; fades and scales in like a stop's badges
      (bearing != null
        ? `<div data-arrow="1" style="position:absolute;inset:-7px;transform:rotate(${Math.round(bearing)}deg) scale(calc(.6 + .4 * var(--vl,1)));opacity:var(--vl,1);transition:opacity .2s ease,transform .2s ease"><div style="margin:0 auto;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:7px solid ${bg}"></div></div>`
        : '') +
      `<div data-halo="1" style="position:absolute;inset:-7px;border-radius:50%;background:${bg};opacity:0;transform:scale(0.6);transition:transform .25s cubic-bezier(.34,1.56,.64,1),opacity .2s ease;pointer-events:none"></div>` +
      `<div data-disc="1" style="position:absolute;inset:calc((${size} - var(--vd,28) - ${size - 28} * (var(--vd,28) - 14) / 14) / 2 * 1px);box-sizing:border-box;border-radius:50%;background:${bg};color:${fg};border:2px solid #fff;display:flex;align-items:center;justify-content:center;overflow:hidden;pointer-events:auto;font:700 ${label.length > 3 ? 9 : 11}px system-ui;transition:inset .25s cubic-bezier(.4,0,.2,1)">` +
      `<span data-label="1" style="display:block;transform:scale(calc(.6 + .4 * var(--vl,1)));opacity:var(--vl,1);transition:opacity .2s ease,transform .2s ease">${label}${snow ? snowSvg(0.9) : ''}</span></div></div>`,
    size: [size, size],
  }
}
