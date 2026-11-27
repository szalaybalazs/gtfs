import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import RollingNumber from './RollingNumber'
import { Link } from 'react-router'
import type { Departure, RouteRef } from '@gone/shared/api'
import type { Favorite, FavoriteDraft } from '@gone/shared/favorites'
import { useT } from '@gone/shared/i18n'
import { useDepartures } from '@gone/shared/useDepartures'
import { useNow } from '@gone/shared/useTimetable'
import { ChevronIcon, LiveIcon } from './Icons'
import { useAlerts } from './Alerts'
import RouteBadge from './RouteBadge'
import { countdown, justLeftValue } from '@gone/shared/countdown'
import { realtimeStatus } from '@gone/shared/realtimeStatus'
import { snapshotStation, useStopsSnapshot } from '@gone/shared/stopsSnapshot'
import { formatTime } from '@gone/shared/time'

/** How many upcoming departures a favourite row shows. */
const MAX_TIMES = 8

/**
 * Upcoming departures in time order, with back-to-back departures of the same
 * line merged: [1] 1', 5'  [2] 7'  [1] 10'.
 */
// A departure that has left stays for LEAVE_S seconds, but only if it was on screen before it left:
// a later update that still has it in the past doesn't bring it back.
const LEAVE_S = 10
const departureKey = (d: Departure) => `${d.tripId}-${d.serviceDate}-${d.stopId}`

function runs(departures: Departure[], now: Date, onlyRoute?: string | string[], shownBefore?: Set<string>) {
  const only = onlyRoute == null ? null : new Set(Array.isArray(onlyRoute) ? onlyRoute : [onlyRoute])
  const out: { route: RouteRef; times: Departure[] }[] = []
  const upcoming = departures
    .filter((d) => {
      if (!d.route || (only && !only.has(d.route.routeId))) return false
      const t = new Date(d.departure).getTime()
      if (t >= now.getTime()) return true
      return !!shownBefore?.has(departureKey(d)) && t >= now.getTime() - LEAVE_S * 1000
    })
    .sort((a, b) => a.departure.localeCompare(b.departure))
    .slice(0, MAX_TIMES)
  for (const d of upcoming) {
    const last = out[out.length - 1]
    if (last && last.route.routeId === d.route!.routeId) last.times.push(d)
    else out.push({ route: d.route!, times: [d] })
  }
  return out
}

/**
 * The one favourites layout, in time order: [1] 1', 5'  [2] 7'  [1] 10' …
 * Side-scrollable when it doesn't fit. Times are coloured by realtime status.
 */
/**
 * Keeps an item on screen for `ms` after it has gone, so it can fade out in place, and puts it back where it was.
 * Returns every item with a `leaving` flag and a React `k`. If an item goes and comes back, the old copy is dropped and
 * the new one gets a new `k`, so it appears as a new item (it doesn't reappear in its old place). A swap is only a move.
 * What has gone is worked out during render: found any later, its element would be removed and made again, already gone.
 */
function useLingering<T>(items: T[], key: (t: T) => string, ms = 420): { item: T; leaving: boolean; k: string }[] {
  const sig = items.map(key).join('|')
  const latest = useRef(items)
  const [state, setState] = useState(() => ({ sig, gone: [] as { item: T; index: number; k: string }[], generation: new Map<string, number>() }))
  const present = new Set(items.map(key))
  let { gone, generation } = state
  if (state.sig !== sig) {
    const removed = latest.current
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => !present.has(key(item)))
      .map(({ item, index }) => ({ item, index, k: `${key(item)}@${generation.get(key(item)) ?? 0}` }))
    // Going again later is a new appearance: a new generation for the key
    generation = new Map(generation)
    for (const r of removed) generation.set(key(r.item), (generation.get(key(r.item)) ?? 0) + 1)
    // A leaving copy is dropped as soon as its key is back (the new one takes its place)
    gone = [...gone.filter((g) => !present.has(key(g.item))), ...removed]
    setState({ sig, gone, generation })
  }
  useLayoutEffect(() => {
    latest.current = items
  })
  useEffect(() => {
    if (state.gone.length === 0) return
    const timer = window.setTimeout(() => setState((s) => ({ ...s, gone: [] })), ms)
    return () => window.clearTimeout(timer)
  }, [state.gone, ms])
  const out = items.map((item) => ({ item, leaving: false, k: `${key(item)}@${generation.get(key(item)) ?? 0}` }))
  for (const g of gone.filter((g) => !present.has(key(g.item))).sort((x, y) => x.index - y.index)) {
    out.splice(Math.min(g.index, out.length), 0, { item: g.item, leaving: true, k: g.k })
  }
  return out
}

/**
 * A piece of the row that fades in from the left (or out to the left) and opens or closes its width,
 * so the pieces after it slide over. With `appear`, mounts closed and opens on the next frame, so new ones animate too.
 */
function Pop({ leaving, appear, delay = 0, gap = '', children }: { leaving: boolean; appear: boolean; delay?: number; gap?: string; children: ReactNode }) {
  const [mounted, setMounted] = useState(!appear)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  const open = mounted && !leaving
  return (
    <span
      className={`grid shrink-0 transition-[grid-template-columns,margin,opacity,translate] duration-300 ease-out ${
        open ? 'grid-cols-[1fr] translate-x-0 opacity-100' : `grid-cols-[0fr] -translate-x-3 opacity-0 ${gap}`
      }`}
      style={{ transitionDelay: `${delay}ms` }}
    >
      <span className="flex min-w-0 items-center overflow-hidden">{children}</span>
    </span>
  )
}

/** One line in the row: its badge and its times, each time popping in (or out) with a stagger. */
function LineGroup({ route, times, now, appear }: { route: RouteRef; times: Departure[]; now: Date; appear: boolean }) {
  const timesNow = useLingering(times, departureKey)
  return (
    <Pop leaving={false} appear={appear}>
      <span className="flex items-center gap-2">
        <RouteBadge route={route} fit />
        {/* Countdowns as on the Lines board, all at the small size so a row of several lines stays even */}
        <span className="flex items-baseline gap-2 text-[17px] font-semibold whitespace-nowrap tabular-nums">
          {/* Closed, a time also takes back the gap after it, so nothing jumps when it is removed or added */}
          {timesNow.map(({ item: d, leaving: gone, k }) => (
            <Pop key={k} leaving={gone} appear={appear} gap="-mr-2">
              <ShortTime d={d} now={now} />
            </Pop>
          ))}
        </span>
      </span>
    </Pop>
  )
}

/**
 * When runs move (they swap places, 61 56 -> 56 61, or one leaves), React moves their elements at once; this slides each one
 * from where it was, one after the other (FLIP with the Web Animations API, so it doesn't touch Pop's own transitions).
 * A run that has gone slides out to the left, as a copy left where it was. `keys` are the children's keys in order.
 */
function useRowMoves(ref: React.RefObject<HTMLElement | null>, keys: string[]) {
  const last = useRef(new Map<string, { el: HTMLElement; left: number; top: number }>())
  useLayoutEffect(() => {
    const row = ref.current
    if (!row) return
    const kids = Array.from(row.children).filter((c) => !c.hasAttribute('data-ghost')) as HTMLElement[]
    const prev = last.current
    const next = new Map(keys.flatMap((k, i) => (kids[i] ? [[k, { el: kids[i], left: kids[i].offsetLeft, top: kids[i].offsetTop }] as const] : [])))
    last.current = next
    // An empty row is the placeholder, not everything leaving
    if (keys.length === 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const gone = [...prev].filter(([k]) => !next.has(k))
    for (const [, was] of gone) {
      const ghost = was.el.cloneNode(true) as HTMLElement
      ghost.setAttribute('data-ghost', '')
      ghost.setAttribute('aria-hidden', 'true')
      Object.assign(ghost.style, { position: 'absolute', left: `${was.left}px`, top: `${was.top}px`, pointerEvents: 'none' })
      row.appendChild(ghost)
      ghost.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateX(-32px)', opacity: 0 }], { duration: 260, easing: 'ease-in', fill: 'forwards' }).onfinish = () => ghost.remove()
    }
    let moved = 0
    for (const [k, { el, left }] of next) {
      const was = prev.get(k)
      if (!was || was.left === left) continue
      // Widths also change as times tick: only a run leaving or a swap is animated
      if (gone.length === 0 && [...prev.keys()].filter((x) => next.has(x)).join('|') === keys.filter((x) => prev.has(x)).join('|')) continue
      el.animate([{ transform: `translateX(${was.left - left}px)` }, { transform: 'none' }], {
        duration: 300,
        delay: (gone.length ? 120 : 0) + moved++ * 60,
        easing: 'ease-out',
        fill: 'backwards',
      })
    }
  })
}

/**
 * Names each run so it stays the same element while any of its departures does: when the first run leaves, a later run of
 * the same line keeps its own badge instead of taking over the one that left.
 */
function useRunKeys(groups: { times: Departure[]; route: RouteRef }[]) {
  const known = useRef(new Map<string, string>())
  const taken = new Set<string>()
  const keys = groups.map((g) => {
    const first = `${g.route.routeId}#${departureKey(g.times[0])}`
    let k = g.times.map((d) => known.current.get(departureKey(d))).find((x) => x != null && !taken.has(x)) ?? first
    while (taken.has(k)) k += '+'
    taken.add(k)
    return k
  })
  useEffect(() => {
    if (groups.length) known.current = new Map(groups.flatMap((g, i) => g.times.map((d) => [departureKey(d), keys[i]] as const)))
  })
  return keys
}

function LineTimesRow({ departures, pending, onlyRoute, fallback }: { departures: Departure[]; pending: boolean; onlyRoute?: string | string[]; fallback: RouteRef[] }) {
  const now = useNow(1_000)
  const shown = useRef(new Set<string>())
  const groups = runs(departures, now, onlyRoute, shown.current)
  // What is on screen now is what may linger after it leaves
  useEffect(() => {
    shown.current = new Set(groups.flatMap((g) => g.times.map(departureKey)))
  })
  const keys = useRunKeys(groups)
  // What the row opens with is just there; only what arrives later pops in
  const [appear, setAppear] = useState(false)
  useEffect(() => {
    if (!pending) setAppear(true)
  }, [pending])
  const rowRef = useRef<HTMLDivElement>(null)
  useRowMoves(rowRef, pending ? [] : keys)
  return (
    <div ref={rowRef} className="relative -mx-gutter flex items-center gap-2.5 overflow-x-auto px-gutter pb-0.5 [scrollbar-width:none]">
      {pending || groups.length === 0
        ? fallback.map((r) => (
            <span key={r.routeId} className="flex shrink-0 items-center gap-2">
              <RouteBadge route={r} fit />
              <span className="text-[15px] text-secondary">{pending ? '…' : '–'}</span>
            </span>
          ))
        : groups.map(({ route, times }, i) => <LineGroup key={keys[i]} route={route} times={times} now={now} appear={appear} />)}
    </div>
  )
}

/** A small "Üzemzavar" tag while any of these lines / stops has a service alert in effect */
function DisruptionTag({ routeIds, stopIds }: { routeIds: string[]; stopIds: string[] }) {
  const t = useT()
  const alerts = useAlerts(routeIds, stopIds)
  // Only a disruption in effect right now: started, and not yet over
  const now = Date.now()
  const active = (alerts.data?.alerts ?? []).some(
    (a) => (!a.start || new Date(a.start).getTime() <= now) && (!a.end || new Date(a.end).getTime() > now),
  )
  if (!active) return null
  return (
    <span className="alert-card inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] leading-[20px] font-semibold text-alert-text">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 3 2.5 20h19L12 3Z" />
        <path d="M12 10v4M12 17.2v.1" />
      </svg>
      {t('fav.disruption')}
    </span>
  )
}

function Card({
  title,
  subtitle,
  to,
  link,
  children,
  alertsFor,
}: {
  title: string
  subtitle?: string | null
  to: string
  link: boolean
  children: React.ReactNode
  /** Lines and stops to check for service alerts (shows a small tag by the title) */
  alertsFor?: { routeIds: string[]; stopIds: string[] }
}) {
  const body = (
    <div className="px-gutter py-row">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[17px] font-semibold">
            <span className="truncate">{title}</span>
            {alertsFor && <DisruptionTag {...alertsFor} />}
          </p>
          {subtitle && <p className="truncate text-[13px] text-secondary">{subtitle}</p>}
        </div>
        {link && <ChevronIcon className="h-4 w-4 shrink-0 text-secondary/60" />}
      </div>
      <div className="mt-2">{children}</div>
    </div>
  )
  return link ? (
    <Link to={to} className="block active:bg-fill">
      {body}
    </Link>
  ) : (
    body
  )
}

/**
 * One time on a single line: "10s", "10'", "2½'", "17:23" (an hour or more away), with the live
 * mark right after it when tracked live. Full colour.
 */
function ShortTime({ d, now }: { d: Departure; now: Date }) {
  const at = new Date(d.departure)
  const s = (at.getTime() - now.getTime()) / 1000
  const live = realtimeStatus(d.realtime, d.departureDelay ?? d.arrivalDelay) !== 'scheduled'
  const { value, unit } = countdown(s)
  const text = s < 0 ? `${justLeftValue(s)}s` : s >= 3600 ? formatTime(at) : `${value}${unit === 'unit.sec' ? 's' : "'"}`
  return (
    <span className={`inline-flex items-start whitespace-nowrap ${s >= 3600 ? 'px-1' : ''} ${s < 0 ? 'opacity-45' : ''}`}>
      {/* No fixed-width core here: the sign and the digits stay together, and the times sit tight in their row */}
      <RollingNumber value={text} fixedWidth={false} />
      {live && s >= 0 && <LiveIcon className="ml-0.5 h-2.5 w-2.5 text-secondary" aria-hidden />}
    </span>
  )
}

/** One line from one stop. */
export function LineStopCard({ fav, link = true }: { fav: Extract<FavoriteDraft, { kind: 'lineStop' }>; link?: boolean }) {
  const t = useT()
  const query = useDepartures([fav.stopId], { limit: 8, routeIds: [fav.route.routeId] })
  // Saved without a direction (older favourites): take it from where the next departures go
  const towards = fav.headsign ?? [...new Set((query.data?.departures ?? []).map((d) => d.headsign).filter(Boolean))].join(' / ')
  return (
    <Card
      title={fav.stopName}
      subtitle={towards ? t('common.towards', { to: towards }) : null}
      to={`/routes/${encodeURIComponent(fav.route.routeId)}?stop=${encodeURIComponent(fav.stopId)}`}
      link={link}
      alertsFor={{ routeIds: [fav.route.routeId], stopIds: [fav.stopId] }}
    >
      <LineTimesRow departures={query.data?.departures ?? []} pending={query.isPending} fallback={[fav.route]} />
    </Card>
  )
}

/** A stop with every line that leaves from it. */
export function StopCard({ fav, link = true }: { fav: Extract<FavoriteDraft, { kind: 'stop' }>; link?: boolean }) {
  const t = useT()
  const query = useDepartures([fav.stopId], { limit: 40 })
  return (
    <Card
      title={fav.name}
      subtitle={fav.headsigns.length ? t('common.towards', { to: fav.headsigns.join(' / ') }) : null}
      to={`/stations/${encodeURIComponent(fav.stationId)}?from=${encodeURIComponent(fav.stopId)}`}
      link={link}
      alertsFor={{ routeIds: fav.routes.map((r) => r.routeId), stopIds: [fav.stopId] }}
    >
      <LineTimesRow departures={query.data?.departures ?? []} pending={query.isPending} fallback={fav.routes} />
    </Card>
  )
}

/** Several lines from one stop group, in time order. */
export function LinesCard({ fav, link = true }: { fav: Extract<FavoriteDraft, { kind: 'lines' }>; link?: boolean }) {
  const t = useT()
  const ids = fav.routes.map((r) => r.routeId)
  const query = useDepartures(fav.stopIds, { limit: 30, routeIds: ids })
  const params = new URLSearchParams({ lines: ids.join(',') })
  if (fav.from) params.set('from', fav.from)
  return (
    <Card
      title={fav.name}
      subtitle={fav.headsigns.length ? t('common.towards', { to: fav.headsigns.join(' / ') }) : t('fav.lineCount', { n: fav.routes.length })}
      to={`/stations/${encodeURIComponent(fav.stationId)}?${params}`}
      link={link}
      alertsFor={{ routeIds: ids, stopIds: fav.stopIds }}
    >
      <LineTimesRow departures={query.data?.departures ?? []} pending={query.isPending} fallback={fav.routes} />
    </Card>
  )
}

/** A whole stop group: every line from all its platforms, now (from the stops snapshot; the saved ones until it's loaded). */
export function StationCard({ fav, link = true }: { fav: Extract<FavoriteDraft, { kind: 'station' }>; link?: boolean }) {
  useStopsSnapshot()
  const now = snapshotStation(fav.stationId)
  const stopIds = now?.stops?.filter((s) => (s.routes ?? []).some(Boolean)).map((s) => s.stopId) ?? fav.stopIds
  const routes = now ? now.routes.filter((r): r is RouteRef => !!r) : fav.routes
  const query = useDepartures(stopIds, { limit: 40 })
  return (
    <Card
      title={now?.name ?? fav.name}
      subtitle={null}
      to={`/stations/${encodeURIComponent(fav.stationId)}`}
      link={link}
      alertsFor={{ routeIds: routes.map((r) => r.routeId), stopIds }}
    >
      <LineTimesRow departures={query.data?.departures ?? []} pending={query.isPending} fallback={routes} />
    </Card>
  )
}

/** Preview of any favourite kind, as it will look on the home screen. */
export function FavoritePreview({ fav }: { fav: FavoriteDraft | Favorite }) {
  if (fav.kind === 'line')
    return (
      <div className="px-gutter py-row">
        <RouteBadge route={fav.route} />
      </div>
    )
  if (fav.kind === 'lineStop') return <LineStopCard fav={fav} link={false} />
  if (fav.kind === 'lines') return <LinesCard fav={fav} link={false} />
  if (fav.kind === 'station') return <StationCard fav={fav} link={false} />
  return <StopCard fav={fav} link={false} />
}
