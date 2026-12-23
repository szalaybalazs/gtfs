import { formatDistance, hex } from '@gone/shared/geo'
import { useT } from '@gone/shared/i18n'
import { missesChange } from '@gone/shared/planner/live'
import type { RideLeg, WalkLeg } from '@gone/shared/planner/plan'
import { clock, durationText } from '@gone/shared/planner/text'
import type { LiveJourney } from '@gone/shared/planner/useLiveJourney'
import { exitText, isRisky, minutes, optionArrival, othersFolded, plannedTime, rideRoute, rideStatus, rideTrip } from '@gone/shared/planner/usePlanner'
import { formatDelay } from '@gone/shared/time'
import { router } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Pressable, useWindowDimensions, View } from 'react-native'
import { Text } from './Text'
import { breakable } from '../lib/breakable'
import { toneOf } from '../lib/status'
import { useColors } from '../theme'
import Chevron from './Chevron'
import HurryNow from './HurryNow'
import { ArrowRightIcon, ChevronIcon, WalkIcon } from './Icons'
import LiveIcon from './LiveIcon'
import RouteBadge from './RouteBadge'
import { AgeSince } from './VehicleInfoCard'
import { Arriving } from './EarlierStops'
import ViaStops from './ViaStops'
import Struck from './Struck'

const openTrip = (r: RideLeg) => {
  const { tripId, date, from, to } = rideTrip(r)
  router.push(`/trip/${encodeURIComponent(tripId)}?date=${date}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` as never)
}

/** What to do now, how fresh the times are, then every leg in order (web's JourneyTimeline) */
export default function JourneyTimeline({ live, swaps, onSwap }: { live: LiveJourney; /** A started journey: whether the rest can be changed from a ride on (journeyMode.ts) */ swaps?: (at: number) => boolean; onSwap?: (at: number) => void }) {
  const t = useT()
  const c = useColors()
  const { journey: j, baseMs, options, updated } = live
  const first = j.legs[0], last = j.legs[j.legs.length - 1]
  // None at a platform of the stop picked: the ride's own first or last row is the end
  const there = (l: typeof first) => l.kind === 'walk' && l.role !== 'transfer' && l.distanceM === 0 && l.durationS === 0
  const hasLive = j.legs.some((l) => l.kind === 'ride' && l.live)
  const end = <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.accent }} />
  const name = (text: string) => <Text style={{ paddingVertical: 8, color: c.label, fontSize: 17, fontWeight: '600' }}>{breakable(text)}</Text>
  return (
    <View style={{ gap: 12 }}>
      {/* Only while choosing: once started, hurrying and risky changes are the journey bar's and the warnings' to say (owner, 2026-12-18) */}
      {!swaps && <HurryNow planned={live} />}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
        <Text style={{ flex: 1, color: c.label, fontSize: 20, fontWeight: '700' }}>{t('plan.details')}</Text>
        {hasLive && updated != null && (
          <View accessibilityLabel={t('plan.liveTimes')}>
            <AgeSince at={updated} />
          </View>
        )}
      </View>
      <View style={{ backgroundColor: c.surface, borderRadius: 16, paddingVertical: 8, overflow: 'hidden' }}>
        {!there(first) && (
          <Row time={clock(baseMs, j.departure)} mark={end}>
            {name(first.from.name ?? t('plan.myLocation'))}
          </Row>
        )}
        {j.legs.map((l, i) => (l.kind === 'walk' ? <Walk key={i} leg={l} baseMs={baseMs} started={!!swaps} /> : <Ride key={`${i}|${l.tripId}`} leg={l} baseMs={baseMs} others={options.get(i) ?? []} folded={othersFolded(j, i, baseMs)} swap={swaps?.(i)} onSwap={() => onSwap?.(i)} />))}
        {!there(last) && (
          <Row time={clock(baseMs, j.arrival)} mark={end}>
            {name(last.to.name ?? t('plan.destination'))}
          </Row>
        )}
      </View>
    </View>
  )
}

/** One row: the time (the timetable's crossed out under a real one that differs), the line's mark, what is there */
function Row({ time, tone, planned, mark, children }: { time?: string; tone?: string; planned?: string | null; mark?: ReactNode; children: ReactNode }) {
  const c = useColors()
  return (
    <View style={{ flexDirection: 'row', paddingRight: 16 }}>
      <View style={{ width: 64, alignItems: 'flex-end', justifyContent: 'center' }}>
        {time && <Text style={{ color: tone ?? c.label, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{time}</Text>}
        {planned && <Struck text={planned} color={c.secondary} />}
      </View>
      <View style={{ width: 32, alignItems: 'center', justifyContent: 'center' }}>{mark}</View>
      <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>{children}</View>
    </View>
  )
}

/** The line's colour running down beside a ride's rows */
function Bar({ color, half }: { color: string; half?: 'top' | 'bottom' }) {
  return <View style={{ position: 'absolute', left: 13, width: 6, top: half === 'bottom' ? '50%' : 0, bottom: half === 'top' ? '50%' : 0, backgroundColor: color }} />
}

function Walk({ leg, baseMs, started }: { leg: WalkLeg; baseMs: number; started: boolean }) {
  const t = useT()
  const c = useColors()
  const change = leg.connection
  // Changing at the same stop: no walk to show, only the time there is
  const still = leg.distanceM < 10 && leg.role === 'transfer'
  if (leg.durationS < 30 && leg.role !== 'transfer') return null
  // (the metro exit it uses, when that has a letter)
  const exit = exitText(t, leg)
  const note = (text: string, color: string, size = 15) => <Text style={{ color, fontSize: size, fontWeight: size === 15 ? '500' : '400' }}>{text}</Text>
  // A solid chip says what it is, the sentence beside it is ordinary text: coloured text was hard to read (owner, style C)
  const flagged = (kind: 'missed' | 'risky', text: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 4 }}>
      <View style={{ borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: kind === 'risky' ? '#f59e0b' : '#dc2626' }}>
        <Text style={{ color: kind === 'risky' ? '#000000' : '#ffffff', fontSize: 12, fontWeight: '600' }}>{t(`journey.word.${kind}`)}</Text>
      </View>
      <Text style={{ flex: 1, color: c.label, fontSize: 15 }}>{text}</Text>
    </View>
  )
  return (
    <Row
      mark={
        <View style={{ gap: 5 }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <View key={i} style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: c.secondary, opacity: 0.5 }} />
          ))}
        </View>
      }
    >
      <View style={{ paddingVertical: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {!still && <WalkIcon size={20} color={c.secondary} />}
          <Text style={{ flex: 1, color: c.secondary, fontSize: 15 }}>{still ? t('plan.change') : `${t('plan.walkMin', { n: Math.max(1, minutes(leg.durationS)) })} · ${formatDistance(leg.distanceM)}${exit ? ` · ${exit}` : ''}`}</Text>
        </View>
        {leg.role === 'transfer' &&
          change &&
          (missesChange(leg)
            ? flagged('missed', t('plan.missed'))
            : isRisky(change) && !started
              ? flagged('risky', change.ifMissedArrival != null ? t('plan.miss', { time: clock(baseMs, change.ifMissedArrival) }) : t('plan.risky'))
              : note(t('plan.spare', { n: Math.max(0, Math.floor(change.marginS / 60)) }), c.secondary, 13))}
      </View>
    </Row>
  )
}

function Ride({ leg, baseMs, others, folded, swap, onSwap }: { swap?: boolean; onSwap: () => void; leg: RideLeg; baseMs: number; others: RideLeg[]; /** The other vehicles in one line */ folded: boolean }) {
  const t = useT()
  const narrow = useWindowDimensions().width < 400
  const c = useColors()
  const [open, setOpen] = useState(false)
  const [othersOpen, setOthersOpen] = useState(false)
  const route = rideRoute(leg)
  const color = hex(route.color, '#6b7280')
  const status = rideStatus(leg)
  const tone = toneOf(c, status)
  const planned = (end: 'dep' | 'arr') => {
    const p = plannedTime(leg, end)
    return p == null ? null : clock(baseMs, p)
  }
  const ring = <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 3, borderColor: color, backgroundColor: c.surface }} />
  const stop = (s: { stopId: string; name: string }, bold = true) => (
    <Pressable onPress={() => router.push(`/stop/${encodeURIComponent(s.stopId)}` as never)} accessibilityRole="button" style={({ pressed }) => ({ paddingVertical: bold ? 8 : 5, opacity: pressed ? 0.6 : 1 })}>
      <Text numberOfLines={bold ? 2 : 1} style={{ color: bold ? c.label : c.secondary, fontSize: bold ? 17 : 15, fontWeight: bold ? '600' : '400' }}>
        {breakable(s.name)}
      </Text>
    </Pressable>
  )
  return (
    <>
      <Row time={clock(baseMs, leg.dep)} tone={tone} planned={planned('dep')} mark={<><Bar color={color} half="bottom" />{ring}</>}>
        {stop(leg.from)}
      </Row>
      <Row mark={<Bar color={color} />}>
        <Pressable onPress={() => openTrip(leg)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, opacity: pressed ? 0.6 : 1 })}>
          <RouteBadge route={route} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={2} style={{ color: c.label, fontSize: 15, fontWeight: '500' }}>
              {breakable(leg.headsign) ?? '—'}
            </Text>
            {leg.cancelled ? (
              <Text style={{ color: c.late, fontSize: 13, fontWeight: '600' }}>{t('plan.cancelled')}</Text>
            ) : (
              leg.live && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <LiveIcon size={12} color={tone} />
                  <Text style={{ color: tone, fontSize: 13, fontWeight: '500' }}>{status === 'onTime' ? t('trip.onTime') : formatDelay(leg.delayS)}</Text>
                </View>
              )
            )}
          </View>
          <Chevron />
        </Pressable>
      </Row>
      {swap && (
        <Row mark={<Bar color={color} />}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 6 }}>
            <Pressable onPress={onSwap} accessibilityRole="button" hitSlop={6} style={({ pressed }) => ({ borderRadius: 999, backgroundColor: `${c.accent}1a`, paddingHorizontal: 12, paddingVertical: 7, opacity: pressed ? 0.6 : 1 })}>
              <Text style={{ color: c.accent, fontSize: 13, fontWeight: '600' }}>{t('journey.others')}</Text>
            </Pressable>
          </View>
        </Row>
      )}
      <Row mark={<Bar color={color} />}>
        <Pressable
          disabled={!leg.via.length}
          onPress={() => setOpen(!open)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={{ top: 4, bottom: 4, right: 40 }}
          style={({ pressed }) => ({ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 8, opacity: pressed ? 0.6 : 1 })}
        >
          <Text style={{ color: c.secondary, fontSize: 13 }}>
            {t('trip.statsStops', { n: leg.via.length + 1 })} · {durationText(t, leg.arr - leg.dep)}
          </Text>
          {leg.via.length > 0 && <ChevronIcon size={12} color={c.secondary} style={{ transform: [{ rotate: open ? '-90deg' : '90deg' }] }} />}
        </Pressable>
      </Row>
      <ViaStops open={open} color={color} count={leg.via.length}>
        {() =>
          leg.via.map((s, i) => (
            <Row key={i} mark={<Arriving dot order={i} of={leg.via.length}><View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: '#ffffff' }} /></Arriving>}>
              <Arriving order={i} of={leg.via.length}>{stop(s, false)}</Arriving>
            </Row>
          ))
        }
      </ViaStops>
      {others.length > 0 && (
        <Row mark={<Bar color={color} />}>
          {/* You may be at the stop sooner than planned, or miss this one */}
          <View style={{ paddingVertical: 6 }}>
            <Pressable
              disabled={!folded}
              onPress={() => setOthersOpen(!othersOpen)}
              accessibilityRole={folded ? 'button' : undefined}
              accessibilityState={folded ? { expanded: othersOpen } : undefined}
              hitSlop={{ top: 6, bottom: 6, right: 40 }}
              style={({ pressed }) => ({ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, opacity: pressed ? 0.6 : 1 })}
            >
              <Text style={{ color: c.secondary, fontSize: 13 }}>{folded ? `${t('plan.others')} · ${others.length}` : t('plan.others')}</Text>
              {folded && <ChevronIcon size={12} color={c.secondary} style={{ transform: [{ rotate: othersOpen ? '-90deg' : '90deg' }] }} />}
            </Pressable>
            {(!folded || othersOpen) && others.map((o) => {
              const ot = toneOf(c, rideStatus(o))
              return (
                <Pressable key={`${o.tripId}|${o.serviceDate}`} onPress={() => openTrip(o)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5, opacity: pressed ? 0.6 : 1 })}>
                  <RouteBadge route={rideRoute(o)} />
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                    <Text style={{ color: ot, fontSize: 15, fontWeight: '500', fontVariant: ['tabular-nums'] }}>{clock(baseMs, o.dep)}</Text>
                    {o.live && <LiveIcon size={12} color={ot} />}
                  </View>
                  {optionArrival(o) != null && (
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 5 }}>
                      <ArrowRightIcon size={14} color={c.secondary} />
                      {/* (on a narrow screen the arrow says it: the word would push the time out) */}
                      <Text numberOfLines={1} accessibilityLabel={t('plan.optionArrives', { time: clock(baseMs, optionArrival(o)!) })} style={{ flexShrink: 1, color: c.label, fontSize: 15, fontWeight: '500', fontVariant: ['tabular-nums'] }}>
                        {narrow ? clock(baseMs, optionArrival(o)!) : t('plan.optionArrives', { time: clock(baseMs, optionArrival(o)!) })}
                      </Text>
                    </View>
                  )}
                </Pressable>
              )
            })}
          </View>
        </Row>
      )}
      <Row time={clock(baseMs, leg.arr)} tone={toneOf(c, rideStatus(leg, 'arr'))} planned={planned('arr')} mark={<><Bar color={color} half="top" />{ring}</>}>
        {stop(leg.to)}
      </Row>
    </>
  )
}
