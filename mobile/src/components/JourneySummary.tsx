import { useT } from '@gone/shared/i18n'
import type { RideLeg } from '@gone/shared/planner/plan'
import { journeyTags } from '@gone/shared/planner/tags'
import { clock, durationText } from '@gone/shared/planner/text'
import { journeyWarning, minutes, plannedTime, rideRoute, rideStatus, stopPhrase, type PlannedJourney } from '@gone/shared/planner/usePlanner'
import { Fragment } from 'react'
import { View } from 'react-native'
import { Text } from './Text'
import { toneOf } from '../lib/status'
import { ICON, RADIUS, SPACE, TYPE, useColors } from '../theme'
import HurryNow from './HurryNow'
import { ChevronIcon, WalkIcon } from './Icons'
import LiveIcon from './LiveIcon'
import RouteBadge from './RouteBadge'
import Struck from './Struck'

/** A journey in a few lines: its lines in order, the first departure, when to leave and the one warning (web's JourneySummary) */
export default function JourneySummary({ planned, now, chosen, onward, struck }: { /** the plan it replaces, above the other ways: its times crossed out */ struck?: boolean; planned: Pick<PlannedJourney, 'journey' | 'baseMs'>; /** ms, set when leaving now: "Leave in 5 min" */ now: number | null; /** The chosen journey (the map's card), not one of the options */ chosen?: boolean; /** Another way on in a started journey: no hurry notice */ onward?: boolean }) {
  const t = useT()
  const c = useColors()
  const { journey: j, baseMs } = planned
  const first = j.legs.find((l): l is RideLeg => l.kind === 'ride')
  const shown = j.legs.filter((l) => l.kind === 'ride' || l.durationS >= 120 || l.role === 'direct')
  // Planned from the vehicle you are on: from now on, not from the stop it left last, and there is nothing to leave for
  const riding = !onward && !!first?.caught
  const leaves = riding ? Math.max(j.departure, ((now ?? Date.now()) - baseMs) / 1000) : j.departure
  const inMin = now == null || riding ? null : Math.floor((baseMs + j.departure * 1000 - now) / 60_000)
  const warning = journeyWarning(j)
  const third = [
    inMin == null ? null : inMin <= 0 ? t('plan.leaveNow') : t('plan.leaveIn', { n: inMin }),
    // The whole journey's walking, to compare options by; not on the chosen one, where it read as one walk
    !chosen && j.walkS >= 30 && j.rides > 0 ? t('plan.walkMin', { n: Math.max(1, minutes(j.walkS)) }) : null,
  ].filter(Boolean)
  const tags = journeyTags(j)
  const before = first && plannedTime(first, 'dep')
  const tone = first ? toneOf(c, rideStatus(first)) : c.label
  return (
    <View style={{ gap: SPACE.s }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: SPACE.m }}>
        <Text style={{ flexShrink: 1, color: struck ? c.secondary : c.label, textDecorationLine: struck ? 'line-through' : 'none', ...TYPE.title, fontVariant: ['tabular-nums'] }}>
          {clock(baseMs, leaves)} – {clock(baseMs, j.arrival)}
        </Text>
        <Text style={{ color: c.secondary, ...TYPE.row }}>{durationText(t, j.arrival - leaves)}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SPACE.xs, rowGap: SPACE.xs }}>
        {shown.map((l, i) => (
          <Fragment key={i}>
            {i > 0 && <ChevronIcon size={ICON.xs} color={c.secondary} style={{ opacity: 0.6 }} />}
            {l.kind === 'ride' ? (
              <RouteBadge route={rideRoute(l)} />
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <WalkIcon size={ICON.m} color={c.secondary} />
                <Text style={{ color: c.secondary, ...TYPE.body }}>{Math.max(1, minutes(l.durationS))}</Text>
              </View>
            )}
          </Fragment>
        ))}
      </View>
      {first && riding && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, color: c.secondary, ...TYPE.body }}>
            {t('follow.getOffAt')} <Text style={{ color: c.label, ...TYPE.body, fontWeight: '600' }}>{first.to.name}</Text>
          </Text>
          <Text style={{ color: toneOf(c, rideStatus(first, 'arr')), ...TYPE.body, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{clock(baseMs, first.arr)}</Text>
          {first.live && <LiveIcon size={ICON.xs} color={toneOf(c, rideStatus(first, 'arr'))} label={t('plan.liveTimes')} />}
        </View>
      )}
      {first && !riding && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
            <Text style={{ color: tone, ...TYPE.body, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{clock(baseMs, first.dep)}</Text>
            {first.live && <LiveIcon size={ICON.xs} color={tone} label={t('plan.liveTimes')} />}
          </View>
          {before != null && <Struck text={clock(baseMs, before)} color={c.secondary} />}
          <Text numberOfLines={1} style={{ flex: 1, color: c.secondary, ...TYPE.body }}>
            {first.from.name}
          </Text>
        </View>
      )}
      {(third.length > 0 || tags.length > 0) && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SPACE.s, rowGap: SPACE.xs }}>
          <Text style={{ marginRight: 'auto', color: c.secondary, ...TYPE.body }}>{third.join(' · ')}</Text>
          {tags.map((tag) => (
            <View key={tag} style={{ borderRadius: RADIUS.pill, backgroundColor: `${c.accent}1a`, paddingHorizontal: SPACE.s, paddingVertical: 2 }}>
              <Text style={{ color: c.accent, ...TYPE.note, fontWeight: '500' }}>{t(tag)}</Text>
            </View>
          ))}
        </View>
      )}
      {!onward && <HurryNow planned={planned} />}
      {warning?.kind === 'risky' && <Text style={{ color: c.warn, ...TYPE.body, fontWeight: '500' }}>{t('plan.riskyAt', { stop: stopPhrase(t.locale, warning.stop, 'at') })}</Text>}
    </View>
  )
}
