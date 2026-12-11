import LiveIcon from './LiveIcon'
import type { Departure } from '@gone/shared/api'
import { countdown, hoursAndMinutes, isSparse, justLeftValue } from '@gone/shared/countdown'
import { dayBreaks, dayBreakTitle, type DayBreak } from '@gone/shared/dayBreaks'
import { intlLocale, useT } from '@gone/shared/i18n'
import { prefetchTrip } from '@gone/shared/prefetch'
import { realtimeStatus, statusLabel, type RealtimeStatus } from '@gone/shared/realtimeStatus'
import { useShownMarks } from '@gone/shared/shownMarks'
import { formatTime } from '@gone/shared/time'
import { useNow } from '@gone/shared/useTimetable'
import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { memo, useEffect, useRef, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import Animated, { FadeIn, FadeInDown, FadeInUp, FadeOutUp, LayoutAnimationConfig, LinearTransition } from 'react-native-reanimated'
import { SPACE, useColors, type Colors } from '../theme'
import RollingNumber from './RollingNumber'
import RouteBadge from './RouteBadge'
import Chevron from './Chevron'
import { MarkIcon } from './Icons'
import { breakable } from '../lib/breakable'

/** How long a departed row stays (seconds), counting -1, -2…, before it goes */
const LINGER_S = 10
/** What a row counts to: a trip that ends here, to its arrival */
const timeOf = (d: Departure) => new Date(d.terminates ? d.arrival : d.departure).getTime()
const rowKey = (d: Departure) => `${d.tripId}-${d.serviceDate}-${d.stopId}`

export const toneOf = (c: Colors, s: RealtimeStatus) => (s === 'onTime' ? c.live : s === 'late' ? c.late : s === 'early' ? c.early : c.label)

// Rows that go slide up and fade while the ones under them close the gap; new ones slide in (all on the UI thread)
const leave = FadeOutUp.duration(450)
const close = LinearTransition.duration(450)
const fromTop = FadeInDown.duration(350)
const fromBottom = FadeInUp.duration(350)

/**
 * Departures as tappable rows: line badge, destination, countdown with the exact time under it (as web's Departures).
 * Tapping opens the trip. Departed rows count -1, -2… for LINGER_S seconds, then leave; rows that weren't there before
 * slide in (from the top when earlier ones load).
 */
export default function Departures({
  departures,
  isPending,
  error,
  onRetry,
  show,
  empty,
  includePast = false,
  reference,
  highlightTrip,
  toolbar,
  footer,
  last,
  hours,
}: {
  departures: Departure[]
  isPending?: boolean
  error?: boolean
  onRetry?: () => void
  /** Keep this many upcoming rows on screen */
  show?: number
  empty?: string
  /** Keep departures that already left (shown faded), e.g. with a chosen time */
  includePast?: boolean
  /** Count from this time instead of now (a chosen time): earlier rows read "N min before" */
  reference?: Date | null
  /** The trip you arrived on, marked "Your trip" */
  highlightTrip?: string | null
  /** Above the rows (e.g. a time filter) */
  toolbar?: ReactNode
  /** Under the rows (e.g. "Show more") */
  footer?: ReactNode
  /** The day's last departure, when it leaves soon: said in a line under the rows */
  last?: Date | null
  /** A stop's list in time order: rare departures (trains) and the next day's read in hours. Elsewhere always minutes. */
  hours?: boolean
}) {
  const t = useT()
  const c = useColors()
  const live = useNow(1_000)
  const now = reference ?? live
  // Only rows shown while still to come may linger after leaving (one that had already gone when it loaded never appears)
  const shownUpcoming = useRef(new Set<string>())
  const kept = includePast
    ? departures
    : departures.filter((d) => {
        const at = timeOf(d)
        return at >= now.getTime() || (shownUpcoming.current.has(rowKey(d)) && at >= now.getTime() - LINGER_S * 1000)
      })
  // Rows still counting after leaving don't use up a slot, so the list keeps its length
  const leaving = includePast ? 0 : kept.filter((d) => timeOf(d) < now.getTime()).length
  const rows = show ? kept.slice(0, show + leaving) : kept
  // Which rows were on screen before: a new one above them came from "earlier", below them from later
  const seen = useRef(new Set<string>())
  const firstSeen = rows.findIndex((d) => seen.current.has(rowKey(d)))
  useEffect(() => {
    for (const d of rows) {
      seen.current.add(rowKey(d))
      if (timeOf(d) >= now.getTime()) shownUpcoming.current.add(rowKey(d))
    }
  })

  // "Tomorrow" before the first row of another day (sparse lines, or the last one today has gone)
  const breaks = dayBreaks(rows.map((d) => new Date(timeOf(d))), now, live)
  const sparse = !!hours && isSparse(rows.map(timeOf), now.getTime())
  const nextDay = hours ? breaks.findIndex(Boolean) : -1

  let body: ReactNode
  if (isPending) body = <ActivityIndicator style={{ padding: 24 }} color={c.secondary} />
  else if (error && rows.length === 0)
    body = (
      <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>
        {t('departures.loadError')}{' '}
        {onRetry && (
          <Text style={{ color: c.accent, fontWeight: '500' }} onPress={onRetry}>
            {t('common.retry')}
          </Text>
        )}
      </Text>
    )
  else if (rows.length === 0) body = <Text style={{ padding: 24, textAlign: 'center', color: c.secondary, fontSize: 15 }}>{empty ?? t('departures.empty')}</Text>
  else
    body = (
      // The first rows appear in place; only later changes animate
      <LayoutAnimationConfig skipEntering skipExiting>
        <View>
          {rows.map((d, i) => (
            <Animated.View
              key={rowKey(d)}
              layout={close}
              entering={firstSeen !== -1 && i < firstSeen ? fromTop : seen.current.size > 0 ? fromBottom : FadeIn}
              exiting={leave}
            >
              {breaks[i] && <DayBanner dayBreak={breaks[i]} />}
              <DepartureRow departure={d} now={now} last={i === rows.length - 1 || !!breaks[i + 1]} fixed={!!reference} mine={!!highlightTrip && d.tripId === highlightTrip} hours={sparse || (nextDay >= 0 && i >= nextDay)} />
            </Animated.View>
          ))}
        </View>
      </LayoutAnimationConfig>
    )
  return (
    <View>
      {toolbar}
      {body}
      {!isPending && <LastDeparture at={last} />}
      {!isPending && rows.length > 0 && footer}
    </View>
  )
}

/** The band before the first departure of another day: "Tomorrow", or the day */
export function DayBanner({ dayBreak }: { dayBreak: DayBreak }) {
  const t = useT()
  const c = useColors()
  return (
    <Text accessibilityRole="header" style={{ paddingHorizontal: SPACE.gutter, paddingVertical: 6, backgroundColor: c.fill, color: c.secondary, fontSize: 13, fontWeight: '600' }}>
      {dayBreakTitle(dayBreak, t, intlLocale())}
    </Text>
  )
}

/** "Last departure: 23:41" under a list, only while there is one to say (no room kept for it otherwise) */
export function LastDeparture({ at }: { at?: Date | null }) {
  const t = useT()
  const c = useColors()
  if (!at) return null
  return (
    <Text style={{ paddingHorizontal: SPACE.gutter, paddingVertical: 10, borderTopWidth: 0.5, borderTopColor: c.separator, color: c.secondary, fontSize: 13 }}>
      {t('dep.last', { time: formatTime(at) })}
    </Text>
  )
}

/** What a row's countdown shows at `now`: the only way time changes a row */
function reading(d: Departure, now: Date, fixed: boolean) {
  const seconds = (timeOf(d) - now.getTime()) / 1000
  const justLeft = seconds < 0 && seconds >= -60
  const left = seconds < -60
  const { value, unit } =
    fixed && seconds < 0
      ? { value: String(Math.ceil(-seconds / 60)), unit: 'unit.minBefore' as const }
      : left
        ? { value: String(Math.round(-seconds / 60)), unit: 'unit.minAgo' as const }
        : justLeft
          ? { value: justLeftValue(seconds), unit: 'unit.sec' as const }
          : countdown(seconds)
  return { value, unit, justLeft, left, still: justLeft && seconds <= 1 - LINGER_S }
}

type RowProps = { departure: Departure; now: Date; last?: boolean; fixed?: boolean; mine?: boolean; hours?: boolean }

// The clock ticks every second; a row is drawn again only when what it shows changes
const sameRow = (a: RowProps, b: RowProps) => {
  if (a.departure !== b.departure || a.last !== b.last || a.fixed !== b.fixed || a.mine !== b.mine || a.hours !== b.hours) return false
  const x = reading(a.departure, a.now, !!a.fixed)
  const y = reading(b.departure, b.now, !!b.fixed)
  return x.value === y.value && x.unit === y.unit && x.justLeft === y.justLeft && x.left === y.left && x.still === y.still
}

export const DepartureRow = memo(function DepartureRow({ departure: d, now, last, fixed = false, mine, hours }: RowProps) {
  const t = useT()
  const c = useColors()
  const qc = useQueryClient()
  const { shows } = useShownMarks()
  // An arrival (trip ends here) counts down to when it arrives
  const time = new Date(d.terminates ? d.arrival : d.departure)
  const delay = d.departureDelay ?? d.arrivalDelay
  const status = realtimeStatus(d.realtime, delay)
  const { value, unit, justLeft, left, still } = reading(d, now, fixed)
  const far = hours ? hoursAndMinutes((timeOf(d) - now.getTime()) / 1000, t) : null
  const tone = toneOf(c, status)
  return (
    <Pressable
      onPressIn={() => void prefetchTrip(qc, d.tripId, d.serviceDate)}
      onPress={() => router.push(`/trip/${encodeURIComponent(d.tripId)}?date=${d.serviceDate}&from=${encodeURIComponent(d.stopId)}`)}
      android_ripple={{ color: c.fill }}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: SPACE.gutter,
        paddingRight: 10,
        paddingVertical: SPACE.row,
        backgroundColor: mine ? `${c.accent}1a` : pressed ? c.fill : undefined,
        borderBottomWidth: last ? 0 : 0.5,
        borderBottomColor: c.separator,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, opacity: justLeft || left ? 0.45 : 1 }}>
        {d.route && <RouteBadge route={d.route} />}
        <View style={{ flex: 1, minWidth: 0 }}>
          {mine && <Text style={{ color: c.accent, fontSize: 12, fontWeight: '600', textTransform: 'uppercase' }}>{t('departures.yourTrip')}</Text>}
          <Text numberOfLines={2} textBreakStrategy="simple" style={{ color: c.label, fontSize: 17, fontWeight: '500' }}>
            {breakable(d.headsign) ?? '—'}
          </Text>
          {/* The trip's marks (one size), then the time. Too narrow for both: the time moves under them as a whole */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4, marginTop: 2 }}>
            {d.terminates && (
              <Text style={{ backgroundColor: c.fill, borderRadius: 6, paddingHorizontal: 6, color: c.secondary, fontSize: 12, fontWeight: '600', textTransform: 'uppercase' }}>
                {t('departures.arrives')}
              </Text>
            )}
            {d.frontDoor && shows('frontDoor') && <MarkIcon mark="frontDoor" size={16} color={c.secondary} label={t('legend.frontDoor')} />}
            {d.onRequest && shows('demand') && <MarkIcon mark="demand" size={16} color={c.secondary} label={t('legend.demand')} />}
            {d.wheelchairAccessible === 'AVAILABLE' && shows('lowFloor') && <MarkIcon mark="lowFloor" size={16} color={c.secondary} label={t('common.wheelchair')} />}
            {d.bikesAllowed === 'ALLOWED' && shows('bikes') && <MarkIcon mark="bikes" size={16} color={c.secondary} label={t('common.bikes')} />}
            {/* The scheduled time struck through when it differs, the real one coloured, the live mark: never apart */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 2 }}>
              {(status === 'late' || status === 'early') && (
                <Text style={{ color: c.secondary, fontSize: 13, textDecorationLine: 'line-through', fontVariant: ['tabular-nums'] }}>
                  {formatTime(new Date(time.getTime() - delay! * 1000))}
                </Text>
              )}
              <Text style={{ color: status === 'scheduled' ? c.secondary : tone, fontSize: 15, fontVariant: ['tabular-nums'] }} accessibilityLabel={`${formatTime(time)} ${t(statusLabel[status])}`}>
                {formatTime(time)}
              </Text>
              {status !== 'scheduled' && <LiveIcon size={14} color={tone} label={t(statusLabel[status])} />}
            </View>
          </View>
        </View>
        {/* Countdown stays plain (grey once gone); colour lives on the time line. As on web: at least 56 wide, with a
            14 px gutter on its right that holds the live mark, so live and scheduled numbers line up; the chevron follows at once */}
        <View style={{ alignItems: 'flex-end', minWidth: 56, paddingRight: 14 }}>
          {status !== 'scheduled' && <LiveIcon size={12} color={c.secondary} style={{ position: 'absolute', top: 0, right: 0 }} />}
          <RollingNumber value={far?.value ?? value} still={still} style={{ color: left ? c.secondary : c.label, fontSize: 24, fontWeight: '700' }} />
          <Text style={{ color: c.secondary, fontSize: 11, fontWeight: '500' }}>{far ? far.under : t(unit)}</Text>
        </View>
      </View>
      <Chevron />
    </Pressable>
  )
}, sameRow)
