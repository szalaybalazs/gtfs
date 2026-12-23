import { fillMs, OPENING, openingAt, pulledLine, stopInWait } from '@gone/shared/trip'
import { nearBlack } from '@gone/shared/geo'
import { sides } from '../components/JourneyTimeline'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { track } from '../lib/analytics'
import { Link, useLocation, useParams, useSearchParams } from 'react-router'
import { ChevronIcon, ChevronUpIcon, LiveIcon } from '../components/Icons'
import Alerts from '../components/Alerts'
import MiniMap from '../components/MiniMap'
import TransitMap, { type TripOverlay } from '../components/TransitMap'
import NavBar from '../components/NavBar'
import RouteBadge from '../components/RouteBadge'
import VehicleInfoCard, { DelayStatus } from '../components/VehicleInfoCard'
import type { TripStop } from '@gone/shared/api'
import { useTrip, useTripPath } from '@gone/shared/linesAndTrips'
import type { TripPreview } from '@gone/shared/prefetch'
import { latestDelay } from '@gone/shared/delay'
import { stationQuery } from '@gone/shared/mapData'
import { departingNote, foldedRunAt, foldEndFor, greyTo as greyToAt, hasSeconds as hasSecondsIn, isFoldedAt, relativeMinutes, snapToStops, steadyPosition, stopTimes, tripBounds, tripMapStops, tripProgress, tripStats, tripStopLink, vehicleMark } from '@gone/shared/trip'
import { CATEGORIES, categoryOf, type Category } from '@gone/shared/categories'
import CategoryIcon from '../components/CategoryIcon'
import { hex } from '@gone/shared/geo'
import { statusColor, statusLabel } from '@gone/shared/realtimeStatus'
import { useT } from '@gone/shared/i18n'
import { formatTime, formatTimeParts } from '@gone/shared/time'
import { useNow } from '@gone/shared/useTimetable'
import { useScheduleVia } from '@gone/shared/schedule/store'

/** One vehicle's run: where it is, when it reaches each stop. */
export default function TripPage({ sheet }: {
  /** Inside the map's sheet: the body only (the sheet holds the header card) */
  sheet?: { tripId: string; date?: string; routeId?: string }
} = {}) {
  const t = useT()
  const route_ = useParams()
  const tripId = sheet?.tripId ?? route_.tripId ?? ''
  const [params] = useSearchParams()
  const date = sheet ? sheet.date : params.get('date') || undefined
  const from = sheet ? null : params.get('from')
  const now = useNow(1_000)
  useEffect(() => track('view_trip', { id: tripId }), [tripId])
  // Stops 0…foldEnd are folded away. Decided once, when the trip first loads (the vehicle moving on doesn't fold more); a tap opens them for good (EarlierStops)
  // Kept per trip: the page stays mounted from one trip to the next (a link from trip to trip), and the next one decides anew
  const foldKey = `${tripId}|${date ?? ''}`
  const [fold, setFold] = useState<{ key: string; end: number | null } | null>(null)
  const foldEnd = fold?.key === foldKey ? fold.end : undefined
  const setFoldEnd = (end: number | null) => setFold({ key: foldKey, end })

  // What the tapped departure already knew: line and destination show instantly
  const preview = (useLocation().state as TripPreview | null) ?? null
  // From the stored schedule at once (also offline), then the API's answer; `from` and the line find it there quickly
  const { query, trip } = useTrip({ tripId, date, routeId: sheet ? sheet.routeId : preview?.route?.routeId, stopId: from })
  const { path } = useTripPath(trip, tripId, date)
  const route = trip?.route
  const color = hex(route?.color, '#6b7280')
  const stops = trip?.stops ?? []

  // The vehicle sits between the last stop it has left and the next one.
  const progress = tripProgress(stops, now.getTime())
  const { nextIndex, started, finished } = progress
  const delay = latestDelay(stops, now.getTime())
  // More than 10 greyed-out stops: all but the last two before the vehicle fold away (the stop you came from stays)
  const fromIndex = stops.findIndex((x) => x.stop.stopId === from)
  const currentFoldEnd = foldEndFor(progress)
  useEffect(() => {
    if (foldEnd === undefined && stops.length > 0) setFoldEnd(currentFoldEnd)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foldEnd, stops.length, currentFoldEnd])
  const end = foldEnd === undefined ? currentFoldEnd : foldEnd
  const isFolded = (i: number) => isFoldedAt(end, i, fromIndex)
  // How many folded stops in a row start at i
  const foldedRun = (i: number) => foldedRunAt(end, i, fromIndex)
  const vehicle = trip?.vehicle
  const via = useScheduleVia(tripId, date, trip?.stops, trip?.route?.routeId ?? preview?.route?.routeId)
  // Reference for the relative-minutes column: the stop you came from
  const reference = stops.find((x) => x.stop.stopId === from)
  const referenceTime = reference ? new Date(reference.departure).getTime() : null
  // Only show seconds when the data has them (realtime predictions, MÁV); plain schedules are all :00
  const hasSeconds = hasSecondsIn(stops)
  const vehicleAge = vehicle?.timestamp ? (now.getTime() - new Date(vehicle.timestamp).getTime()) / 60_000 : null

  // Where the vehicle is, in stop units (2.4 = 40 % of the way from stop 2 to stop 3). With a reported position it is snapped onto
  // the stop-to-stop path and stays put until the next fix (no extrapolation); a small step back is ignored. Without one (metro sends
  // none) it is spread along the timetable instead.
  const fixKey = vehicle?.latitude != null && vehicle?.longitude != null ? `${vehicle.latitude},${vehicle.longitude},${vehicle.timestamp}` : null
  const shownPos = useRef<number | null>(null)
  const fixPos = useMemo(() => {
    if (fixKey == null || !vehicle) return null
    const raw = snapToStops(stops, vehicle.latitude!, vehicle.longitude!)
    if (raw == null) return null
    // Real movement back (more than a stop) is believed; less is noise
    shownPos.current = steadyPosition(shownPos.current, raw)
    return shownPos.current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixKey, stops.length])
  const live = progress.live
  const mark = vehicleMark(stops, progress, fixPos, now.getTime())
  const markIndex = mark.index
  const markP = mark.progress
  // How far down each row (0…48 px) the line is faded: exactly up to the vehicle
  const greyTo = (i: number) => greyToAt(i, progress, mark)

  // Built once per data change, not on every 1 s tick: the maps re-upload whatever they're given
  const overlay = useMemo<TripOverlay | null>(
    () =>
      trip
        ? {
            tripId,
            color,
            headsign: trip.headsign,
            path,
            stops: tripMapStops(stops, nextIndex, from),
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trip, path, color, nextIndex, from, tripId],
  )

  const stats = trip && tripStats(trip, { coordinates: path }, t)
  const row = (s: TripStop, i: number, order?: number, of?: number) => (
    <TripStopRow
      // (by place: the API numbers the stops otherwise than the stored schedule, and the rows must stay the same ones)
      key={i}
      stop={s}
      first={i === 0}
      last={i === stops.length - 1}
      passed={finished || (live && i < markIndex)}
      greyTo={greyTo(i)}
      vehicleProgress={live && i === markIndex ? markP : null}
      highlighted={s.stop.stopId === from}
      color={color}
      vehicleLabel={route?.shortName ?? ''}
      category={route ? categoryOf(route) : CATEGORIES[CATEGORIES.length - 1]}
      referenceTime={referenceTime}
      tripId={tripId}
      showSeconds={hasSeconds}
      order={order}
      of={of}
    />
  )

  return (
    <div className={sheet ? '' : 'min-h-dvh'}>
      {!sheet && <NavBar back={{ label: t('common.back') }} />}

      <main className={sheet ? 'space-y-section pt-section' : 'mx-auto max-w-2xl space-y-section px-gutter pt-gutter pb-[calc(env(safe-area-inset-bottom)+2rem)]'}>
        {trip === undefined && query.isPending && !sheet && <TripSkeleton preview={preview} />}
        {trip === undefined && query.isError && (
          <p className="p-6 text-center text-secondary">
            {t('trip.loadError')}{' '}
            <button type="button" className="font-medium text-accent" onClick={() => query.refetch()}>
              {t('common.retry')}
            </button>
          </p>
        )}
        {trip === null && <p className="p-6 text-center text-secondary">{t('trip.gone')}</p>}

        {trip && (
          <>
            {route && <Alerts routeIds={[route.routeId]} />}

            {!sheet && <VehicleInfoCard
              route={route}
              headsign={trip.headsign ?? stops.at(-1)?.stop.name}
              model={vehicle?.vehicleModel}
              plate={vehicle?.vehicleLicensePlate}
              wheelchair={vehicle?.vehicleWheelchairAccessible}
              via={via}
              // On time / late / early while it runs; "scheduled" when there is no realtime; a past or future trip gets its own note
              status={
                finished ? (
                  <span className="text-secondary">{t('trip.past')}</span>
                ) : !started ? (
                  <span className="text-secondary">
                    {departingNote(stops, now.getTime(), t, formatTime)}
                  </span>
                ) : (
                  <DelayStatus delay={delay} />
                )
              }
              age={started && !finished && vehicleAge != null ? vehicleAge * 60 : null}
            />}

            <section>
              <h2 className="px-1 pb-heading text-xl font-bold">{t('common.stops')}</h2>
              <ol className="overflow-hidden rounded-2xl bg-surface py-2">
                {stops.map((s, i) => {
                  if (!isFolded(i)) return row(s, i)
                  if (isFolded(i - 1)) return null
                  const n = foldedRun(i)
                  return (
                    <EarlierStops key={`${foldKey}|fold${i}`} count={n} color={color} indented={referenceTime != null} atTop={i === 0}>
                      {() => stops.slice(i, i + n).map((x, k) => row(x, i + k, n - 1 - k, n))}
                    </EarlierStops>
                  )
                })}
              </ol>
            </section>

            {stats && (
              <section>
                <h2 className="px-1 pb-heading text-xl font-bold">{t('trip.details')}</h2>
                <p className="rounded-2xl bg-surface p-gutter text-[15px] font-medium tabular-nums">{stats}</p>
              </section>
            )}

            <section>
              <h2 className="px-1 pb-heading text-xl font-bold">{t('common.map')}</h2>
              {/* A small, non-interactive TransitMap with this trip on it; tapping opens the same map full screen */}
              <MiniMap
                preview={<TransitMap compact bounds={tripBounds(stops)} trip={overlay ?? undefined} />}
                height={260}
                expand={(close) => <TransitMap onClose={close} bounds={tripBounds(stops)} trip={overlay ?? undefined} />}
              />
            </section>
          </>
        )}
      </main>
    </div>
  )
}

/**
 * "12 earlier stops", and those stops once it is tapped. They are made then. The list opening pulls
 * its line out into a thin string; the line then fills up from the vehicle's end, a drip climbing it, and each stop appears as it
 * is reached (owner, 2026-12-23).
 */
/** The fold's height, closed */
const CLOSED = 44
function EarlierStops({ count, color, indented, atTop, children }: {
  count: number
  color: string
  /** The list has the minutes column */
  indented: boolean
  /** At the top of the list its line begins as a drip; under a stop that stays shown that stop's runs out into a point first */
  atTop: boolean
  children: () => ReactNode
}) {
  const t = useT()
  const [opened, setOpened] = useState(false)
  // While it opens, what was tapped fades out over it and its line is drawn here, frame by frame
  const [growing, setGrowing] = useState(false)
  const list = useRef<HTMLOListElement>(null), line = useRef<SVGPathElement>(null)
  useLayoutEffect(() => {
    const ol = list.current
    if (!growing || !ol) return
    const start = performance.now(), full = count * 48, end = OPENING.fillAfter + fillMs(count)
    let frame = 0
    const draw = (now: number) => {
      const ms = Math.max(0, now - start), { grown, filled } = openingAt(ms, count), height = CLOSED + (full - CLOSED) * grown
      ol.style.height = `${height}px`
      line.current?.setAttribute('d', pulledLine(atTop, height, Math.min(height, full * filled), CLOSED))
      if (ms < end) frame = requestAnimationFrame(draw)
      else setGrowing(false)
    }
    draw(start)
    return () => {
      cancelAnimationFrame(frame)
      ol.style.height = `${full}px`
    }
  }, [growing, count, atTop])
  const label = (
    <>
      {indented && <span className="w-[3.5ch] shrink-0 font-mono text-[13px]" aria-hidden />}
      <span className="mr-1.5 flex h-11 w-7 shrink-0 justify-center">
        {!opened && (
          <svg width={8} height={CLOSED} className="overflow-visible opacity-45" aria-hidden>
            <path d={pulledLine(atTop, CLOSED, 0, CLOSED)} fill={color} stroke={nearBlack(color) ? 'var(--line-edge)' : undefined} />
          </svg>
        )}
      </span>
      <span className="flex items-center gap-1 text-[15px] font-medium text-accent">
        <ChevronUpIcon className="h-4 w-4" />
        {t('trip.earlierStops', { n: count })}
      </span>
    </>
  )
  const box = `flex w-full items-center pr-3 text-left ${indented ? 'pl-2' : 'pl-3'}`
  if (!opened)
    return (
      <li>
        <button
          type="button"
          aria-expanded={false}
          onClick={() => {
            setOpened(true)
            setGrowing(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
          }}
          className={`${box} active:bg-fill`}
        >
          {label}
        </button>
      </li>
    )
  return (
    <li className="relative">
      {growing && (
        <div aria-hidden className={`pointer-events-none absolute inset-x-0 top-0 ${box}`}>
          {indented && <span className="w-[3.5ch] shrink-0 font-mono text-[13px]" />}
          <span className="flex h-11 w-7 justify-center">
            <svg width={8} height={CLOSED} className="overflow-visible opacity-45">
              <path ref={line} fill={color} stroke={nearBlack(color) ? 'var(--line-edge)' : undefined} />
            </svg>
          </span>
        </div>
      )}
      <ol ref={list} className={`relative flex flex-col justify-end *:shrink-0 ${growing ? 'earlier-grow overflow-hidden' : ''}`} style={{ height: count * 48 }}>
        {children()}
      </ol>
      {growing && <div aria-hidden className={`earlier-out pointer-events-none absolute inset-x-0 top-0 ${box}`}>{label}</div>}
    </li>
  )
}

function TripStopRow({
  stop: s,
  first,
  last,
  passed,
  greyTo,
  vehicleProgress,
  highlighted,
  color,
  vehicleLabel,
  category,
  referenceTime,
  tripId,
  showSeconds,
  order,
  of,
}: {
  /** Was folded away: it comes in as its line fills up to it, the lowest number first */
  order?: number
  /** …of this many */
  of?: number
  showSeconds: boolean
  referenceTime: number | null
  tripId: string
  stop: TripStop
  first: boolean
  last: boolean
  passed: boolean
  /** The line is faded from the top of the row down to here (0…48 px). */
  greyTo: number
  /** Set on the stop the vehicle is heading for: how far it is from the previous one (0…1). */
  vehicleProgress: number | null
  highlighted: boolean
  color: string
  vehicleLabel: string
  category: Category
}) {
  const t = useT()
  const comes = order == null ? '' : 'stop-in'
  // At the last stop only the arrival matters; elsewhere the departure is the main time. Arrival too when it waits here a minute or more
  const { arrival, main, status, scheduled, waits } = stopTimes(s, first, last)
  // Minutes to or from the selected stop, always positive; blank on the stop itself
  const relative = relativeMinutes(main, referenceTime, highlighted)
  const mainParts = formatTimeParts(main)
  const lineTop = first ? 24 : 0
  const lineBottom = last ? 24 : 48
  const cut = Math.min(Math.max(greyTo, lineTop), lineBottom)
  return (
    <li className="relative" style={order == null ? undefined : ({ '--wait': `${stopInWait(order, of ?? 1)}ms` } as CSSProperties)}>
      <Link
        // Opening a stop from a trip counts its departures from when you get there (this trip's arrival), marked "Your trip"
        // (the list itself already starts a minute before, so this trip is in it)
        // The stop group's id (not the stop's), so the page reuses what lists already cached under ['station', groupId]
        to={`/stations/${encodeURIComponent(tripStopLink(s, tripId).stationId)}${stationQuery(tripStopLink(s, tripId))}`}
        className={`flex items-center pr-3 active:bg-fill ${referenceTime != null ? 'pl-2' : 'pl-3'}`}
      >
        {referenceTime != null && (
          <span className={`w-[3.5ch] shrink-0 text-right font-mono text-[13px] whitespace-pre text-secondary ${comes} ${passed ? 'opacity-45' : ''}`} aria-label={relative != null ? t('trip.minutes', { n: relative }) : undefined}>
            {relative == null ? '' : `${String(relative).padStart(2, ' ')}'`}
          </span>
        )}
        <span className="relative mr-1.5 flex h-12 w-7 shrink-0 justify-center">
        {vehicleProgress != null && (
          // The vehicle: BKK pictogram for its type, in the line's colour, on a white disc, centred on its spot between the two stops
          <span
            className="absolute left-1/2 z-10 -translate-x-1/2 flex h-7 w-7 items-center justify-center rounded-full bg-surface shadow-md"
            style={{ top: 48 * vehicleProgress - 38, backgroundColor: nearBlack(color) ? 'var(--line-inside)' : undefined }}
            aria-label={t('trip.vehicleHere')}
            title={vehicleLabel}
          >
            <CategoryIcon category={category} color={color} className="h-6 w-6" />
          </span>
        )}
          <span className="trip-line absolute w-2 opacity-45" style={{ top: lineTop, height: cut - lineTop, backgroundColor: color, boxShadow: sides(color) }} />
          <span className="trip-line absolute w-2" style={{ top: cut, height: lineBottom - cut, backgroundColor: color, boxShadow: sides(color) }} />
          <span
            className={`relative self-center rounded-full border-2 bg-surface ${highlighted ? 'h-4 w-4' : 'h-2.5 w-2.5'} ${order == null ? '' : 'dot-in'}`}
            // A passed stop's ring is paler, the dot itself stays solid: see-through, the line's end showed inside the first one
            style={{ backgroundColor: nearBlack(color) ? 'var(--line-inside)' : undefined, borderColor: highlighted && !nearBlack(color) ? 'var(--color-label)' : passed ? `color-mix(in srgb, ${color} 45%, var(--color-surface))` : color }}
          />
        </span>
        <span className={`mr-2 flex min-w-0 flex-1 items-center gap-1.5 ${comes} ${passed ? 'opacity-45' : ''}`}>
          <span className={`truncate text-[17px] ${highlighted ? 'font-bold' : ''}`}>{s.stop.name ?? s.stop.stopId}</span>
        </span>
        <span className={`flex items-baseline gap-1 text-right tabular-nums ${statusColor[status]} ${comes} ${passed ? 'opacity-45' : ''}`} title={t(statusLabel[status])}>
          {waits && <span className="text-[12px] opacity-75">{formatTime(arrival)}</span>}
          {scheduled ? <span className="text-[12px] text-secondary line-through">{formatTime(scheduled)}</span> : null}
          <span className={`text-[16px] ${status !== 'scheduled' ? 'font-semibold' : ''}`}>
            {mainParts.hm}
            {showSeconds && <span className="text-[11px] opacity-70">:{mainParts.s}</span>}
          </span>
          {status !== 'scheduled' && <LiveIcon className="h-3.5 w-3.5 self-center" aria-label={t('trip.realtime')} />}
        </span>
        <ChevronIcon className={`h-4 w-4 shrink-0 text-secondary/60 ${comes} ${passed ? 'opacity-45' : ''}`} />
      </Link>
    </li>
  )
}


/** Loading state shaped like the real page; with the tapped row's line and destination already filled in. */
function TripSkeleton({ preview }: { preview: TripPreview | null }) {
  const t = useT()
  return (
    <>
      <section className="rounded-2xl bg-surface p-gutter">
        <div className="flex h-7 items-center gap-2">
          {preview?.route ? <RouteBadge route={preview.route} /> : <span className="h-6 w-12 animate-pulse rounded-md bg-fill" />}
        </div>
        {preview?.headsign ? (
          <h1 className="mt-1 text-2xl leading-tight font-bold">{t('trip.headsign', { to: preview.headsign })}</h1>
        ) : (
          <div className="mt-2 h-7 w-2/3 animate-pulse rounded-md bg-fill" />
        )}
        <div className="mt-3 h-4 w-1/2 animate-pulse rounded bg-fill" />
        <div className="mt-2 h-4 w-1/3 animate-pulse rounded bg-fill" />
      </section>
      <section>
        <div className="mx-1 mb-2 h-6 w-24 animate-pulse rounded bg-fill" />
        <ol className="overflow-hidden rounded-2xl bg-surface py-2">
          {Array.from({ length: 8 }, (_, i) => (
            <li key={i} className="flex h-12 items-center gap-3 px-gutter">
              <span className="h-2.5 w-2.5 rounded-full bg-fill" />
              <span className="h-4 flex-1 animate-pulse rounded bg-fill" style={{ maxWidth: `${55 + ((i * 37) % 35)}%` }} />
              <span className="h-4 w-12 animate-pulse rounded bg-fill" />
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}


