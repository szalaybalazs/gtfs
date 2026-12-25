import type { Departure, RouteRef } from '@gone/shared/api'
import { anyInEffect, useAlerts, useChangedLines } from '@gone/shared/alerts'
import { useRunKeys } from '@gone/shared/useRunKeys'
import Animated, { FadeInLeft, FadeOutLeft, LayoutAnimationConfig } from 'react-native-reanimated'
import { DangerIcon } from './Icons'
import LiveIcon from './LiveIcon'
import { departureKey, departuresStanding } from '@gone/shared/departureRows'
import { favoritePath, useFavoriteCard, type DepartureFavorite } from '@gone/shared/favoriteCard'
import { favoriteRuns, LEAVE_S, shortTime } from '@gone/shared/favoriteRuns'
import { useT } from '@gone/shared/i18n'
import { realtimeStatus } from '@gone/shared/realtimeStatus'
import { formatTime } from '@gone/shared/time'
import { Clock, useNowShown } from '@gone/shared/useTimetable'
import { router } from 'expo-router'
import { memo, useEffect, useRef, type ReactNode } from 'react'
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native'
import { Text } from './Text'
import { TILE_GAP, tiles } from '../lib/tiles'
import { ICON, RADIUS, ROW, SPACE, TYPE, useColors } from '../theme'
import RollingNumber, { glide } from './RollingNumber'
import RouteBadge from './RouteBadge'
import RouteTile from './RouteTile'

// On one curve with the digits in them: a badge, its times and their digits all move when a width changes, and on different curves they
// drifted apart and back
const slide = glide
const enter = FadeInLeft.duration(300)
const leave = FadeOutLeft.duration(260)

/** A favourite's row: [badge] 1' 5'  [badge] 7' …, in time order, side-scrolling when long (web's LineTimesRow) */
function LineTimesRow({ departures, pending, fallback, scrolls }: { departures: Departure[]; pending: boolean; fallback: RouteRef[]; scrolls: boolean }) {
  const c = useColors()
  const now = useNowShown((at) => departuresStanding(departures, at, LEAVE_S))
  const shown = useRef(new Set<string>())
  const groups = favoriteRuns(departures, now, undefined, shown.current)
  const keys = useRunKeys(groups)
  useEffect(() => {
    shown.current = new Set(groups.flatMap((g) => g.times.map(departureKey)))
  })
  return (
    <ScrollView horizontal scrollEnabled={scrolls} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.s, alignItems: 'center' }} style={{ marginTop: SPACE.s }}>
      {pending || groups.length === 0 ? (
        fallback.map((r) => (
          <View key={r.routeId} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s }}>
            <RouteBadge route={r} fit />
            <Text style={{ color: c.secondary, ...TYPE.body }}>{pending ? '…' : '–'}</Text>
          </View>
        ))
      ) : (
        // What the row opens with is just there; later arrivals and departures slide
        <LayoutAnimationConfig skipEntering skipExiting>
          {groups.map(({ route, times }, i) => (
            <Animated.View key={keys[i]} layout={slide} entering={enter} exiting={leave} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s }}>
              <RouteBadge route={route} fit />
              {times.map((d) => (
                <Time key={departureKey(d)} d={d} />
              ))}
            </Animated.View>
          ))}
        </LayoutAnimationConfig>
      )}
    </ScrollView>
  )
}

/** One of a row's times, with a clock of its own: a second draws only the numbers that change */
const Time = memo(function Time({ d }: { d: Departure }) {
  const c = useColors()
  const now = useNowShown((at) => shortTime(d, at).text)
  const { text, seconds } = shortTime(d, now)
  const gone = seconds < 0
  const live = realtimeStatus(d.realtime, d.departureDelay ?? d.arrivalDelay) !== 'scheduled'
  return (
    <Animated.View layout={slide} entering={enter} exiting={leave}>
      <View style={{ flexDirection: 'row', opacity: gone ? 0.45 : 1 }}>
        {/* (gone, the live mark fades with its time: taken away it pulled the row in, and the minus sign a second later pushed it out again) */}
        <RollingNumber
          fromLeft
          value={text}
          style={{ color: c.label, ...TYPE.row, fontWeight: '600' }}
          after={live ? <LiveIcon size={ICON.xs} color={c.secondary} style={{ alignSelf: 'flex-start', marginLeft: 2, marginTop: 2 }} /> : null}
        />
      </View>
    </Animated.View>
  )
})

/** A small "Disruption" tag while any of these lines / stops has a service alert in effect (as web and iOS) */
function DisruptionTag({ routeIds, stopIds }: { routeIds: string[]; stopIds: string[] }) {
  const t = useT()
  const c = useColors()
  const alerts = useAlerts(routeIds, stopIds)
  if (!anyInEffect(alerts.data?.alerts ?? [])) return null
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, borderRadius: RADIUS.small, paddingHorizontal: SPACE.xs, backgroundColor: c.alert }}>
      <DangerIcon size={ICON.xs} color={c.alertText} />
      <Text style={{ color: c.alertText, ...TYPE.note, fontWeight: '600' }}>{t('fav.disruption')}</Text>
    </View>
  )
}

export type { DepartureFavorite }

/** This app's page names for a card's link (see favoritePath) */
const PAGES = { route: '/route', station: '/station' }

function Card({ title, subtitle, to, link, children, alertsFor }: { title: string; subtitle?: string | null; to: string; link: boolean; children: ReactNode; alertsFor: { routeIds: string[]; stopIds: string[] } }) {
  const c = useColors()
  return (
    <Pressable
      onPress={() => router.push(to as never)}
      disabled={!link}
      accessibilityRole={link ? 'button' : undefined}
      style={({ pressed }) => ({ paddingHorizontal: SPACE.gutter, ...ROW, borderRadius: RADIUS.card, backgroundColor: pressed ? c.fill : c.surface })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, color: c.label, ...TYPE.row, fontWeight: '600' }}>
          {title}
        </Text>
        <DisruptionTag {...alertsFor} />
      </View>
      {subtitle ? (
        <Text numberOfLines={1} style={{ color: c.secondary, ...TYPE.note }}>
          {subtitle}
        </Text>
      ) : null}
      {children}
    </Pressable>
  )
}

const TILE_MIN = 70

/**
 * The Lines card: large line badges, five to a row on a phone (`tiles`), each opening its line (web: BadgesCard). `inset`: how much
 * narrower than the page's cards it is drawn on each side (Home's edit mode), so the rows stay as they are.
 */
export function LinesCard({ routes, inset = 0 }: { routes: RouteRef[]; inset?: number }) {
  const c = useColors()
  const inner = useWindowDimensions().width - 4 * SPACE.gutter - 2 * inset
  // As many to a row as outside edit mode (the inset card is a little narrower): the tiles shrink, the rows stay
  const { cols } = tiles(inner + 2 * inset, TILE_MIN)
  // Rounded down: a fraction too wide would push the last one to the next row
  const width = Math.floor((inner - TILE_GAP * (cols - 1)) / cols)
  // (not in edit mode)
  const changed = useChangedLines(inset ? [] : routes.map((r) => r.routeId))
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: TILE_GAP, padding: SPACE.gutter, borderRadius: RADIUS.card, backgroundColor: c.surface }}>
      {routes.map((r) => (
        <RouteTile key={r.routeId} route={r} width={width} changed={changed.has(r.routeId)} />
      ))}
    </View>
  )
}

/**
 * One favourite with its next departures (all kinds but the Lines card; what it asks for and says: shared favoriteCard.ts).
 * `link={false}` (Home's edit mode): it opens nothing and its times don't scroll, so a hold on it can lift the card.
 */
export function FavoriteCard({ fav, link = true }: { fav: DepartureFavorite; link?: boolean }) {
  const t = useT()
  const c = useColors()
  const card = useFavoriteCard(fav)
  return (
    <Card title={card.title} subtitle={card.subtitle} to={favoritePath(card.link, PAGES)} link={link} alertsFor={card.alertsFor}>
      <Clock>
        <LineTimesRow departures={card.departures} pending={card.pending} fallback={card.routes} scrolls={link} />
      </Clock>
      {card.last && <Text style={{ marginTop: SPACE.xs, color: c.secondary, ...TYPE.note }}>{t('dep.last', { time: formatTime(card.last) })}</Text>}
    </Card>
  )
}
