import LiveIcon from './LiveIcon'
import type { Departure } from '@gone/shared/api'
import { departuresStanding } from '@gone/shared/departureRows'
import { dayBreak } from '@gone/shared/dayBreaks'
import { useT } from '@gone/shared/i18n'
import { BOARD_LINGER_S, boardCountdown, boardRowTarget, lineBoardRows } from '@gone/shared/lineBoard'
import { Clock, useNowShown } from '@gone/shared/useTimetable'
import { memo, useRef } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from './Text'
import Animated, { LinearTransition } from 'react-native-reanimated'
import { RADIUS, ROW, SPACE, TYPE, useColors } from '../theme'
import RollingNumber from './RollingNumber'
import RouteBadge from './RouteBadge'
import Chevron from './Chevron'
import { breakable } from '../lib/breakable'
import { DayBanner } from './Departures'
import { useStaged } from '../lib/useStaged'
import { openPage } from '../lib/openPage'

/** Times per row on a phone: the next one big, two more beside it (web shows a fourth from 640 px) */
const SHOWN = 3

type Carry = { after?: string; at?: string; earlier?: string }

/**
 * A stop group's departures as a board (web's LineBoard): one row per line + direction, metro first, then tram,
 * trolleybus, bus, …; next departure big, the following ones smaller beside it. Tapping a row opens that line's
 * departures from its platform, keeping the chosen time.
 */
export default function LineBoard(props: Parameters<typeof Board>[0]) {
  return (
    <Clock>
      <Board {...props} />
    </Clock>
  )
}

function Board({ departures, stationId, reference, carry }: { departures: Departure[]; stationId: string; reference?: Date | null; carry?: Carry }) {
  const live = useNowShown((at) => departuresStanding(departures, at, BOARD_LINGER_S))
  const now = reference ?? live
  const shownUpcoming = useRef(new Set<string>())
  const rows = lineBoardRows(departures, now, reference, shownUpcoming.current)
  // Lines that only run again another day go together at the bottom, under "Tomorrow"
  const breakOf = (list: Departure[]) => dayBreak(now, new Date(list[0].terminates ? list[0].arrival : list[0].departure), live)
  const today = rows.filter(([, list]) => !breakOf(list))
  const later = rows.filter(([, list]) => breakOf(list))
  const row = ([key, list]: (typeof rows)[number], i: number, all: typeof rows) => (
    <BoardRow key={key} list={list} reference={reference} fixed={!!reference} stationId={stationId} carry={carry} last={i === all.length - 1} />
  )
  const made = useStaged(rows.length, 7, 7)
  return (
    <View>
      {today.slice(0, made).map(row)}
      {later.length > 0 && <DayBanner dayBreak={later.map(([, list]) => breakOf(list)!).sort((a, b) => a.date.getTime() - b.date.getTime())[0]} />}
      {later.slice(0, Math.max(0, made - today.length)).map(row)}
    </View>
  )
}

/** Drawn again only when one of its departures changed: the board is made in steps, and its lists are new ones each time */
const BoardRow = memo(BoardRowView, (a, b) => a.list.length === b.list.length && a.list.every((d, i) => d === b.list[i]) && a.reference?.getTime() === b.reference?.getTime() && a.fixed === b.fixed && a.stationId === b.stationId && a.carry === b.carry && a.last === b.last)

function BoardRowView({
  list,
  reference,
  fixed,
  stationId,
  carry,
  last,
}: {
  list: Departure[]
  reference?: Date | null
  fixed: boolean
  stationId: string
  carry?: Carry
  last: boolean
}) {
  const t = useT()
  const c = useColors()
  const d = list[0]
  const shown = list.slice(0, SHOWN)
  const open = () => {
    const { from, lines } = boardRowTarget(d)
    const params: Record<string, string> = { id: stationId, from }
    if (lines) params.lines = lines
    for (const [k, v] of Object.entries(carry ?? {})) if (v) params[k] = v
    openPage({ pathname: '/station/[id]', params })
  }
  return (
    <Pressable
      onPress={open}
      android_ripple={{ color: c.fill }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: SPACE.s,
        paddingHorizontal: SPACE.gutter,
        ...ROW,
        borderBottomWidth: last ? 0 : 0.5,
        borderBottomColor: c.separator,
      }}
    >
      {d.route && <RouteBadge route={d.route} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} textBreakStrategy="simple" style={{ color: c.label, ...TYPE.row, fontWeight: '500' }}>
          {breakable(d.headsign) ?? '—'}
        </Text>
        {d.terminates && (
          <View style={{ alignSelf: 'flex-start', marginTop: 2, borderRadius: RADIUS.small, backgroundColor: c.fill, paddingHorizontal: SPACE.xs }}>
            <Text style={{ color: c.secondary, ...TYPE.note, fontWeight: '600', textTransform: 'uppercase' }}>{t('departures.arrives')}</Text>
          </View>
        )}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m }}>
        {shown.map((n, i) => (
          // Keyed by trip, so a time keeps its view as it moves from small to big
          <Animated.View key={n.tripId} layout={LinearTransition.duration(400)}>
            <Countdown d={n} reference={reference} small={i > 0} fixed={fixed} />
          </Animated.View>
        ))}
        {/* Empty columns when a line has fewer coming, so the big times stay lined up */}
        {Array.from({ length: SHOWN - shown.length }, (_, i) => (
          <View key={`pad${i}`} style={{ width: 36 }} />
        ))}
      </View>
      <Chevron />
    </Pressable>
  )
}

/** One countdown column: fixed width so every row lines up; the live mark hangs into the gap after it */
function Countdown({ d, reference, small, fixed }: { d: Departure; reference?: Date | null; small: boolean; fixed: boolean }) {
  const t = useT()
  const c = useColors()
  // A clock of its own: a second draws the numbers that change, not the board
  const read = (at: Date) => boardCountdown(d, reference ?? at, fixed, t)
  const { value, under, left, live, long } = read(useNowShown((at) => Object.values(read(at)).join('|')))
  return (
    <View style={{ width: small ? 36 : 44, alignItems: 'flex-end', opacity: left ? 0.45 : 1 }}>
      <View style={{ height: small ? 18 : 26, justifyContent: 'flex-end' }}>
        <RollingNumber
          value={value}
          style={{ color: small ? c.secondary : c.label, ...(small ? (long ? TYPE.note : TYPE.row) : long ? TYPE.section : TYPE.title), lineHeight: small ? 18 : 26, fontWeight: '700', fontVariant: ['tabular-nums'] }}
        />
        {live && <LiveIcon size={small ? 8 : 10} color={c.secondary} style={{ position: 'absolute', top: 0, right: -10 }} />}
      </View>
      <Text numberOfLines={1} style={{ color: c.secondary, ...TYPE.tag, fontWeight: '500' }}>
        {under || ' '}
      </Text>
    </View>
  )
}
