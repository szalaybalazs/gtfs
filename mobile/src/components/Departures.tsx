import LiveIcon from './LiveIcon'
import type { Departure } from '@gone/shared/api'
import { hoursAndMinutes, isSparse } from '@gone/shared/countdown'
import { departureReading, departuresStanding, departureTime, useDepartureRows } from '@gone/shared/departureRows'
import { dayBreaks, dayBreakTitle, type DayBreak } from '@gone/shared/dayBreaks'
import { intlLocale, useT } from '@gone/shared/i18n'
import { LINGER_S } from '@gone/shared/lookAhead'
import { prefetchTrip } from '@gone/shared/prefetch'
import { realtimeStatus, statusLabel, type RealtimeStatus } from '@gone/shared/realtimeStatus'
import { useShownMarks } from '@gone/shared/shownMarks'
import { formatTime } from '@gone/shared/time'
import { Clock, useNowShown } from '@gone/shared/useTimetable'
import { useQueryClient } from '@tanstack/react-query'
import { memo, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { SkeletonRows } from './Skeleton'
import { Text } from './Text'
import Animated, { FadeInDown, FadeInUp, FadeOutUp, LayoutAnimationConfig, LinearTransition } from 'react-native-reanimated'
import { rememberTrip } from '../lib/tripPreview'
import { ICON, RADIUS, ROW, SPACE, TYPE, type Colors, useColors } from '../theme'
import RollingNumber from './RollingNumber'
import RouteBadge from './RouteBadge'
import Chevron from './Chevron'
import { MarkIcon } from './Icons'
import { breakable } from '../lib/breakable'
import Struck from './Struck'
import { useStaged } from '../lib/useStaged'
import { openPage } from '../lib/openPage'

export const toneOf = (c: Colors, s: RealtimeStatus) => (s === 'onTime' ? c.live : s === 'late' ? c.late : s === 'early' ? c.early : c.label)

// Rows that go slide up and fade while the ones under them close the gap; new ones slide in (all on the UI thread)
const leave = FadeOutUp.duration(450)
const close = LinearTransition.duration(450)
const fromTop = FadeInDown.duration(350)
const fromBottom = FadeInUp.duration(350)

/**
 * Departures as tappable rows: line badge, destination, countdown with the exact time under it (as web's Departures).
 * Tapping opens the trip. Departed rows count -1, -2… for `linger` seconds, then leave; rows that weren't there before
 * slide in (from the top when earlier ones load).
 */
export default function Departures(props: Parameters<typeof List>[0]) {
  return (
    <Clock>
      <List {...props} />
    </Clock>
  )
}

function List({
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
  linger = LINGER_S,
}: {
  /** How long a departed row stays (seconds), counting -1, -2…, before it goes */
  linger?: number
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
  const live = useNowShown((at) => departuresStanding(departures, at, linger))
  const now = reference ?? live
  // Which rows stay after leaving, which are new and from which side they come: shared departureRows.ts
  const { rows, keys, enter } = useDepartureRows(departures, now, { includePast, show, linger })

  // "Tomorrow" before the first row of another day (sparse lines, or the last one today has gone)
  const breaks = dayBreaks(rows.map((d) => new Date(departureTime(d))), now, live)
  const sparse = !!hours && isSparse(rows.map(departureTime), now.getTime())
  const nextDay = hours ? breaks.findIndex(Boolean) : -1

  const made = useStaged(rows.length, 7, 7), whole = made >= rows.length

  let body: ReactNode
  if (isPending) body = <SkeletonRows />
  else if (error && rows.length === 0)
    body = (
      <Text style={{ padding: SPACE.xl, textAlign: 'center', color: c.secondary, ...TYPE.body }}>
        {t('departures.loadError')}{' '}
        {onRetry && (
          <Text style={{ color: c.accent, fontWeight: '500' }} onPress={onRetry}>
            {t('common.retry')}
          </Text>
        )}
      </Text>
    )
  else if (rows.length === 0) body = <Text style={{ padding: SPACE.xl, textAlign: 'center', color: c.secondary, ...TYPE.body }}>{empty ?? t('departures.empty')}</Text>
  else
    body = (
      // The first rows appear in place; only later changes animate
      <LayoutAnimationConfig skipEntering skipExiting>
        <View>
          {rows.slice(0, made).map((d, i) => (
            <Slot
              key={keys[i]}
              enter={enter[i]}
              dayBreak={breaks[i]}
              departure={d}
              reference={reference}
              last={i === rows.length - 1 || !!breaks[i + 1]}
              fixed={!!reference}
              mine={!!highlightTrip && d.tripId === highlightTrip}
              linger={linger}
              hours={sparse || (nextDay >= 0 && i >= nextDay) || departureTime(d) - now.getTime() >= 86_400_000}
            />
          ))}
        </View>
      </LayoutAnimationConfig>
    )
  return (
    <View>
      {toolbar}
      {body}
      {!isPending && whole && <LastDeparture at={last} />}
      {!isPending && whole && rows.length > 0 && footer}
    </View>
  )
}

/** The band before the first departure of another day: "Tomorrow", or the day */
export function DayBanner({ dayBreak }: { dayBreak: DayBreak }) {
  const t = useT()
  const c = useColors()
  return (
    // As wide as the rows, tinted with the accent (10%) so it isn't missed; a small heading that starts where the badges do
    <Text accessibilityRole="header" style={{ paddingHorizontal: SPACE.gutter, paddingVertical: 6, backgroundColor: `${c.accent}1A`, color: c.accent, ...TYPE.note, fontWeight: '600' }}>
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
    <Text style={{ paddingHorizontal: SPACE.gutter, paddingVertical: SPACE.s, borderTopWidth: 0.5, borderTopColor: c.separator, color: c.secondary, ...TYPE.note }}>
      {t('dep.last', { time: formatTime(at) })}
    </Text>
  )
}

type RowProps = { departure: Departure; /** Count from this time, not the clock */ reference?: Date | null; last?: boolean; fixed?: boolean; mine?: boolean; hours?: boolean; linger?: number }

// A list is drawn again when a row leaves; the others needn't be. Time changes a row only through its own clocks
const sameRow = (a: RowProps, b: RowProps) => {
  if (a.departure !== b.departure || a.last !== b.last || a.fixed !== b.fixed || a.mine !== b.mine || a.hours !== b.hours || a.linger !== b.linger) return false
  return a.reference?.getTime() === b.reference?.getTime()
}

/**
 * A row's place in its list, which moves it, brings it in and takes it away. Drawn again with its row only: a list is made in steps, and at
 * each of them every place made so far went through the animation library again, more work than the new rows.
 */
const Slot = memo(
  function Slot({ enter, dayBreak, ...row }: RowProps & { enter?: 'top' | 'bottom'; dayBreak?: DayBreak | null }) {
    return (
      <Animated.View
        layout={close}
        // A new row above the ones that were there came from "Earlier", below them from later
        entering={enter === 'top' ? fromTop : enter === 'bottom' ? fromBottom : undefined}
        exiting={leave}
      >
        {dayBreak && <DayBanner dayBreak={dayBreak} />}
        <DepartureRow {...row} />
      </Animated.View>
    )
  },
  (a, b) => sameRow(a, b) && a.enter === b.enter && a.dayBreak?.kind === b.dayBreak?.kind && a.dayBreak?.date.getTime() === b.dayBreak?.date.getTime(),
)

export const DepartureRow = memo(function DepartureRow({ departure: d, reference, last, fixed = false, mine, hours, linger = LINGER_S }: RowProps) {
  const t = useT()
  const c = useColors()
  const qc = useQueryClient()
  const { shows } = useShownMarks()
  // An arrival (trip ends here) counts down to when it arrives
  const time = new Date(d.terminates ? d.arrival : d.departure)
  const delay = d.departureDelay ?? d.arrivalDelay
  const status = realtimeStatus(d.realtime, delay)
  const faded = (at: Date) => {
    const r = departureReading(d, reference ?? at, { fixed, linger })
    return r.justLeft || r.left
  }
  const gone = faded(useNowShown((at) => String(faded(at))))
  const tone = toneOf(c, status)
  return (
    <Pressable
      onPressIn={() => void prefetchTrip(qc, d.tripId, d.serviceDate)}
      onPress={() => {
        // The trip page shows this row's line and destination while it loads
        rememberTrip(d.tripId, { route: d.route, headsign: d.headsign })
        openPage(`/trip/${encodeURIComponent(d.tripId)}?date=${d.serviceDate}&from=${encodeURIComponent(d.stopId)}`)
      }}
      android_ripple={{ color: c.fill }}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: SPACE.gutter,
        paddingRight: SPACE.s,
        ...ROW,
        backgroundColor: mine ? `${c.accent}1a` : pressed ? c.fill : undefined,
        borderBottomWidth: last ? 0 : 0.5,
        borderBottomColor: c.separator,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s, flex: 1, opacity: gone ? 0.45 : 1 }}>
        {d.route && <RouteBadge route={d.route} />}
        <View style={{ flex: 1, minWidth: 0 }}>
          {mine && <Text style={{ color: c.accent, ...TYPE.note, fontWeight: '600', textTransform: 'uppercase' }}>{t('departures.yourTrip')}</Text>}
          <Text numberOfLines={2} textBreakStrategy="simple" style={{ color: c.label, ...TYPE.row, fontWeight: '500' }}>
            {breakable(d.headsign) ?? '—'}
          </Text>
          {/* The trip's marks (one size), then the time. Too narrow for both: the time moves under them as a whole */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SPACE.xs, marginTop: 2 }}>
            {d.terminates && (
              <Text style={{ backgroundColor: c.fill, borderRadius: RADIUS.small, paddingHorizontal: SPACE.xs, color: c.secondary, ...TYPE.note, fontWeight: '600', textTransform: 'uppercase' }}>
                {t('departures.arrives')}
              </Text>
            )}
            {d.frontDoor && shows('frontDoor') && <MarkIcon mark="frontDoor" size={ICON.s} color={c.secondary} label={t('legend.frontDoor')} />}
            {d.onRequest && shows('demand') && <MarkIcon mark="demand" size={ICON.s} color={c.secondary} label={t('legend.demand')} />}
            {d.wheelchairAccessible === 'AVAILABLE' && shows('lowFloor') && <MarkIcon mark="lowFloor" size={ICON.s} color={c.secondary} label={t('common.wheelchair')} />}
            {d.bikesAllowed === 'ALLOWED' && shows('bikes') && <MarkIcon mark="bikes" size={ICON.s} color={c.secondary} label={t('common.bikes')} />}
            {/* The scheduled time struck through when it differs, the real one coloured, the live mark: never apart */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, marginLeft: 2 }}>
              {(status === 'late' || status === 'early') && (
                <Struck text={formatTime(new Date(time.getTime() - delay! * 1000))} color={c.secondary} />
              )}
              <Text style={{ color: status === 'scheduled' ? c.secondary : tone, ...TYPE.body, fontVariant: ['tabular-nums'] }} accessibilityLabel={`${formatTime(time)} ${t(statusLabel[status])}`}>
                {formatTime(time)}
              </Text>
              {status !== 'scheduled' && <LiveIcon size={ICON.xs} color={tone} label={t(statusLabel[status])} />}
            </View>
          </View>
        </View>
        {/* Countdown stays plain (grey once gone); colour lives on the time line. As on web: at least 56 wide, with a
            14 px gutter on its right that holds the live mark, so live and scheduled numbers line up; the chevron follows at once */}
        <View style={{ alignItems: 'flex-end', minWidth: 56, paddingRight: SPACE.m }}>
          {status !== 'scheduled' && <LiveIcon size={ICON.xs} color={c.secondary} style={{ position: 'absolute', top: 0, right: 0 }} />}
          <Countdown d={d} reference={reference} fixed={fixed} hours={hours} linger={linger} />
        </View>
      </View>
      <Chevron />
    </Pressable>
  )
}, sameRow)

/** A row's big number and its unit, with a clock of their own: a second draws this and not the row */
function Countdown({ d, reference, fixed, hours, linger }: { d: Departure; reference?: Date | null; fixed: boolean; hours?: boolean; linger: number }) {
  const t = useT()
  const c = useColors()
  const read = (at: Date) => {
    const now = reference ?? at
    const r = departureReading(d, now, { fixed, linger })
    const far = hours ? hoursAndMinutes((departureTime(d) - now.getTime()) / 1000, t, now.getTime()) : null
    return { value: far?.value ?? r.value, under: far ? far.under : t(r.unit), left: r.left, still: r.last }
  }
  const { value, under, left, still } = read(useNowShown((at) => Object.values(read(at)).join('|')))
  return (
    <>
      <RollingNumber value={value} still={still} style={{ color: left ? c.secondary : c.label, ...TYPE.title }} />
      <Text style={{ color: c.secondary, ...TYPE.tag, fontWeight: '500' }}>{under}</Text>
    </>
  )
}
