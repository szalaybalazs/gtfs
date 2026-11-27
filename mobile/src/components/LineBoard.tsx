import LiveIcon from './LiveIcon'
import type { Departure } from '@gone/shared/api'
import { useT } from '@gone/shared/i18n'
import { boardCountdown, boardRowTarget, lineBoardRows } from '@gone/shared/lineBoard'
import { useNow } from '@gone/shared/useTimetable'
import { router } from 'expo-router'
import { useRef } from 'react'
import { Pressable, Text, View } from 'react-native'
import Animated, { LinearTransition } from 'react-native-reanimated'
import { SPACE, useColors } from '../theme'
import RollingNumber from './RollingNumber'
import RouteBadge from './RouteBadge'
import Chevron from './Chevron'
import { breakable } from '../lib/breakable'

/** Times per row on a phone: the next one big, two more beside it (web shows a fourth from 640 px) */
const SHOWN = 3

type Carry = { after?: string; at?: string; earlier?: string }

/**
 * A stop group's departures as a board (web's LineBoard): one row per line + direction, metro first, then tram,
 * trolleybus, bus, …; next departure big, the following ones smaller beside it. Tapping a row opens that line's
 * departures from its platform, keeping the chosen time.
 */
export default function LineBoard({ departures, stationId, reference, carry }: { departures: Departure[]; stationId: string; reference?: Date | null; carry?: Carry }) {
  const live = useNow(1_000)
  const now = reference ?? live
  const shownUpcoming = useRef(new Set<string>())
  const rows = lineBoardRows(departures, now, reference, shownUpcoming.current)
  return (
    <View>
      {rows.map(([key, list], i) => (
        <BoardRow key={key} list={list} now={now} fixed={!!reference} stationId={stationId} carry={carry} last={i === rows.length - 1} />
      ))}
    </View>
  )
}

function BoardRow({
  list,
  now,
  fixed,
  stationId,
  carry,
  last,
}: {
  list: Departure[]
  now: Date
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
    router.push({ pathname: '/station/[id]', params: params as { id: string } })
  }
  return (
    <Pressable
      onPress={open}
      android_ripple={{ color: c.fill }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: SPACE.gutter,
        paddingVertical: SPACE.row,
        borderBottomWidth: last ? 0 : 0.5,
        borderBottomColor: c.separator,
      }}
    >
      {d.route && <RouteBadge route={d.route} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} textBreakStrategy="simple" style={{ color: c.label, fontSize: 17, fontWeight: '500', lineHeight: 22 }}>
          {breakable(d.headsign) ?? '—'}
        </Text>
        {d.terminates && (
          <View style={{ alignSelf: 'flex-start', marginTop: 2, borderRadius: 6, backgroundColor: c.fill, paddingHorizontal: 6 }}>
            <Text style={{ color: c.secondary, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', lineHeight: 18 }}>{t('departures.arrives')}</Text>
          </View>
        )}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {shown.map((n, i) => (
          // Keyed by trip, so a time keeps its view as it moves from small to big
          <Animated.View key={n.tripId} layout={LinearTransition.duration(400)}>
            <Countdown d={n} now={now} small={i > 0} fixed={fixed} />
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
function Countdown({ d, now, small, fixed }: { d: Departure; now: Date; small: boolean; fixed: boolean }) {
  const t = useT()
  const c = useColors()
  const { value, under, left, live } = boardCountdown(d, now, fixed, t)
  return (
    <View style={{ width: small ? 36 : 44, alignItems: 'flex-end', opacity: left ? 0.45 : 1 }}>
      <View style={{ height: small ? 18 : 28, justifyContent: 'flex-end' }}>
        <RollingNumber
          value={value}
          style={{ color: small ? c.secondary : c.label, fontSize: small ? 16 : 24, fontWeight: '700', fontVariant: ['tabular-nums'], lineHeight: small ? 18 : 28 }}
        />
        {live && <LiveIcon size={small ? 8 : 10} color={c.secondary} style={{ position: 'absolute', top: 0, right: -10 }} />}
      </View>
      <Text numberOfLines={1} style={{ color: c.secondary, fontSize: small ? 10 : 11, fontWeight: '500' }}>
        {under || ' '}
      </Text>
    </View>
  )
}
