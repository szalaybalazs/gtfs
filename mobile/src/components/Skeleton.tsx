import type { TripPreview } from '@gone/shared/prefetch'
import { useT } from '@gone/shared/i18n'
import { View } from 'react-native'
import { HEADED, RADIUS, SPACE, TYPE, useColors } from '../theme'
import RouteBadge from './RouteBadge'
import { Text } from './Text'

/**
 * Pages shaped as they will be, before what is in them is there (iOS: Skeleton.swift). They stand still: a shimmer would take its share of
 * every frame just while a weak phone makes the real page.
 */

/** A grey bar standing in for a line of text */
export function Bar({ width, height = 14 }: { width: number | `${number}%`; height?: number }) {
  const c = useColors()
  return <View style={{ width, height, borderRadius: RADIUS.small, backgroundColor: c.fill }} />
}

/** The rows of a departures card: a line's badge, where to, when */
export function SkeletonRows({ count = 5 }: { count?: number }) {
  const c = useColors()
  return (
    <View importantForAccessibility="no-hide-descendants">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, height: 52, paddingHorizontal: SPACE.gutter, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.separator }}>
          <Bar width={44} height={24} />
          <Bar width={90 + ((i * 37) % 90)} />
          <View style={{ flex: 1 }} />
          <Bar width={36} />
        </View>
      ))}
    </View>
  )
}

function Card({ rows }: { rows: number }) {
  const c = useColors()
  return (
    <View style={{ gap: SPACE.s, ...HEADED }}>
      <Bar width={110} height={22} />
      <View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card, overflow: 'hidden' }}>
        <SkeletonRows count={rows} />
      </View>
    </View>
  )
}

/** A stop's card with its name and lines */
export function SkeletonStop() {
  const c = useColors()
  return (
    <View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card, padding: SPACE.gutter, gap: SPACE.m }}>
      <Bar width="60%" height={24} />
      <Bar width="85%" />
      <View style={{ flexDirection: 'row', gap: SPACE.xs }}>
        <Bar width={44} height={24} />
        <Bar width={44} height={24} />
        <Bar width={44} height={24} />
      </View>
    </View>
  )
}

/** The whole of a stop's page. `rows`: few in a sheet, which can't start up before they are made */
export const StationSkeleton = ({ rows = 6 }: { rows?: number }) => (
  <>
    <SkeletonStop />
    <Card rows={rows} />
  </>
)

/** A trip's; with the tapped row's line and destination already filled in (as the card's first row) */
export function TripSkeleton({ preview, rows = 8 }: { preview: TripPreview | null; rows?: number }) {
  const t = useT()
  const c = useColors()
  return (
    <>
      <View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card, padding: SPACE.gutter, gap: SPACE.s }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.s }}>
          {preview?.route ? <RouteBadge route={preview.route} /> : <Bar width={48} height={24} />}
          {preview?.headsign ? <Text style={{ flex: 1, color: c.label, ...TYPE.section }}>{t('trip.headsign', { to: preview.headsign })}</Text> : <Bar width="50%" height={24} />}
        </View>
        <Bar width="50%" height={16} />
        <Bar width="33%" height={16} />
      </View>
      <View style={{ gap: SPACE.s, ...HEADED }}>
        <Bar width={96} height={22} />
        <View style={{ backgroundColor: c.surface, borderRadius: RADIUS.card, paddingVertical: SPACE.s }}>
          {Array.from({ length: rows }, (_, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.m, height: 48, paddingHorizontal: SPACE.gutter }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.fill }} />
              <View style={{ flex: 1 }}>
                <Bar width={`${55 + ((i * 37) % 35)}%`} height={16} />
              </View>
              <Bar width={48} height={16} />
            </View>
          ))}
        </View>
      </View>
    </>
  )
}
