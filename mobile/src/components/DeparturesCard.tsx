import { useT } from '@gone/shared/i18n'
import type { TripPreview } from '@gone/shared/prefetch'
import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable } from 'react-native'
import { Text } from './Text'
import { rememberTrip } from '../lib/tripPreview'
import { SPACE, TYPE, useColors } from '../theme'
import Departures, { LastDeparture } from './Departures'
import { Section } from './Screen'

/** Opens a trip as seen from this stop; its line and destination, when the row knows them, show while the trip loads */
export const openTrip = (d: { tripId: string; serviceDate?: string | null; stopId: string } & TripPreview) => {
  rememberTrip(d.tripId, { route: d.route, headsign: d.headsign })
  router.push(`/trip/${encodeURIComponent(d.tripId)}?date=${d.serviceDate ?? ''}&from=${encodeURIComponent(d.stopId)}`)
}

/**
 * A departures card as on web's station and stop pages: heading (with a view switch), then the rows with their toolbar
 * and footer, or a `board` (the per-line board) in their place with the same toolbar, loading and error states.
 */
export default function DeparturesCard({
  title,
  trailing,
  board,
  ...list
}: {
  title?: string
  trailing?: ReactNode
  board?: ReactNode
} & Parameters<typeof Departures>[0]) {
  const t = useT()
  const c = useColors()
  return (
    <Section title={title} trailing={trailing}>
      {board === undefined ? (
        <Departures {...list} />
      ) : (
        <>
          {list.toolbar}
          {list.isPending ? (
            <ActivityIndicator style={{ padding: SPACE.xl }} color={c.secondary} />
          ) : list.error && list.departures.length === 0 ? (
            <Text style={{ padding: SPACE.xl, textAlign: 'center', color: c.secondary, ...TYPE.body }}>
              {t('departures.loadError')}{' '}
              {list.onRetry && (
                <Text onPress={list.onRetry} style={{ color: c.accent, fontWeight: '500' }}>
                  {t('common.retry')}
                </Text>
              )}
            </Text>
          ) : list.departures.length === 0 ? (
            <Text style={{ padding: SPACE.xl, textAlign: 'center', color: c.secondary, ...TYPE.body }}>{list.empty ?? t('departures.empty')}</Text>
          ) : (
            board
          )}
          {!list.isPending && <LastDeparture at={list.last} />}
        </>
      )}
    </Section>
  )
}

/** "Show more" row for the bottom of a departures card */
export function MoreButton({ onPress }: { onPress: () => void }) {
  const t = useT()
  const c = useColors()
  return (
    <Pressable onPress={onPress} android_ripple={{ color: c.fill }} style={{ borderTopWidth: 0.5, borderTopColor: c.separator, paddingVertical: SPACE.m, alignItems: 'center' }}>
      <Text style={{ color: c.accent, ...TYPE.body, fontWeight: '500' }}>{t('departures.more')}</Text>
    </Pressable>
  )
}
